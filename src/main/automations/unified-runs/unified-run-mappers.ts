// Source-to-unified mappers for scheduled runs, event triggers, workflow runs, and delegations.
import type { Automation } from '../../../shared/automations/automation-definition'
import {
  getAutomationRunLastRunAt,
  getAutomationRunListedAt,
  isFinalAutomationRunStatus,
  type ReadonlyAutomationRun
} from '../../../shared/automations/history/automation-run'
import { wasRunStopped } from '../../../shared/automations/history/automation-run-stopped'
import type {
  UnifiedRunCost,
  UnifiedRunDeliverable,
  UnifiedRunItem,
  UnifiedRunKind,
  UnifiedRunOutcome
} from '../../../shared/automations/unified-run-history'
import type {
  PelagoPipelineDefinition,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  basenameOfPath,
  cleanUnifiedText as clean,
  mapDelegationToUnified,
  mapEventDispatchToUnified,
  type TextScrubber
} from './unified-run-mappers-org-events'

export { mapDelegationToUnified, mapEventDispatchToUnified, type TextScrubber }

function mapAutomationOutcome(run: ReadonlyAutomationRun): UnifiedRunOutcome {
  if (!isFinalAutomationRunStatus(run.status)) {
    return 'running'
  }
  if (run.status === 'dispatch_failed') {
    return wasRunStopped(run) ? 'unspecified' : 'failed'
  }
  if (run.status === 'skipped_needs_interactive_auth') {
    return 'needs_owner'
  }
  if (
    run.status === 'skipped_precheck' ||
    run.status === 'skipped_missed' ||
    run.status === 'skipped_unavailable'
  ) {
    if (run.errorCode === 'needsOwnerPausedToday') {
      return 'needs_owner'
    }
    return 'nothing_to_do'
  }
  switch (run.outcome) {
    case 'achieved':
      return 'done'
    case 'nothing_to_do':
      return 'nothing_to_do'
    case 'needs_owner':
      return 'needs_owner'
    default:
      return 'unspecified'
  }
}

function automationDurationMs(run: ReadonlyAutomationRun, now: number): number | null {
  const startedAt = run.startedAt ?? run.dispatchedAt ?? run.createdAt
  if (!startedAt || startedAt <= 0) {
    return null
  }
  if (!isFinalAutomationRunStatus(run.status)) {
    return Math.max(0, now - startedAt)
  }
  const endedAt =
    run.outputSnapshot?.capturedAt ??
    run.usage?.collectedAt ??
    run.precheckResult?.completedAt ??
    null
  return endedAt !== null && endedAt >= startedAt ? endedAt - startedAt : null
}

function automationCost(run: ReadonlyAutomationRun): UnifiedRunCost {
  if (run.usage?.status === 'known' && typeof run.usage.estimatedCostUsd === 'number') {
    return {
      status: 'known',
      usd: run.usage.estimatedCostUsd,
      ...(typeof run.usage.inputTokens === 'number' ? { inputTokens: run.usage.inputTokens } : {}),
      ...(typeof run.usage.outputTokens === 'number' ? { outputTokens: run.usage.outputTokens } : {})
    }
  }
  return {
    status: 'unknown',
    ...(run.usage?.unavailableReason ? { reason: run.usage.unavailableReason } : {})
  }
}

