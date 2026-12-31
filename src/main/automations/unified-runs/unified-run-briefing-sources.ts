// Source collectors (automation runs, event dispatches, artifacts) for Briefing Home completion-time queries.
import type { ReadonlyAutomationRun } from '../../../shared/automations/history/automation-run'
import {
  getAutomationRunLastRunAt,
  getAutomationRunListedAt
} from '../../../shared/automations/history/automation-run'
import {
  compareUnifiedRunsDesc,
  type BriefingRecentSourceError,
  type UnifiedRunFailingSchedule,
  type UnifiedRunItem
} from '../../../shared/automations/unified-run-history'
import type { UnifiedRunTranslate } from '../../../shared/automations/unified-run-reason-format'
import type { PelagoVerifiedArtifactSummary } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { normalizeArtifactPathKey } from './unified-run-briefing-artifacts'
import { computeConsecutiveFailingSchedules } from './unified-run-briefing-stats'
import { mapAutomationRunToUnified, mapEventDispatchToUnified } from './unified-run-mappers'
import { readWakeOutcomes } from './unified-run-wake-outcomes'
import { isUnifiedItemVisibleInScope, type UnifiedRunCallerScope } from './unified-run-scope'

export const BRIEFING_ARTIFACTS_SCAN_LIMIT = 200
export const BRIEFING_EVENTS_SCAN_LIMIT = 500

export type TaggedBriefingEvent = {
  item: UnifiedRunItem
  spawnedPipeId: string | null
}

export function isFinalBriefingOutcome(outcome: UnifiedRunItem['outcome']): boolean {
  return outcome === 'done' || outcome === 'failed'
}

const PASSES_ON: ReadonlySet<string> = new Set(['notify_im', 'emit_event', 'run_automation'])

/** A notice that arrived is no finished work, and an automation it started has a row of its own. */
function onlyPassedOn(
  dispatch: { actionKind: string },
  outcome: UnifiedRunItem['outcome']
): boolean {
  return outcome === 'done' && PASSES_ON.has(dispatch.actionKind)
}

export function resolveAutomationRunFinishedAt(run: ReadonlyAutomationRun): number {
  return (
    run.outputSnapshot?.capturedAt ??
    run.usage?.collectedAt ??
    run.precheckResult?.completedAt ??
    (getAutomationRunLastRunAt(run) || getAutomationRunListedAt(run) || run.createdAt)
  )
}

export function collectBriefingAutomationRuns(input: {
  runtime: OrcaRuntimeService
  botNameById: ReadonlyMap<string, string>
  scope: UnifiedRunCallerScope
  translate: UnifiedRunTranslate
  sinceMs: number
  untilMs: number
  limit: number
  now: number
}): {
  items: UnifiedRunItem[]
  doneCount: number
  failedCount: number
  failingSchedules: UnifiedRunFailingSchedule[]
  linkedSessionIds: string[]
  linkedPaths: string[]
  error?: string
} {
  const linkedSessionIds: string[] = []
  const linkedPaths: string[] = []
  try {
    const automations = input.runtime.listAutomations()
    const autoById = new Map(automations.map((a) => [a.id, a]))
    const rawRuns = input.runtime.listAutomationRuns()
    const visibleScheduled: UnifiedRunItem[] = []
    const matched: UnifiedRunItem[] = []
    let doneCount = 0
    let failedCount = 0

    for (const run of rawRuns) {
      if (run.chatSessionId) {
        linkedSessionIds.push(run.chatSessionId)
      }
      for (const deliv of run.deliverables ?? []) {
        if (deliv.path) {
          linkedPaths.push(normalizeArtifactPathKey(deliv.path))
        }
      }
      const mapped = mapAutomationRunToUnified({
        run,
        automation: autoById.get(run.automationId),
        botNameById: input.botNameById,
        now: input.now,
        scrub: input.scope.scrub,
        translate: input.translate
      })
      if (!isUnifiedItemVisibleInScope(mapped, input.scope)) {
        continue
      }
      const finishedAt = resolveAutomationRunFinishedAt(run)
      const item: UnifiedRunItem = { ...mapped, occurredAt: finishedAt }
      if (item.kind === 'scheduled') {
        visibleScheduled.push(item)
      }
      if (!isFinalBriefingOutcome(item.outcome) || finishedAt < input.sinceMs || finishedAt > input.untilMs) {
        continue
      }
      matched.push(item)
      if (item.outcome === 'done') {
        doneCount += 1
      } else {
        failedCount += 1
      }
    }
    matched.sort(compareUnifiedRunsDesc)
    return {
      items: matched.slice(0, input.limit),
      doneCount,
      failedCount,
      failingSchedules: computeConsecutiveFailingSchedules(visibleScheduled, autoById),
      linkedSessionIds,
      linkedPaths
    }
  } catch (error: unknown) {
    return {
      items: [],
      doneCount: 0,
      failedCount: 0,
      failingSchedules: [],
      linkedSessionIds,
      linkedPaths,
      error: error instanceof Error ? error.message : String(error)
    }
  }
}

