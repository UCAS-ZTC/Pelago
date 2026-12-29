// Strictly read-only post-restart self-check coordinator: delayed ~15s after window ready, runs once per startup.
// Distinguishes "truly empty" ([]) from "could not read" (null) so read failures never emit false "missing" alerts
// and never prune saved "Got it" dismissals.
import type { Automation } from '../../../shared/automations/automation-definition'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoPipelineDefinition, PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  emptyPelagoRestartCheckReport,
  summarizePelagoRestartCheckCounts,
  type PelagoRestartCheckFinding,
  type PelagoRestartCheckReport,
  type PelagoRestartCheckSkippedDb,
  type PelagoRestartCheckSourceName,
  type PelagoRestartCheckUncheckedPart
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'
import type { PelagoDiscoveredDatabase } from '../../sqlite/pelago-storage-discovery'
import type { SqliteDatabaseHealthOutcome } from '../../sqlite/pelago-sqlite-health-check'
import { runRestartCheckDatabases, sortRestartCheckFindings } from './pelago-restart-check-db-findings'
import {
  applyRestartCheckDismissals,
  readRestartCheckDismissals,
  writeRestartCheckDismissals
} from './pelago-restart-check-dismissals'
import { collectBrokenReferenceFindings } from './pelago-restart-check-references'
import { collectStuckWorkFindings } from './pelago-restart-check-stuck'

export const DEFAULT_RESTART_CHECK_DELAY_MS = 15_000
const LIVE_RECHECK_DEBOUNCE_MS = 1_000

export type PelagoRestartCheckPagedSource<T> =
  | readonly T[]
  | { items: readonly T[]; truncated?: boolean }

export type PelagoRestartCheckDeps = {
  dismissedFilePath: () => string
  botsEnabled?: () => boolean
  listBots: () => readonly Bot[] | null | Promise<readonly Bot[] | null>
  listDepartments: () => Promise<readonly PelagoDepartmentRecord[] | null>
  listEventRules: () => Promise<readonly ZtcEventRule[] | null>
  listAutomations: () => readonly Automation[] | null | Promise<readonly Automation[] | null>
  listPipelines: () => Promise<readonly PelagoPipelineDefinition[] | null>
  listDelegations: () => Promise<PelagoRestartCheckPagedSource<PelagoDelegationRecord> | null>
  listPipelineRuns: () => Promise<PelagoRestartCheckPagedSource<PelagoPipelineRun> | null>
  listPendingPipelineProposals: () => Promise<readonly PelagoGovernanceProposalRecord[] | null>
  getPipelineRun: (runId: string) => Promise<PelagoPipelineRun | null>
  sessionExists: (sessionId: string) => Promise<boolean | null>
  isPipelineRunActive: (runId: string) => boolean
  discoverDatabases: () => Promise<readonly PelagoDiscoveredDatabase[] | null>
  checkDatabase: (entry: PelagoDiscoveredDatabase) => Promise<SqliteDatabaseHealthOutcome>
  notifyChanged: () => void
  logWarn?: (message: string, detail?: unknown) => void
  now?: () => number
  startupAt?: number
}

function unwrapPaged<T>(
  raw: PelagoRestartCheckPagedSource<T> | null
): { items: readonly T[] | null; truncated: boolean } {
  if (raw === null) { return { items: null, truncated: false } }
  if (Array.isArray(raw)) { return { items: raw, truncated: false } }
  const paged = raw as { items: readonly T[]; truncated?: boolean }
  return { items: paged.items, truncated: Boolean(paged.truncated) }
}

export class PelagoRestartCheckService {
  readonly startupAt: number
  private cached: PelagoRestartCheckReport = emptyPelagoRestartCheckReport('pending', 0)
  private cachedDbFindings: PelagoRestartCheckFinding[] = []
  private cachedDbUnchecked: PelagoRestartCheckUncheckedPart[] = []
  private scheduled = false
  private disposed = false
  private delayTimer: ReturnType<typeof setTimeout> | null = null
  private liveRecheckTimer: ReturnType<typeof setTimeout> | null = null
  private inflight: Promise<PelagoRestartCheckReport> | null = null
  private lastCheckCompletedAt = 0

  constructor(private readonly deps: PelagoRestartCheckDeps) {
    this.startupAt = deps.startupAt ?? (deps.now ? deps.now() : Date.now())
  }

  private now = (): number => (this.deps.now ? this.deps.now() : Date.now())
  private logWarn = (msg: string, detail?: unknown): void => {
    if (this.deps.logWarn) { this.deps.logWarn(msg, detail) }
    else if (detail !== undefined) { console.warn(msg, detail) }
    else { console.warn(msg) }
  }

