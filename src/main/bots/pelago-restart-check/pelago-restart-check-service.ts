// Strictly read-only post-restart & periodic (12h) self-check coordinator.
// Starts ~15s after window ready, repeats full check every 12h (DBs only on full check),
// bounds employee_readiness and company_tool to 10s each independently, and never prunes saved "Got it"
// dismissals when any part was unchecked or timed out.
import type { Automation } from '../../../shared/automations/automation-definition'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoPipelineDefinition, PelagoPipelineRun } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  emptyPelagoRestartCheckReport,
  type PelagoRestartCheckFinding,
  type PelagoRestartCheckReport,
  type PelagoRestartCheckUncheckedPart
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'
import type { ProvidersListSnapshot } from '../../model-fabric/model-fabric-provider-store'
import type { PelagoDiscoveredDatabase } from '../../sqlite/pelago-storage-discovery'
import type { SqliteDatabaseHealthOutcome } from '../../sqlite/pelago-sqlite-health-check'
import {
  applyRestartCheckDismissals,
  readRestartCheckDismissals,
  writeRestartCheckDismissals
} from './pelago-restart-check-dismissals'
import { buildRestartCheckReport, executeRestartCheckRun } from './pelago-restart-check-runner'
import type {
  ExtraCategoryRunResult,
  NotePendingItems,
  PelagoRestartCheckPagedSource
} from './pelago-restart-check-service-helpers'

export type { PelagoRestartCheckPagedSource }

export const DEFAULT_RESTART_CHECK_DELAY_MS = 15_000
export const RESTART_CHECK_PERIODIC_INTERVAL_MS = 12 * 60 * 60 * 1_000
export const RESTART_CHECK_EXTRA_CATEGORY_TIMEOUT_MS = 10_000
const LIVE_RECHECK_DEBOUNCE_MS = 1_000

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
  listFabricProviders?: () => Promise<ProvidersListSnapshot | null>
  runEmployeeReadiness?: (args: {
    bots: readonly Bot[] | null
    fabricSnap: ProvidersListSnapshot | null
    signal: AbortSignal
    now: number
  }) => Promise<ExtraCategoryRunResult>
  runCompanyTools?: (args: {
    bots: readonly Bot[] | null
    signal: AbortSignal
    now: number
    notePending?: NotePendingItems
  }) => Promise<ExtraCategoryRunResult>
  periodicIntervalMs?: number
  extraCategoryTimeoutMs?: number
  notifyChanged: () => void
  logWarn?: (message: string, detail?: unknown) => void
  now?: () => number
  startupAt?: number
}

export class PelagoRestartCheckService {
  readonly startupAt: number
  private cached: PelagoRestartCheckReport = emptyPelagoRestartCheckReport('pending', 0)
  private cachedDbFindings: PelagoRestartCheckFinding[] = []
  private cachedDbUnchecked: PelagoRestartCheckUncheckedPart[] = []
  private cachedToolFindings: PelagoRestartCheckFinding[] = []
  private cachedToolUnchecked: PelagoRestartCheckUncheckedPart[] = []
  private scheduled = false
  private disposed = false
  private readonly disposeAbort = new AbortController()
  private delayTimer: ReturnType<typeof setTimeout> | null = null
  private periodicTimer: ReturnType<typeof setTimeout> | null = null
  private liveRecheckTimer: ReturnType<typeof setTimeout> | null = null
  private inflight: Promise<PelagoRestartCheckReport> | null = null
  private lastCheckCompletedAt = 0

  constructor(private readonly deps: PelagoRestartCheckDeps) {
    this.startupAt = deps.startupAt ?? (deps.now ? deps.now() : Date.now())
  }

  private now = (): number => (this.deps.now ? this.deps.now() : Date.now())
  private logWarn = (msg: string, detail?: unknown): void => {
    if (this.deps.logWarn) {
      this.deps.logWarn(msg, detail)
    } else if (detail !== undefined) {
      console.warn(msg, detail)
    } else {
      console.warn(msg)
    }
  }

  getCachedReport(): PelagoRestartCheckReport {
    return this.cached
  }

