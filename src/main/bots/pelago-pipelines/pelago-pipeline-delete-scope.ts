// Determines whether a workflow definition is used by anyone other than its owning bot
// (referenced as a subpipeline, referenced by any event rule, exposed via A2A, scheduled,
// targeting other employees, or having active / other-initiated runs). Fails closed on lookup error.
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoTaskState } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import {
  analyzePipelineSecurityScope,
  isReferencedByRootPipelines,
  isReferencedByScheduledPipeline,
  isReferencedByTrustedToolEventRule,
  type PipelineTransitiveSecurityScope
} from './pelago-pipeline-security-scope'

export async function inspectPipelineMutationScope(
  runtime: Pick<OrcaRuntimeService, 'pelagoA2a' | 'ztcEvents'>,
  allDefs: readonly PelagoPipelineDefinition[],
  existing: PelagoPipelineDefinition
) {
  const scope = analyzePipelineSecurityScope(allDefs, existing.rootNode, existing.pipelineId)
  const exposedByA2a = await runtime.pelagoA2a.isPipelineExposed(allDefs, existing.pipelineId)
  const eventRules = await runtime.ztcEvents.engine.listRules().catch(() => null)
  const referencedByTrustedRule =
    eventRules === null
      ? true
      : isReferencedByTrustedToolEventRule(eventRules, allDefs, existing.pipelineId)
  const hasSchedule = Boolean(
    existing.schedule ||
    isReferencedByScheduledPipeline(allDefs, existing.pipelineId) ||
    exposedByA2a ||
    referencedByTrustedRule
  )
  return { scope, exposedByA2a, eventRules, hasSchedule }
}

/** `input-required` also covers a run that is paused or waits for an approval. */
const ACTIVE_RUN_STATUSES: ReadonlySet<PelagoTaskState> = new Set(['submitted', 'working', 'input-required'])

export async function isPipelineUsedByOthers(args: {
  runtime: Pick<OrcaRuntimeService, 'bots' | 'pelagoPipelines'>
  allDefs: readonly PelagoPipelineDefinition[]
  existing: PelagoPipelineDefinition
  scope: PipelineTransitiveSecurityScope
  eventRules:
    | readonly { routes: readonly { action: { kind: string; pipelineId?: string } }[] }[]
    | null
  exposedByA2a: boolean
}): Promise<boolean> {
  const { runtime, allDefs, existing, scope, eventRules, exposedByA2a } = args
  const ownerBotId = existing.ownerBotId
  if (!ownerBotId || exposedByA2a || Boolean(existing.schedule)) {
    return true
  }
  const otherDefIds = allDefs
    .filter((def) => def.pipelineId !== existing.pipelineId)
    .map((def) => def.pipelineId)
  if (isReferencedByRootPipelines(allDefs, otherDefIds, existing.pipelineId)) {
    return true
  }
  if (eventRules === null) {
    return true
  }
  const eventPipelineIds: string[] = []
  for (const rule of eventRules) {
    for (const route of rule.routes) {
      if (
        route.action.kind === 'run_pipeline' &&
        typeof route.action.pipelineId === 'string' &&
        route.action.pipelineId.trim()
      ) {
        eventPipelineIds.push(route.action.pipelineId.trim())
      }
    }
  }
  if (
    eventPipelineIds.length > 0 &&
    isReferencedByRootPipelines(allDefs, eventPipelineIds, existing.pipelineId)
  ) {
    return true
  }
  const bots = runtime.bots.list()
  const byName = new Map(bots.map((b) => [b.name.trim().toLowerCase(), b.id]))
  for (const target of scope.botTargets) {
    const trimmed = target.trim()
    const resolvedId = trimmed === ownerBotId ? ownerBotId : byName.get(trimmed.toLowerCase())
    if (resolvedId !== ownerBotId) {
      return true
    }
  }
  try {
    const runs = await runtime.pelagoPipelines.listRuns({
      pipelineId: existing.pipelineId,
      limit: 200
    })
    for (const run of runs) {
      if (ACTIVE_RUN_STATUSES.has(run.status)) {
        return true
      }
      if (run.initiatedByBotId !== ownerBotId) {
        return true
      }
    }
  } catch {
    return true
  }
  return false
}