  getCachedReport(): PelagoRestartCheckReport { return this.cached }

  /** Schedules the single post-startup check once after the first window is ready (~15s delay). */
  scheduleAfterWindowReady(delayMs = DEFAULT_RESTART_CHECK_DELAY_MS): void {
    if (this.disposed || this.scheduled) { return }
    this.scheduled = true
    this.delayTimer = setTimeout(() => {
      this.delayTimer = null
      if (!this.disposed) {
        void this.runCheck().catch((error: unknown) => {
          this.logWarn('[restart-check] background check failed', error)
        })
      }
    }, Math.max(0, delayMs))
    this.delayTimer.unref?.()
  }

  async getReport(
    options: { refresh?: boolean; runIfMissing?: boolean } = {}
  ): Promise<PelagoRestartCheckReport> {
    if (options.refresh) { return this.runCheck() }
    if (this.cached.status !== 'pending' || options.runIfMissing === false) { return this.cached }
    return this.runCheck()
  }

  /** Executes the complete read-only post-restart check once (serializing concurrent callers). */
  async runCheck(): Promise<PelagoRestartCheckReport> {
    if (this.disposed) { return this.cached }
    if (this.inflight) { return this.inflight }
    const run = this.executeCheck(true)
    this.inflight = run
    try { return await run } finally { if (this.inflight === run) { this.inflight = null } }
  }

  /** Lightweight re-check of live non-DB findings after the user fixes an item in-app. */
  scheduleLiveRecheckIfNeeded(): void {
    if (
      this.disposed || this.cached.status !== 'issues' || this.liveRecheckTimer ||
      this.now() - this.lastCheckCompletedAt < LIVE_RECHECK_DEBOUNCE_MS ||
      !this.cached.allFindings.some((item) => item.category !== 'database')
    ) { return }
    this.liveRecheckTimer = setTimeout(() => {
      this.liveRecheckTimer = null
      if (!this.disposed && !this.inflight) { void this.executeCheck(false).catch(() => undefined) }
    }, LIVE_RECHECK_DEBOUNCE_MS)
    this.liveRecheckTimer.unref?.()
  }

  async dismissFinding(findingId: string, fingerprint: string): Promise<PelagoRestartCheckReport> {
    const filePath = this.deps.dismissedFilePath()
    const saved = await readRestartCheckDismissals(filePath)
    const nextSaved = {
      version: 1 as const,
      dismissed: { ...saved.dismissed, [findingId]: { fingerprint, dismissedAt: this.now() } }
    }
    await writeRestartCheckDismissals(filePath, nextSaved)
    const applied = applyRestartCheckDismissals(this.cached.allFindings, nextSaved, { pruneMissing: false })
    this.cached = this.buildReport({
      checkedAt: this.cached.checkedAt || this.now(),
      activeFindings: applied.activeFindings,
      allFindings: applied.allFindings,
      uncheckedParts: this.cached.uncheckedParts,
      skippedDatabases: this.cached.skippedDatabases
    })
    this.deps.notifyChanged()
    return this.cached
  }

  private async readSource<T>(
    source: PelagoRestartCheckSourceName,
    unchecked: PelagoRestartCheckUncheckedPart[],
    loader: () => T | null | Promise<T | null>
  ): Promise<T | null> {
    try {
      const result = await loader()
      if (result === null) { unchecked.push({ source, reason: 'read_failed' }) }
      return result
    } catch (error) {
      unchecked.push({ source, reason: 'read_failed' })
      this.logWarn(`[restart-check] could not read ${source}, skipping dependent checks`, error)
      return null
    }
  }

