// Background post-restart self-check coordinator: delayed ~15s after window ready, runs once per startup.
import type { Automation } from '../../../shared/automations/automation-definition'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type {
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord
} from '../../../shared/ztc-bots/pelago-governance-contract'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  emptyPelagoRestartCheckReport,
  summarizePelagoRestartCheckCounts,
  type PelagoRestartCheckFinding,
  type PelagoRestartCheckReport,
  type PelagoRestartCheckSkippedDb
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { ZtcEventRule } from '../../../shared/ztc-events/ztc-event-types'
import type { PelagoDiscoveredDatabase } from '../../sqlite/pelago-storage-discovery'
import type { SqliteDatabaseHealthOutcome } from '../../sqlite/pelago-sqlite-health-check'
import type { PelagoAuditAppendInput } from '../pelago-org/pelago-org-store'
import {
  mapDbHealthOutcomesToFindings,
  sortRestartCheckFindings
} from './pelago-restart-check-db-findings'
import {
  applyRestartCheckDismissals,
  readRestartCheckDismissals,
  writeRestartCheckDismissals
} from './pelago-restart-check-dismissals'
import { collectBrokenReferenceFindings } from './pelago-restart-check-references'
import { collectStuckWorkAndAutoClose } from './pelago-restart-check-stuck'

export const DEFAULT_RESTART_CHECK_DELAY_MS = 15_000
const LIVE_RECHECK_DEBOUNCE_MS = 1_000

export type PelagoRestartCheckDeps = {
  dismissedFilePath: () => string
  listBots: () => readonly Bot[]
  listDepartments: () => Promise<readonly PelagoDepartmentRecord[]>
  listEventRules: () => Promise<readonly ZtcEventRule[]>
  listAutomations: () => readonly Automation[]
  listPipelines: () => Promise<readonly PelagoPipelineDefinition[]>
  listDelegations: () => Promise<readonly PelagoDelegationRecord[]>
  listPipelineRuns: () => Promise<readonly PelagoPipelineRun[]>
  listPendingProposals: () => Promise<readonly PelagoGovernanceProposalRecord[]>
  getPipelineRun: (runId: string) => Promise<PelagoPipelineRun | null>
  sessionExists: (sessionId: string) => Promise<boolean | null>
  isPipelineRunActive: (runId: string) => boolean
  hasPendingExecutionWaiter: (proposalId: string) => boolean
  closeNoEffectProposal: (
    proposalId: string,
    reason: string
  ) => Promise<PelagoGovernanceProposalRecord | null>
  recordAudit: (input: PelagoAuditAppendInput) => Promise<PelagoGovernanceAuditRecord | null>
  discoverDatabases: () => Promise<readonly PelagoDiscoveredDatabase[]>
  checkDatabase: (entry: PelagoDiscoveredDatabase) => Promise<SqliteDatabaseHealthOutcome>
  notifyChanged: () => void
  logWarn?: (message: string, detail?: unknown) => void
  now?: () => number
  startupAt?: number
}

export class PelagoRestartCheckService {
  private readonly startupAt: number
  private cached: PelagoRestartCheckReport = emptyPelagoRestartCheckReport('pending', 0)
  private cachedDbFindings: PelagoRestartCheckFinding[] = []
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

  /** Schedules the single post-startup check once after the first window is ready (~15s delay). */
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