  /** Schedules the initial startup check (~15s after window ready) and repeats full checks every 12h. */
  scheduleAfterWindowReady(delayMs = DEFAULT_RESTART_CHECK_DELAY_MS): void {
    if (this.disposed || this.scheduled) {
      return
    }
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

  private armPeriodicFullCheck(): void {
    if (this.periodicTimer) {
      clearTimeout(this.periodicTimer)
      this.periodicTimer = null
    }
    if (this.disposed || !this.scheduled) {
      return
    }
    const intervalMs = this.deps.periodicIntervalMs ?? RESTART_CHECK_PERIODIC_INTERVAL_MS
    this.periodicTimer = setTimeout(() => {
      this.periodicTimer = null
      if (!this.disposed) {
        void this.runCheck().catch((error: unknown) => {
          this.logWarn('[restart-check] periodic check failed', error)
        })
      }
    }, Math.max(1_000, intervalMs))
    this.periodicTimer.unref?.()
  }

  async getReport(
    options: { refresh?: boolean; runIfMissing?: boolean } = {}
  ): Promise<PelagoRestartCheckReport> {
    if (options.refresh) {
      return this.runCheck()
    }
    if (this.cached.status !== 'pending' || options.runIfMissing === false) {
      return this.cached
    }
    return this.runCheck()
  }

  /** Executes the complete read-only self-check (including databases); concurrent callers share one run. */
  async runCheck(): Promise<PelagoRestartCheckReport> {
    if (this.disposed) {
      return this.cached
    }
    if (this.inflight) {
      return this.inflight
    }
    const run = this.executeCheck(true)
    this.inflight = run
    try {
      return await run
    } finally {
      if (this.inflight === run) {
        this.inflight = null
      }
      if (!this.disposed && this.scheduled) {
        this.armPeriodicFullCheck()
      }
    }
  }

  /** Lightweight re-check of live non-DB findings after the user fixes an item in-app. */
  scheduleLiveRecheckIfNeeded(): void {
    if (
      this.disposed ||
      this.cached.status !== 'issues' ||
      this.liveRecheckTimer ||
      this.now() - this.lastCheckCompletedAt < LIVE_RECHECK_DEBOUNCE_MS ||
      !this.cached.allFindings.some((item) => item.category !== 'database')
    ) {
      return
    }
    this.liveRecheckTimer = setTimeout(() => {
      this.liveRecheckTimer = null
      if (!this.disposed && !this.inflight) {
        void this.executeCheck(false).catch(() => undefined)
      }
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
    const applied = applyRestartCheckDismissals(this.cached.allFindings, nextSaved, {
      pruneMissing: false
    })
    this.cached = buildRestartCheckReport({
      checkedAt: this.cached.checkedAt || this.now(),
      activeFindings: applied.activeFindings,
      allFindings: applied.allFindings,
      uncheckedParts: this.cached.uncheckedParts,
      skippedDatabases: this.cached.skippedDatabases
    })
    this.deps.notifyChanged()
    return this.cached
  }

  private async executeCheck(includeDatabases: boolean): Promise<PelagoRestartCheckReport> {
    const prevSignature = this.reportSignature(this.cached)
    const result = await executeRestartCheckRun({
      deps: this.deps,
      startupAt: this.startupAt,
      includeDatabases,
      extraTimeoutMs: this.deps.extraCategoryTimeoutMs ?? RESTART_CHECK_EXTRA_CATEGORY_TIMEOUT_MS,
      parentSignal: this.disposeAbort.signal,
      isDisposed: () => this.disposed,
      now: this.now,
      logWarn: this.logWarn,
      cache: {
        dbFindings: this.cachedDbFindings,
        dbUnchecked: this.cachedDbUnchecked,
        skippedDatabases: this.cached.skippedDatabases,
        toolFindings: this.cachedToolFindings,
        toolUnchecked: this.cachedToolUnchecked,
        hadToolFindings: this.cached.allFindings.some((item) => item.category === 'company_tool')
      }
    })
    this.cachedDbFindings = result.cache.dbFindings
    this.cachedDbUnchecked = result.cache.dbUnchecked
    this.cachedToolFindings = result.cache.toolFindings
    this.cachedToolUnchecked = result.cache.toolUnchecked
    this.cached = result.report
    this.lastCheckCompletedAt = this.now()
    if (!this.disposed && prevSignature !== this.reportSignature(result.report)) {
      this.deps.notifyChanged()
    }
    return result.report
  }

  private reportSignature(report: PelagoRestartCheckReport): string {
    return report.findings.map((item) => `${item.id}:${item.fingerprint}`).join('|')
  }

  dispose(): void {
    this.disposed = true
    this.disposeAbort.abort(new Error('restart_check_disposed'))
    if (this.delayTimer) {
      clearTimeout(this.delayTimer)
      this.delayTimer = null
    }
    if (this.periodicTimer) {
      clearTimeout(this.periodicTimer)
      this.periodicTimer = null
    }
    if (this.liveRecheckTimer) {
      clearTimeout(this.liveRecheckTimer)
      this.liveRecheckTimer = null
    }
  }
}