export function mapAutomationRunToUnified(input: {
  run: ReadonlyAutomationRun
  automation: Automation | undefined
  botNameById: ReadonlyMap<string, string>
  now: number
  scrub: TextScrubber
}): UnifiedRunItem {
  const { run, automation, botNameById, now, scrub } = input
  const kind: UnifiedRunKind = run.trigger === 'event' ? 'event' : 'scheduled'
  const botId = automation?.bot?.botId ?? null
  const botName = botId ? (botNameById.get(botId) ?? botId) : null
  const occurredAt =
    getAutomationRunLastRunAt(run) || getAutomationRunListedAt(run) || run.createdAt
  const deliverables: UnifiedRunDeliverable[] = (run.deliverables ?? []).map((item) => ({
    name: clean(item.name, scrub) || basenameOfPath(item.path),
    path: scrub(item.path)
  }))
  return {
    id: `auto:${run.id}`,
    kind,
    title: clean(automation?.name ?? run.title, scrub) || 'Scheduled task',
    ...(automation?.name && run.title && run.title !== automation.name
      ? { sourceName: clean(run.title, scrub) ?? undefined }
      : {}),
    botId,
    botName: botName ? clean(botName, scrub) : null,
    occurredAt,
    durationMs: automationDurationMs(run, now),
    outcome: mapAutomationOutcome(run),
    summary: clean(run.outcomeSummary, scrub),
    needsText: clean(run.outcomeNeeds, scrub),
    errorText: clean(run.error, scrub),
    cost: automationCost(run),
    deliverables,
    openTarget: {
      kind: 'automation_run',
      automationId: run.automationId,
      runId: run.id,
      ...(run.chatSessionId ? { chatSessionId: run.chatSessionId } : {}),
      ...(run.workspaceId ? { workspaceId: run.workspaceId } : {})
    }
  }
}

function mapPipelineOutcome(run: PelagoPipelineRun): { outcome: UnifiedRunOutcome; isTrial: boolean } {
  const cursorObj = run.cursor as unknown as Record<string, unknown>
  const isTrial = run.dryRunSinks === true || typeof cursorObj?.trialOfRevision === 'number'
  if (run.status === 'submitted' || run.status === 'working') {
    return { outcome: 'running', isTrial }
  }
  if (run.status === 'input-required') {
    return { outcome: 'needs_owner', isTrial }
  }
  if (run.status === 'failed') {
    return { outcome: 'failed', isTrial }
  }
  if (run.status === 'canceled') {
    return { outcome: 'unspecified', isTrial }
  }
  return { outcome: isTrial ? 'trial' : 'done', isTrial }
}

export function mapPipelineRunToUnified(input: {
  run: PelagoPipelineRun
  definition: PelagoPipelineDefinition | undefined
  botNameById: ReadonlyMap<string, string>
  now: number
  scrub: TextScrubber
}): UnifiedRunItem {
  const { run, definition, botNameById, now, scrub } = input
  const botId = run.initiatedByBotId ?? definition?.ownerBotId ?? null
  const botName = botId ? (botNameById.get(botId) ?? botId) : null
  const started = run.startedAt ?? run.createdAt
  const durationMs =
    run.settledAt !== null
      ? Math.max(0, run.settledAt - started)
      : run.status === 'submitted' || run.status === 'working'
        ? Math.max(0, now - started)
        : null
  const { outcome, isTrial } = mapPipelineOutcome(run)
  // `pipeline_runs.total_cost_usd` defaults to 0 even for own-login runs with no ledger rows;
  // report known only when > 0 so unmeasured spend is shown as unknown instead of $0.
  const cost: UnifiedRunCost =
    typeof run.totalCostUsd === 'number' && Number.isFinite(run.totalCostUsd) && run.totalCostUsd > 0
      ? { status: 'known', usd: run.totalCostUsd }
      : { status: 'unknown', reason: 'unmeasured' }
  const deliverables: UnifiedRunDeliverable[] = run.artifactIds.map((artifactId) => ({
    name: artifactId,
    artifactId
  }))
  const needsText =
    run.status === 'input-required'
      ? clean(run.pausedReason ?? 'Waiting for owner input', scrub)
      : null
  return {
    id: `pipe:${run.runId}`,
    kind: 'workflow',
    title: clean(run.pipelineName, scrub) || 'Workflow',
    botId,
    botName: botName ? clean(botName, scrub) : null,
    occurredAt: run.createdAt,
    durationMs,
    outcome,
    ...(isTrial ? { isTrial: true } : {}),
    summary: null,
    needsText,
    errorText: clean(run.errorMessage, scrub),
    cost,
    deliverables,
    openTarget: {
      kind: 'pipeline_run',
      pipelineId: run.pipelineId,
      runId: run.runId
    }
  }
}
