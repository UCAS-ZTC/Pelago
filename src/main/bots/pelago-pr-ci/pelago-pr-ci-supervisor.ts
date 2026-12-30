// Bounded PR lifecycle supervisor with tiered backoff polling, Model Routing Center budget gate, and founder escalation.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoCodeDeliverySummary } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { checkBotLayeredBudgetLockReason } from '../pelago-model-routing/pelago-layered-budget'
import { createPelagoPrGhClient, type PelagoPrGhClient } from './pelago-pr-ci-gh-client'
import { validateGhPrRef } from './pelago-pr-ci-ref-validation'
import {
  computePrPollDelayMs,
  evaluatePrLifecycleTransition,
  MAX_CI_FIX_ATTEMPTS,
  shouldCheckBudgetForPrFailure
} from './pelago-pr-ci-state-machine'
import { executeAutoCiFixDispatch, invokePrCallbackSafe } from './pelago-pr-ci-supervisor-helpers'
import type {
  PelagoPrBudgetCheckInput,
  PelagoPrBudgetGateResult,
  PelagoPrCiFixDispatchInput,
  PelagoPrEscalationEvent,
  PelagoPrStateChangeEvent,
  PelagoPrTrackRecord,
  TrackPullRequestInput
} from './pelago-pr-ci-types'

export type PelagoPrCiSupervisorOptions = {
  ghClient?: PelagoPrGhClient
  autoFixEnabled?: boolean
  maxFixAttempts?: number
  fixQuietWindowMs?: number
  pollDelays?: { checksFastMs?: number; ciFailedMs?: number; idleBaseMs?: number; idleMaxMs?: number }
  now?: () => number
  /** Model Routing Center 3-tier budget gate (`模型路由中心` Company -> Department -> Bot). */
  canSpend?: (input: PelagoPrBudgetCheckInput) => Promise<PelagoPrBudgetGateResult>
  resolveBot?: (botId: string) => Bot | null
  listAllBots?: () => readonly Bot[]
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  dispatchCiFix?: (input: PelagoPrCiFixDispatchInput) => Promise<void>
  isFixRunning?: (record: PelagoPrTrackRecord) => boolean | Promise<boolean>
  notifyFounder?: (event: PelagoPrEscalationEvent) => void | Promise<void>
  onStateChange?: (event: PelagoPrStateChangeEvent) => void | Promise<void>
  /** Fail-closed global emergency stop gate; skips polling/auto-fix while stopped. */
  isEmergencyStopped?: () => Promise<boolean>
}

/** Deterministic PR lifecycle supervisor using self-rescheduling backoff timers (zero setInterval). */
export class PelagoPrCiSupervisor {
  private readonly ghClient: PelagoPrGhClient
  private readonly autoFixEnabled: boolean
  private readonly maxFixAttempts: number
  private readonly fixQuietWindowMs?: number
  private readonly pollDelays?: PelagoPrCiSupervisorOptions['pollDelays']
  private readonly now: () => number
  private readonly canSpendFn: (input: PelagoPrBudgetCheckInput) => Promise<PelagoPrBudgetGateResult>
  private readonly dispatchCiFix?: PelagoPrCiSupervisorOptions['dispatchCiFix']
  private readonly isFixRunning?: PelagoPrCiSupervisorOptions['isFixRunning']
  private readonly notifyFounder?: PelagoPrCiSupervisorOptions['notifyFounder']
  private readonly onStateChange?: PelagoPrCiSupervisorOptions['onStateChange']
  private readonly isEmergencyStopped?: PelagoPrCiSupervisorOptions['isEmergencyStopped']

  private readonly records = new Map<string, PelagoPrTrackRecord>()
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly inFlight = new Set<string>()
  private readonly abortController = new AbortController()
  private disposed = false