  private async executeCheck(includeDatabases: boolean): Promise<PelagoRestartCheckReport> {
    const now = this.now()
    const prevSignature = this.reportSignature(this.cached)
    const uncheckedParts: PelagoRestartCheckUncheckedPart[] = []
    let refFindings: PelagoRestartCheckFinding[] = []
    let stuckFindings: PelagoRestartCheckFinding[] = []

    const botsEnabled = this.deps.botsEnabled ? this.deps.botsEnabled() : true
    if (!botsEnabled) {
      uncheckedParts.push({ source: 'bots', reason: 'disabled' })
    } else {
      const [
        bots, departments, eventRules, automations, pipelines,
        rawDelegations, rawPipelineRuns, pendingPipelineProposals
      ] = await Promise.all([
        this.readSource('bots', uncheckedParts, () => this.deps.listBots()),
        this.readSource('departments', uncheckedParts, () => this.deps.listDepartments()),
        this.readSource('event_rules', uncheckedParts, () => this.deps.listEventRules()),
        this.readSource('automations', uncheckedParts, () => this.deps.listAutomations()),
        this.readSource('workflows', uncheckedParts, () => this.deps.listPipelines()),
        this.readSource('delegations', uncheckedParts, () => this.deps.listDelegations()),
        this.readSource('workflow_runs', uncheckedParts, () => this.deps.listPipelineRuns()),
        this.readSource('approvals', uncheckedParts, () => this.deps.listPendingPipelineProposals())
      ])
      const delegations = unwrapPaged(rawDelegations)
      if (delegations.truncated) { uncheckedParts.push({ source: 'delegations', reason: 'truncated' }) }
      const pipelineRuns = unwrapPaged(rawPipelineRuns)
      if (pipelineRuns.truncated) { uncheckedParts.push({ source: 'workflow_runs', reason: 'truncated' }) }
      refFindings = collectBrokenReferenceFindings({
        bots, departments, eventRules, automations, pipelines, now
      })
      const stuckRes = await collectStuckWorkFindings({
        bots,
        delegations: delegations.items,
        pipelineRuns: pipelineRuns.items,
        pendingPipelineProposals,
        startupAt: this.startupAt,
        now,
        sessionExists: this.deps.sessionExists,
        isPipelineRunActive: this.deps.isPipelineRunActive,
        getPipelineRun: this.deps.getPipelineRun
      })
      stuckFindings = stuckRes.findings
      uncheckedParts.push(...stuckRes.uncheckedParts)
    }

    let dbFindings = this.cachedDbFindings
    let dbUnchecked = this.cachedDbUnchecked
    let skippedDatabases = this.cached.skippedDatabases
    if (includeDatabases) {
      const dbResult = await runRestartCheckDatabases({
        discoverDatabases: this.deps.discoverDatabases,
        checkDatabase: this.deps.checkDatabase,
        isDisposed: () => this.disposed,
        now: this.now,
        checkedAt: now,
        logWarn: this.logWarn
      })
      dbFindings = dbResult.findings
      dbUnchecked = dbResult.unchecked
      skippedDatabases = dbResult.skipped
      this.cachedDbFindings = dbFindings
      this.cachedDbUnchecked = dbUnchecked
    }
    uncheckedParts.push(...dbUnchecked)

    const rawFindings = sortRestartCheckFindings([...refFindings, ...stuckFindings, ...dbFindings])
    const dismissedPath = this.deps.dismissedFilePath()
    const saved = await readRestartCheckDismissals(dismissedPath)
    // Never prune saved "Got it" records on an incomplete check so temporarily unread findings stay acknowledged.
    const applied = applyRestartCheckDismissals(rawFindings, saved, {
      pruneMissing: uncheckedParts.length === 0
    })
    if (applied.changed) {
      await writeRestartCheckDismissals(dismissedPath, applied.nextSaved).catch((error: unknown) => {
        this.logWarn('[restart-check] could not update dismissal file', error)
      })
    }

    const report = this.buildReport({
      checkedAt: now,
      activeFindings: applied.activeFindings,
      allFindings: applied.allFindings,
      uncheckedParts,
      skippedDatabases
    })
    this.cached = report
    this.lastCheckCompletedAt = this.now()
    if (!this.disposed && prevSignature !== this.reportSignature(report)) {
      this.deps.notifyChanged()
    }
    return report
  }

  private buildReport(input: {
    checkedAt: number
    activeFindings: PelagoRestartCheckFinding[]
    allFindings: PelagoRestartCheckFinding[]
    uncheckedParts: PelagoRestartCheckUncheckedPart[]
    skippedDatabases: PelagoRestartCheckSkippedDb[]
  }): PelagoRestartCheckReport {
    return {
      checkedAt: input.checkedAt,
      status:
        input.activeFindings.length > 0
          ? 'issues'
          : input.uncheckedParts.length > 0
            ? 'incomplete'
            : 'clean',
      findings: input.activeFindings,
      allFindings: input.allFindings,
      uncheckedParts: input.uncheckedParts,
      skippedDatabases: input.skippedDatabases,
      counts: summarizePelagoRestartCheckCounts({
        findings: input.activeFindings,
        allFindings: input.allFindings
      })
    }
  }

  private reportSignature(report: PelagoRestartCheckReport): string {
    return report.findings.map((item) => `${item.id}:${item.fingerprint}`).join('|')
  }

  dispose(): void {
    this.disposed = true
    if (this.delayTimer) { clearTimeout(this.delayTimer); this.delayTimer = null }
    if (this.liveRecheckTimer) { clearTimeout(this.liveRecheckTimer); this.liveRecheckTimer = null }
  }
}