  /** Executes the complete post-restart check once (serializing concurrent callers). */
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
    }
  }

  /** Lightweight re-check of live non-DB findings after the user fixes an item in-app. */
  scheduleLiveRecheckIfNeeded(): void {
    if (
      this.disposed ||
      this.cached.status !== 'issues' ||
      this.liveRecheckTimer ||
      this.now() - this.lastCheckCompletedAt < LIVE_RECHECK_DEBOUNCE_MS
    ) {
      return
    }
    if (!this.cached.allFindings.some((item) => item.category !== 'database')) {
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
      dismissed: {
        ...saved.dismissed,
        [findingId]: { fingerprint, dismissedAt: this.now() }
      }
    }
    await writeRestartCheckDismissals(filePath, nextSaved)
    const applied = applyRestartCheckDismissals(this.cached.allFindings, nextSaved)
    this.cached = this.buildReport({
      checkedAt: this.cached.checkedAt || this.now(),
      activeFindings: applied.activeFindings,
      allFindings: applied.allFindings,
      autoActions: this.cached.autoActions,
      skippedDatabases: this.cached.skippedDatabases
    })
    this.deps.notifyChanged()
    return this.cached
  }

  private async executeCheck(includeDatabases: boolean): Promise<PelagoRestartCheckReport> {
    const now = this.now()
    const prevSignature = this.reportSignature(this.cached)
    const bots = this.deps.listBots()
    const automations = this.deps.listAutomations()
    const [departments, eventRules, pipelines, delegations, pipelineRuns, pendingProposals] =
      await Promise.all([
        this.deps.listDepartments().catch(() => []),
        this.deps.listEventRules().catch(() => []),
        this.deps.listPipelines().catch(() => []),
        this.deps.listDelegations().catch(() => []),
        this.deps.listPipelineRuns().catch(() => []),
        this.deps.listPendingProposals().catch(() => [])
      ])

    const refFindings = collectBrokenReferenceFindings({
      bots, departments, eventRules, automations, pipelines, now
    })
    const stuckRes = await collectStuckWorkAndAutoClose({
      bots, delegations, pipelineRuns, pendingProposals, startupAt: this.startupAt, now,
      sessionExists: this.deps.sessionExists,
      isPipelineRunActive: this.deps.isPipelineRunActive,
      hasPendingExecutionWaiter: this.deps.hasPendingExecutionWaiter,
      getPipelineRun: this.deps.getPipelineRun,
      ...(includeDatabases
        ? { closeNoEffectProposal: this.deps.closeNoEffectProposal, recordAudit: this.deps.recordAudit }
        : {})
    })

    let dbFindings = this.cachedDbFindings
    let skippedDatabases = this.cached.skippedDatabases
    if (includeDatabases) {
      const dbEntries = await this.deps.discoverDatabases().catch(() => [])
      const outcomes: SqliteDatabaseHealthOutcome[] = []
      const catchSkipped: PelagoRestartCheckSkippedDb[] = []
      for (const entry of dbEntries) {
        if (this.disposed) {
          break
        }
        const checkStart = this.now()
        try {
          outcomes.push(await this.deps.checkDatabase(entry))
        } catch (error) {
          catchSkipped.push({
            name: entry.name, dbArea: entry.category, reason: 'timeout',
            elapsedMs: Math.max(0, this.now() - checkStart)
          })
          this.logWarn(`[restart-check] database check timed out or failed for ${entry.name}, skipping`, error)
        }
      }
      const mapped = mapDbHealthOutcomesToFindings(outcomes, now, this.logWarn)
      dbFindings = mapped.findings
      skippedDatabases = [...catchSkipped, ...mapped.skipped]
      this.cachedDbFindings = dbFindings
    }

    const rawFindings = sortRestartCheckFindings([...refFindings, ...stuckRes.findings, ...dbFindings])
    const dismissedPath = this.deps.dismissedFilePath()
    const saved = await readRestartCheckDismissals(dismissedPath)
    const applied = applyRestartCheckDismissals(rawFindings, saved)
    if (applied.changed) {
      await writeRestartCheckDismissals(dismissedPath, applied.nextSaved).catch((error: unknown) => {
        this.logWarn('[restart-check] could not prune dismissal file', error)
      })
    }

    const report = this.buildReport({
      checkedAt: now,
      activeFindings: applied.activeFindings,
      allFindings: applied.allFindings,
      autoActions: includeDatabases ? stuckRes.autoActions : this.cached.autoActions,
      skippedDatabases
    })
    this.cached = report
    this.lastCheckCompletedAt = this.now()
    const changed =
      prevSignature !== this.reportSignature(report) ||
      (includeDatabases && stuckRes.autoActions.length > 0)
    if (!this.disposed && changed) {
      this.deps.notifyChanged()
    }
    return report
  }

  private buildReport(input: {
    checkedAt: number
    activeFindings: PelagoRestartCheckFinding[]
    allFindings: PelagoRestartCheckFinding[]
    autoActions: PelagoRestartCheckReport['autoActions']
    skippedDatabases: PelagoRestartCheckSkippedDb[]
  }): PelagoRestartCheckReport {
    return {
      checkedAt: input.checkedAt,
      status: input.activeFindings.length > 0 ? 'issues' : 'clean',
      findings: input.activeFindings,
      allFindings: input.allFindings,
      autoActions: input.autoActions,
      skippedDatabases: input.skippedDatabases,
      counts: summarizePelagoRestartCheckCounts({
        findings: input.activeFindings,
        allFindings: input.allFindings,
        autoActions: input.autoActions
      })
    }
  }

  private reportSignature(report: PelagoRestartCheckReport): string {
    return report.findings.map((item) => `${item.id}:${item.fingerprint}`).join('|')
  }

  dispose(): void {
    this.disposed = true
    if (this.delayTimer) {
      clearTimeout(this.delayTimer)
      this.delayTimer = null
    }
    if (this.liveRecheckTimer) {
      clearTimeout(this.liveRecheckTimer)
      this.liveRecheckTimer = null
    }
  }
}