  constructor(options: PelagoPrCiSupervisorOptions = {}) {
    this.ghClient = options.ghClient ?? createPelagoPrGhClient()
    this.autoFixEnabled = options.autoFixEnabled ?? true
    this.maxFixAttempts = options.maxFixAttempts ?? MAX_CI_FIX_ATTEMPTS
    this.fixQuietWindowMs = options.fixQuietWindowMs
    this.pollDelays = options.pollDelays
    this.now = options.now ?? (() => Date.now())
    this.dispatchCiFix = options.dispatchCiFix
    this.isFixRunning = options.isFixRunning
    this.notifyFounder = options.notifyFounder
    this.onStateChange = options.onStateChange
    this.isEmergencyStopped = options.isEmergencyStopped
    this.canSpendFn =
      options.canSpend ??
      (async ({ record }) => {
        const bot = record.botId ? (options.resolveBot?.(record.botId) ?? null) : null
        const lockReason = await checkBotLayeredBudgetLockReason({
          bot,
          allBots: options.listAllBots?.(),
          listDepartments: options.listDepartments,
          now: this.now()
        })
        return lockReason ? { allowed: false, reason: lockReason } : { allowed: true }
      })
  }

  trackPullRequest(input: TrackPullRequestInput): PelagoPrTrackRecord {
    if (this.disposed) {
      throw new Error('Cannot track pull request on a disposed PelagoPrCiSupervisor.')
    }
    const rawPrUrl = input.prUrl.trim()
    const validatedRef = validateGhPrRef(rawPrUrl || String(input.prNumber ?? input.branch ?? ''))
    if (!validatedRef) {
      throw new Error(`Invalid pull request reference for PelagoPrCiSupervisor: ${rawPrUrl}`)
    }
    const normalizedUrl = rawPrUrl ? validatedRef : ''
    const id = input.id?.trim() || normalizedUrl || validatedRef
    const existing = this.records.get(id)
    if (existing) {
      return existing
    }
    const nowMs = this.now()
    const record: PelagoPrTrackRecord = {
      id,
      prUrl: normalizedUrl || rawPrUrl,
      ...(input.prNumber !== undefined ? { prNumber: input.prNumber } : {}),
      repoPath: input.repoPath,
      ...(input.worktreeId ? { worktreeId: input.worktreeId } : {}),
      ...(input.branch ? { branch: input.branch } : {}),
      ...(input.botId ? { botId: input.botId } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      lifecycleState: input.initialState ?? 'open',
      fixAttempts: 0,
      fixInFlight: false,
      idlePollCount: 0,
      createdAtMs: nowMs,
      updatedAtMs: nowMs
    }
    this.records.set(id, record)
    if (input.pollImmediately) {
      void this.pollNow(id).catch((err: unknown) => {
        console.warn('[pelago-pr-ci] immediate poll failed', err)
      })
    } else {
      this.scheduleNextPoll(record)
    }
    return record
  }

  trackFromCodeDelivery(
    summary: PelagoCodeDeliverySummary,
    options: {
      prUrl: string
      prNumber?: number
      repoPath: string
      botId?: string
      sessionId?: string
      pollImmediately?: boolean
    }
  ): PelagoPrTrackRecord {
    return this.trackPullRequest({
      prUrl: options.prUrl,
      prNumber: options.prNumber ?? summary.pullRequest?.number,
      repoPath: options.repoPath,
      worktreeId: summary.worktreeId,
      branch: summary.branch,
      botId: options.botId,
      sessionId: options.sessionId,
      initialState: summary.pullRequest?.state ?? 'open',
      pollImmediately: options.pollImmediately
    })
  }

  untrackPullRequest(id: string): boolean {
    this.clearTimer(id)
    return this.records.delete(id)
  }

  getRecord(id: string): PelagoPrTrackRecord | undefined {
    return this.records.get(id)
  }

  listRecords(): PelagoPrTrackRecord[] {
    return [...this.records.values()]
  }

  isDisposed(): boolean {
    return this.disposed
  }

  async pollNow(id: string): Promise<PelagoPrTrackRecord | null> {
    if (this.disposed) {
      return null
    }
    if (this.inFlight.has(id)) {
      return this.records.get(id) ?? null
    }
    const current = this.records.get(id)
    if (!current || current.lifecycleState === 'settled' || current.lifecycleState === 'escalated') {
      return current ?? null
    }
    if (this.isEmergencyStopped && (await this.isEmergencyStopped().catch(() => true))) {
      this.scheduleNextPoll(current)
      return current
    }
    const prRef = validateGhPrRef(current.prUrl || String(current.prNumber ?? current.branch ?? ''))
    if (!prRef) {
      return current
    }
    this.clearTimer(id)
    this.inFlight.add(id)
    try {
      const snapshot = await this.ghClient.viewPullRequest(current.repoPath, prRef, this.abortController.signal)
      if (this.disposed || !this.records.has(id)) {
        return null
      }
      if (!snapshot) {
        this.scheduleNextPoll(current)
        return current
      }
      const nowMs = this.now()
      let evaluated = current
      if (current.fixInFlight && this.isFixRunning) {
        const stillRunning = await Promise.resolve(this.isFixRunning(current)).catch(() => false)
        if (!stillRunning) {
          evaluated = { ...current, fixInFlight: false, lastFixCompletedAtMs: current.lastFixCompletedAtMs ?? nowMs }
        }
      }
      const needsBudget = shouldCheckBudgetForPrFailure(evaluated, snapshot, {
        nowMs,
        autoFixEnabled: this.autoFixEnabled,
        maxFixAttempts: this.maxFixAttempts
      })
      const budgetGate = needsBudget
        ? await this.canSpendFn({ record: evaluated, attempt: evaluated.fixAttempts + 1 }).catch(
            (): PelagoPrBudgetGateResult => ({
              allowed: false,
              reason: 'Model Routing Center budget gate error; failing closed.'
            })
          )
        : undefined
      if (this.disposed || !this.records.has(id)) {
        return null
      }
      const decision = evaluatePrLifecycleTransition(evaluated, snapshot, {
        nowMs,
        autoFixEnabled: this.autoFixEnabled,
        budgetGate,
        requireBudgetGate: true,
        fixQuietWindowMs: this.fixQuietWindowMs,
        maxFixAttempts: this.maxFixAttempts
      })
      let committed = decision.nextRecord
      this.records.set(id, committed)
      if (committed.lifecycleState !== current.lifecycleState) {
        await invokePrCallbackSafe('onStateChange', this.onStateChange, {
          record: committed,
          previousState: current.lifecycleState,
          nextState: committed.lifecycleState
        })
      }
      if (decision.action === 'escalate' && decision.escalationReason) {
        await invokePrCallbackSafe('notifyFounder', this.notifyFounder, {
          record: committed,
          reason: decision.escalationReason,
          message: decision.reasonText ?? `PR #${snapshot.number} escalated (${decision.escalationReason}).`,
          snapshot
        })
      } else if (decision.action === 'dispatch_ci_fix') {
        committed = await executeAutoCiFixDispatch({
          id,
          record: committed,
          snapshot,
          ghClient: this.ghClient,
          signal: this.abortController.signal,
          now: this.now,
          isActive: () => !this.disposed && this.records.has(id),
          commitRecord: (next) => this.records.set(id, next),
          dispatchCiFix: this.dispatchCiFix,
          isFixRunning: this.isFixRunning,
          onStateChange: this.onStateChange,
          notifyFounder: this.notifyFounder
        })
      }
      if (!this.disposed && this.records.has(id)) {
        this.scheduleNextPoll(committed)
      }
      return committed
    } finally {
      this.inFlight.delete(id)
    }
  }

  private scheduleNextPoll(record: PelagoPrTrackRecord): void {
    if (this.disposed) {
      return
    }
    this.clearTimer(record.id)
    const delayMs = computePrPollDelayMs(record.lifecycleState, record.idlePollCount, this.pollDelays)
    if (delayMs === null) {
      return
    }
    const timer = setTimeout(() => {
      this.timers.delete(record.id)
      void this.pollNow(record.id).catch((err: unknown) => {
        console.warn('[pelago-pr-ci] scheduled poll failed', err)
      })
    }, delayMs)
    timer.unref?.()
    this.timers.set(record.id, timer)
  }

  private clearTimer(id: string): void {
    const existing = this.timers.get(id)
    if (existing !== undefined) {
      clearTimeout(existing)
      this.timers.delete(id)
    }
  }

  dispose(): void {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this.abortController.abort()
    for (const timer of this.timers.values()) {
      clearTimeout(timer)
    }
    this.timers.clear()
  }
}
