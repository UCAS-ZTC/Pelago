// Execution pipeline for a single read-only restart & readiness self-check pass.
import type { Bot } from '../../../shared/bot-types'
import {
  summarizePelagoRestartCheckCounts,
  type PelagoRestartCheckFinding,
  type PelagoRestartCheckReport,
  type PelagoRestartCheckSkippedDb,
  type PelagoRestartCheckSourceName,
  type PelagoRestartCheckUncheckedPart
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { ProvidersListSnapshot } from '../../model-fabric/model-fabric-provider-store'
import { runRestartCheckDatabases, sortRestartCheckFindings } from './pelago-restart-check-db-findings'
import {
  applyRestartCheckDismissals,
  readRestartCheckDismissals,
  writeRestartCheckDismissals
} from './pelago-restart-check-dismissals'
import { collectBrokenReferenceFindings } from './pelago-restart-check-references'
import { collectScheduleAndModelReferenceFindings } from './pelago-restart-check-schedule-refs'
import type { PelagoRestartCheckDeps } from './pelago-restart-check-service'
import {
  runBoundedExtraCategory,
  unwrapPaged,
  type ExtraCategoryRunResult
} from './pelago-restart-check-service-helpers'
import { collectStuckWorkFindings } from './pelago-restart-check-stuck'

export type RestartCheckRunCache = {
  dbFindings: PelagoRestartCheckFinding[]
  dbUnchecked: PelagoRestartCheckUncheckedPart[]
  skippedDatabases: PelagoRestartCheckSkippedDb[]
  toolFindings: PelagoRestartCheckFinding[]
  toolUnchecked: PelagoRestartCheckUncheckedPart[]
  hadToolFindings: boolean
}

export function buildRestartCheckReport(input: {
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

async function readSource<T>(
  source: PelagoRestartCheckSourceName,
  unchecked: PelagoRestartCheckUncheckedPart[],
  loader: () => T | null | Promise<T | null>,
  logWarn: (message: string, detail?: unknown) => void
): Promise<T | null> {
  try {
    const result = await loader()
    if (result === null) {
      unchecked.push({ source, reason: 'read_failed' })
    }
    return result
  } catch (error) {
    unchecked.push({ source, reason: 'read_failed' })
    logWarn(`[restart-check] could not read ${source}, skipping dependent checks`, error)
    return null
  }
}

export async function executeRestartCheckRun(input: {
  deps: PelagoRestartCheckDeps
  startupAt: number
  includeDatabases: boolean
  extraTimeoutMs: number
  parentSignal: AbortSignal
  isDisposed: () => boolean
  now: () => number
  logWarn: (message: string, detail?: unknown) => void
  cache: RestartCheckRunCache
}): Promise<{ report: PelagoRestartCheckReport; cache: RestartCheckRunCache }> {
  const { deps, includeDatabases, extraTimeoutMs, parentSignal, isDisposed, now, logWarn } = input
  const checkedAt = now()
  const uncheckedParts: PelagoRestartCheckUncheckedPart[] = []
  let refFindings: PelagoRestartCheckFinding[] = []
  let stuckFindings: PelagoRestartCheckFinding[] = []
  let readinessFindings: PelagoRestartCheckFinding[] = []
  let toolFindings = input.cache.toolFindings
  let toolUnchecked = input.cache.toolUnchecked

  const botsEnabled = deps.botsEnabled ? deps.botsEnabled() : true
  if (!botsEnabled) {
    uncheckedParts.push({ source: 'bots', reason: 'disabled' })
  } else {
    const [
      bots, departments, eventRules, automations, pipelines,
      rawDelegations, rawPipelineRuns, pendingPipelineProposals, fabricSnap
    ] = await Promise.all([
      readSource('bots', uncheckedParts, () => deps.listBots(), logWarn),
      readSource('departments', uncheckedParts, () => deps.listDepartments(), logWarn),
      readSource('event_rules', uncheckedParts, () => deps.listEventRules(), logWarn),
      readSource('automations', uncheckedParts, () => deps.listAutomations(), logWarn),
      readSource('workflows', uncheckedParts, () => deps.listPipelines(), logWarn),
      readSource('delegations', uncheckedParts, () => deps.listDelegations(), logWarn),
      readSource('workflow_runs', uncheckedParts, () => deps.listPipelineRuns(), logWarn),
      readSource('approvals', uncheckedParts, () => deps.listPendingPipelineProposals(), logWarn),
      deps.listFabricProviders
        ? readSource('model_routing', uncheckedParts, () => deps.listFabricProviders!(), logWarn)
        : Promise.resolve<ProvidersListSnapshot | null>(null)
    ])
    const delegations = unwrapPaged(rawDelegations)
    if (delegations.truncated) {
      uncheckedParts.push({ source: 'delegations', reason: 'truncated' })
    }
    const pipelineRuns = unwrapPaged(rawPipelineRuns)
    if (pipelineRuns.truncated) {
      uncheckedParts.push({ source: 'workflow_runs', reason: 'truncated' })
    }

    const baseRefs = collectBrokenReferenceFindings({
      bots, departments, eventRules, automations, pipelines, now: checkedAt
    })
    const schedRefs = collectScheduleAndModelReferenceFindings({
      bots, departments, automations, pipelines, fabricSnap, now: checkedAt
    })
    refFindings = [...baseRefs, ...schedRefs.findings]
    uncheckedParts.push(...schedRefs.uncheckedParts)

    const botsForTools: readonly Bot[] | null = bots
    const shouldRunTools = includeDatabases || input.cache.hadToolFindings
    const [stuckRes, readinessRes, toolsRes] = await Promise.all([
      collectStuckWorkFindings({
        bots,
        delegations: delegations.items,
        pipelineRuns: pipelineRuns.items,
        pendingPipelineProposals,
        startupAt: input.startupAt,
        now: checkedAt,
        sessionExists: deps.sessionExists,
        isPipelineRunActive: deps.isPipelineRunActive,
        getPipelineRun: deps.getPipelineRun
      }),
      runBoundedExtraCategory({
        source: 'employee_readiness',
        timeoutMs: extraTimeoutMs,
        parentSignal,
        now,
        logWarn,
        runner: deps.runEmployeeReadiness
          ? (signal) => deps.runEmployeeReadiness!({ bots, fabricSnap, signal, now: checkedAt })
          : undefined
      }),
      shouldRunTools
        ? runBoundedExtraCategory({
            source: 'company_tools',
            timeoutMs: extraTimeoutMs,
            parentSignal,
            now,
            logWarn,
            runner: deps.runCompanyTools
              ? (signal, notePending) =>
                  deps.runCompanyTools!({ bots: botsForTools, signal, now: checkedAt, notePending })
              : undefined
          })
        : Promise.resolve<ExtraCategoryRunResult | null>(null)
    ])
    stuckFindings = stuckRes.findings
    uncheckedParts.push(...stuckRes.uncheckedParts)
    readinessFindings = readinessRes.findings
    uncheckedParts.push(...readinessRes.uncheckedParts)
    if (toolsRes !== null) {
      toolFindings = toolsRes.findings
      toolUnchecked = toolsRes.uncheckedParts
    }
    uncheckedParts.push(...toolUnchecked)
  }

  let dbFindings = input.cache.dbFindings
  let dbUnchecked = input.cache.dbUnchecked
  let skippedDatabases = input.cache.skippedDatabases
  if (includeDatabases) {
    const dbResult = await runRestartCheckDatabases({
      discoverDatabases: deps.discoverDatabases,
      checkDatabase: deps.checkDatabase,
      isDisposed,
      now,
      checkedAt,
      logWarn
    })
    dbFindings = dbResult.findings
    dbUnchecked = dbResult.unchecked
    skippedDatabases = dbResult.skipped
  }
  uncheckedParts.push(...dbUnchecked)

  const rawFindings = sortRestartCheckFindings([
    ...refFindings,
    ...stuckFindings,
    ...readinessFindings,
    ...toolFindings,
    ...dbFindings
  ])
  const dismissedPath = deps.dismissedFilePath()
  const saved = await readRestartCheckDismissals(dismissedPath)
  // Never prune saved "Got it" records on an incomplete check so temporarily unread findings stay acknowledged.
  const applied = applyRestartCheckDismissals(rawFindings, saved, {
    pruneMissing: uncheckedParts.length === 0
  })
  if (applied.changed) {
    await writeRestartCheckDismissals(dismissedPath, applied.nextSaved).catch((error: unknown) => {
      logWarn('[restart-check] could not update dismissal file', error)
    })
  }

  const report = buildRestartCheckReport({
    checkedAt,
    activeFindings: applied.activeFindings,
    allFindings: applied.allFindings,
    uncheckedParts,
    skippedDatabases
  })
  return {
    report,
    cache: {
      dbFindings,
      dbUnchecked,
      skippedDatabases,
      toolFindings,
      toolUnchecked,
      hadToolFindings: applied.allFindings.some((item) => item.category === 'company_tool')
    }
  }
}
