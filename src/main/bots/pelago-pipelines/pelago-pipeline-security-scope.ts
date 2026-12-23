// Cycle-safe transitive capability and reverse-ancestor analyzer for Pelago SOP Pipelines.
import { collectPipelineSubpipelineIds } from '../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import {
  PELAGO_MAX_PIPELINE_DEPTH,
  type PelagoPipelineDefinition
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
export {
  analyzePipelineSecurityScope,
  pipelineScopeRequiresTrustedLocalTools,
  type PipelineTransitiveSecurityScope
} from '../../../shared/ztc-bots/pelago-pipeline-security-scope'

/** Returns true if `targetPipelineId` is directly or transitively invoked by any pipeline in `rootIds`. */
export function isReferencedByRootPipelines(
  allDefinitions: readonly PelagoPipelineDefinition[],
  rootIds: readonly string[],
  targetPipelineId: string
): boolean {
  const byId = new Map(allDefinitions.map((d) => [d.pipelineId, d]))
  for (const rootId of rootIds) {
    if (rootId === targetPipelineId) {
      return true
    }
    const rootDef = byId.get(rootId)
    if (!rootDef) {
      continue
    }
    const visited = new Set<string>([rootDef.pipelineId])
    const queue: { def: PelagoPipelineDefinition; depth: number }[] = [{ def: rootDef, depth: 0 }]
    while (queue.length > 0) {
      const item = queue.shift()!
      if (item.depth > PELAGO_MAX_PIPELINE_DEPTH) {
        continue
      }
      for (const cid of collectPipelineSubpipelineIds(item.def.rootNode)) {
        if (cid === targetPipelineId) {
          return true
        }
        if (visited.has(cid)) {
          continue
        }
        visited.add(cid)
        const child = byId.get(cid)
        if (child) {
          queue.push({ def: child, depth: item.depth + 1 })
        }
      }
    }
  }
  return false
}

/** Returns true if `targetPipelineId` is invoked directly or transitively by any scheduled pipeline. */
export function isReferencedByScheduledPipeline(
  allDefinitions: readonly PelagoPipelineDefinition[],
  targetPipelineId: string
): boolean {
  const scheduledIds = allDefinitions.filter((d) => Boolean(d.schedule)).map((d) => d.pipelineId)
  return isReferencedByRootPipelines(allDefinitions, scheduledIds, targetPipelineId)
}

/** Returns true if `targetPipelineId` is directly or transitively invoked by any event rule enabling `allowTrustedTools`. */
export function isReferencedByTrustedToolEventRule(
  eventRules: readonly { routes: readonly { action: { kind: string; pipelineId?: string; allowTrustedTools?: boolean } }[] }[],
  allDefinitions: readonly PelagoPipelineDefinition[],
  targetPipelineId: string
): boolean {
  const rootIds: string[] = []
  for (const rule of eventRules) {
    for (const route of rule.routes) {
      if (
        route.action.kind === 'run_pipeline' &&
        route.action.allowTrustedTools === true &&
        typeof route.action.pipelineId === 'string' &&
        route.action.pipelineId.trim()
      ) {
        rootIds.push(route.action.pipelineId.trim())
      }
    }
  }
  if (rootIds.length === 0) {
    return false
  }
  return isReferencedByRootPipelines(allDefinitions, rootIds, targetPipelineId)
}
