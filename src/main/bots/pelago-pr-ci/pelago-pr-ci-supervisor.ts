// Bounded PR lifecycle supervisor with tiered backoff polling, Model Routing Center budget gate, and founder escalation.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoCodeDeliverySummary } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { checkBotLayeredBudgetLockReason } from '../pelago-model-routing/pelago-layered-budget'
import { createPelagoPrGhClient, type PelagoPrGhClient } from './pelago-pr-ci-gh-client'
import {
  buildAutoCiFixPrompt,
  computePrPollDelayMs,
  evaluatePrLifecycleTransition,
  MAX_CI_FIX_ATTEMPTS
} from './pelago-pr-ci-state-machine'
import type {
  PelagoPrBudgetCheckInput,
  PelagoPrBudgetGateResult,
  PelagoPrCiFixDispatchInput,
  PelagoPrEscalationEvent,
  PelagoPrSnapshot,
  PelagoPrStateChangeEvent,
  PelagoPrTrackRecord,
  TrackPullRequestInput
} from './pelago-pr-ci-types'

export type PelagoPrCiSupervisorOptions = {
  ghClient?: PelagoPrGhClient
  autoFixEnabled?: boolean
  maxFixAttempts?: number
  fixQuietWindowMs?: number
  pollDelays?: {
    checksFastMs?: number
    ciFailedMs?: number
    idleBaseMs?: number
    idleMaxMs?: number
  }
  now?: () => number
  /** Model Routing Center 3-tier budget gate (`模型路由中心` Company -> Department -> Bot). */
  canSpend?: (input: PelagoPrBudgetCheckInput) => Promise<PelagoPrBudgetGateResult>
  resolveBot?: (botId: string) => Bot | null
  listAllBots?: () => readonly Bot[]
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  dispatchCiFix?: (input: PelagoPrCiFixDispatchInput) => Promise<void>
  notifyFounder?: (event: PelagoPrEscalationEvent) => void | Promise<void>
  onStateChange?: (event: PelagoPrStateChangeEvent) => void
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
  private readonly notifyFounder?: PelagoPrCiSupervisorOptions['notifyFounder']
  private readonly onStateChange?: PelagoPrCiSupervisorOptions['onStateChange']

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
    this.notifyFounder = options.notifyFounder
    this.onStateChange = options.onStateChange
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
    const id = input.id?.trim() || input.prUrl.trim()
    const existing = this.records.get(id)
    if (existing) {
      return existing
    }
    const nowMs = this.now()
    const record: PelagoPrTrackRecord = {
      id,
      prUrl: input.prUrl.trim(),
      ...(input.prNumber !== undefined ? { prNumber: input.prNumber } : {}),
      repoPath: input.repoPath,
      ...(input.worktreeId ? { worktreeId: input.worktreeId } : {}),
      ...(input.branch ? { branch: input.branch } : {}),
      ...(input.botId ? { botId: input.botId } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      lifecycleState: input.initialState ?? 'open',
      fixAttempts: 0,
      idlePollCount: 0,
      createdAtMs: nowMs,
      updatedAtMs: nowMs
    }
    this.records.set(id, record)
    if (input.pollImmediately) {
      void this.pollNow(id)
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
    this.clearTimer(id)
    this.inFlight.add(id)
    try {
      const prRef = current.prUrl || String(current.prNumber ?? current.branch ?? '')
      const snapshot = await this.ghClient.viewPullRequest(
        current.repoPath,
        prRef,
        this.abortController.signal
      )
      if (this.disposed || !this.records.has(id)) {
        return null
      }
      if (!snapshot) {
        this.scheduleNextPoll(current)
        return current
      }
      const needsBudget =
        this.autoFixEnabled &&
        snapshot.state === 'OPEN' &&
        snapshot.mergeable !== 'CONFLICTING' &&
        snapshot.checksState === 'failure' &&
        snapshot.checksOver &&
        current.fixAttempts < this.maxFixAttempts
      const budgetGate = needsBudget
        ? await this.canSpendFn({ record: current, attempt: current.fixAttempts + 1 }).catch(
            (): PelagoPrBudgetGateResult => ({
              allowed: false,
              reason: 'Model Routing Center budget gate error; failing closed.'
            })
          )
        : undefined
      if (this.disposed || !this.records.has(id)) {
        return null
      }
      const decision = evaluatePrLifecycleTransition(current, snapshot, {
        nowMs: this.now(),
        autoFixEnabled: this.autoFixEnabled,
        budgetGate,
        fixQuietWindowMs: this.fixQuietWindowMs,
        maxFixAttempts: this.maxFixAttempts
      })
      let committed = decision.nextRecord
      this.records.set(id, committed)
      if (committed.lifecycleState !== current.lifecycleState) {
        this.onStateChange?.({
          record: committed,
          previousState: current.lifecycleState,
          nextState: committed.lifecycleState
        })
      }
      if (decision.action === 'escalate' && decision.escalationReason) {
        await this.notifyFounder?.({
          record: committed,
          reason: decision.escalationReason,
          message: decision.reasonText ?? `PR #${snapshot.number} escalated (${decision.escalationReason}).`,
          snapshot
        })
      } else if (decision.action === 'dispatch_ci_fix') {
        committed = await this.runAutoCiFixDispatch(id, committed, snapshot)
      }
      if (!this.disposed && this.records.has(id)) {
        this.scheduleNextPoll(committed)
      }
      return committed
    } finally {
      this.inFlight.delete(id)
    }
  }

  private async runAutoCiFixDispatch(
    id: string,
    record: PelagoPrTrackRecord,
    snapshot: PelagoPrSnapshot
  ): Promise<PelagoPrTrackRecord> {
    const checksWithLogs = await this.ghClient
      .fetchFailedCheckLogs(record.repoPath, snapshot.failedChecks, this.abortController.signal)
      .catch(() => snapshot.failedChecks)
    if (this.disposed || !this.records.has(id) || !this.dispatchCiFix) {
      return record
    }
    const prompt = buildAutoCiFixPrompt(record, snapshot, checksWithLogs)
    try {
      await this.dispatchCiFix({ record, snapshot, failedChecks: checksWithLogs, prompt, attempt: record.fixAttempts })
      return record
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      const message = `PR #${snapshot.number} auto-CI-fix dispatch failed: ${detail}`
      const escalated: PelagoPrTrackRecord = {
        ...record,
        lifecycleState: 'escalated',
        idlePollCount: 0,
        escalationReason: 'dispatch_failed',
        escalationDetail: message,
        updatedAtMs: this.now()
      }
      this.records.set(id, escalated)
      this.onStateChange?.({ record: escalated, previousState: record.lifecycleState, nextState: 'escalated' })
      await this.notifyFounder?.({ record: escalated, reason: 'dispatch_failed', message, snapshot })
      return escalated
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
      void this.pollNow(record.id)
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