export async function collectBriefingArtifactsAndEvents(input: {
  runtime: OrcaRuntimeService
  botNameById: ReadonlyMap<string, string>
  scope: UnifiedRunCallerScope
  translate: UnifiedRunTranslate
  sinceMs: number
  untilMs: number
  automationReadFailed: boolean
}): Promise<{
  artifacts: PelagoVerifiedArtifactSummary[]
  eventCandidates: TaggedBriefingEvent[]
  spawnedPipeIds: string[]
  linkedSessionIds: string[]
  truncated: boolean
  sourceErrors: BriefingRecentSourceError[]
}> {
  const sourceErrors: BriefingRecentSourceError[] = []
  const [artifactsRes, eventsRes] = await Promise.all([
    (async () => {
      if (!input.runtime.pelagoArtifacts?.listInWindow) {
        return { artifacts: [] as PelagoVerifiedArtifactSummary[], truncated: false }
      }
      const rows = await input.runtime.pelagoArtifacts.listInWindow({
        sinceMs: input.sinceMs,
        untilMs: input.untilMs,
        limit: BRIEFING_ARTIFACTS_SCAN_LIMIT + 1
      })
      return {
        artifacts: rows.slice(0, BRIEFING_ARTIFACTS_SCAN_LIMIT),
        truncated: rows.length > BRIEFING_ARTIFACTS_SCAN_LIMIT
      }
    })().catch((error: unknown) => {
      sourceErrors.push({
        source: 'artifact',
        message: error instanceof Error ? error.message : String(error)
      })
      return { artifacts: [] as PelagoVerifiedArtifactSummary[], truncated: false }
    }),
    (async () => {
      if (!input.runtime.ztcEvents?.listFinishedDispatches) {
        return { rows: [], rules: [], truncated: false }
      }
      const [rows, rules] = await Promise.all([
        input.runtime.ztcEvents.listFinishedDispatches({
          sinceMs: input.sinceMs,
          untilMs: input.untilMs,
          limit: BRIEFING_EVENTS_SCAN_LIMIT + 1
        }),
        input.runtime.ztcEvents.engine.listRules().catch(() => [])
      ])
      return {
        rows: rows.slice(0, BRIEFING_EVENTS_SCAN_LIMIT),
        rules,
        truncated: rows.length > BRIEFING_EVENTS_SCAN_LIMIT
      }
    })().catch((error: unknown) => {
      if (!input.automationReadFailed) {
        sourceErrors.push({
          source: 'event',
          message: error instanceof Error ? error.message : String(error)
        })
      }
      return { rows: [], rules: [], truncated: false }
    })
  ])

  const wakeOutcomes = await readWakeOutcomes(eventsRes.rows)
  const ruleById = new Map(eventsRes.rules.map((r) => [r.id, r] as const))
  const eventCandidates: TaggedBriefingEvent[] = []
  const spawnedPipeIds: string[] = []
  const linkedSessionIds: string[] = []

  for (const dsp of eventsRes.rows) {
    const mapped = mapEventDispatchToUnified({
      dispatch: dsp,
      rule: ruleById.get(dsp.ruleId),
      botNameById: input.botNameById,
      scrub: input.scope.scrub,
      translate: input.translate,
      wakeOutcomes
    })
    if (
      !isUnifiedItemVisibleInScope(mapped, input.scope) ||
      !isFinalBriefingOutcome(mapped.outcome) ||
      onlyPassedOn(dsp, mapped.outcome)
    ) {
      continue
    }
    const finishedAt = dsp.finishedAt > 0 ? dsp.finishedAt : dsp.startedAt
    if (finishedAt < input.sinceMs || finishedAt > input.untilMs) {
      continue
    }
    const spawnedPipeId =
      dsp.actionKind === 'run_pipeline' && dsp.status === 'ok' && typeof dsp.metadata?.runId === 'string'
        ? dsp.metadata.runId
        : null
    if (spawnedPipeId) {
      spawnedPipeIds.push(spawnedPipeId)
    }
    // Files made in an employee's main chat are mostly not this trigger's; hiding them all would lose real results.
    if (dsp.metadata?.target === 'new_chat' && typeof dsp.metadata.sessionId === 'string') {
      linkedSessionIds.push(dsp.metadata.sessionId)
    }
    eventCandidates.push({ item: { ...mapped, occurredAt: finishedAt }, spawnedPipeId })
  }

  return {
    artifacts: artifactsRes.artifacts,
    eventCandidates,
    spawnedPipeIds,
    linkedSessionIds,
    truncated: artifactsRes.truncated || eventsRes.truncated,
    sourceErrors
  }
}
