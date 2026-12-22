// Cycle-safe transitive capability and reverse-ancestor analyzer for Pelago SOP Pipelines.
import {
  collectPipelineBotTargets,
  collectPipelineSubpipelineIds,
  pipelineContainsImSink,
  pipelineContainsRemoteAgent,
  pipelineContainsSharedSink,
  pipelineContainsShellGate,
  pipelineContainsWriteFileSink
} from '../../../shared/ztc-bots/pelago-pipeline-ast-checks'
import {
  PELAGO_MAX_PIPELINE_DEPTH,
  type PelagoPipelineDefinition,
  type PelagoPipelineNode
} from '../../../shared/ztc-bots/pelago-pipeline-contract'

export type PipelineTransitiveSecurityScope = {
  hasShell: boolean
  hasWriteFile: boolean
  hasIm: boolean
  hasSharedSink: boolean
  hasAnySink: boolean
  hasToolCapableAgentStep: boolean
  hasFileExtraction: boolean
  hasSubpipeline: boolean
  hasRemote: boolean
  unresolvedChildIds: string[]
  botTargets: string[]
}

function inspectA2aExposureFlags(node: PelagoPipelineNode): {
  hasAnySink: boolean
  hasToolCapableAgentStep: boolean
  hasFileExtraction: boolean
} {
  let hasAnySink = false
  let hasToolCapableAgentStep = false
  let hasFileExtraction = false
  const walk = (n: PelagoPipelineNode): void => {
    if (n.kind === 'agent_step') {
      if ((n.sinks?.length ?? 0) > 0) {
        hasAnySink = true
      }
      const mode = n.executionMode ?? 'auto'
      const isDirectExtract = n.outputMode === 'verified_artifact' && Boolean(n.extractConfig)
      if (mode !== 'direct_http' && !isDirectExtract) {
        hasToolCapableAgentStep = true
      }
      if (n.extractConfig?.filePathTemplate?.trim()) {
        hasFileExtraction = true
      }
      return
    }
    if (n.kind === 'remote_agent_step') {
      if ((n.sinks?.length ?? 0) > 0) {
        hasAnySink = true
      }
      return
    }
    if (n.kind === 'sequence') {
      n.steps.forEach(walk)
    } else if (n.kind === 'parallel') {
      n.branches.forEach(walk)
    } else if (n.kind === 'loop') {
      n.body.forEach(walk)
    } else if (n.kind === 'branch') {
      n.thenSteps.forEach(walk)
      n.elseSteps?.forEach(walk)
    }
  }
  walk(node)
  return { hasAnySink, hasToolCapableAgentStep, hasFileExtraction }
}

/** Walks `rootNode` and all transitively invoked subpipelines (cycle-safe, fail-closed on missing children). */
export function analyzePipelineSecurityScope(
  allDefinitions: readonly PelagoPipelineDefinition[],
  rootNode: PelagoPipelineNode,
  selfPipelineId?: string
): PipelineTransitiveSecurityScope {
  const byId = new Map(allDefinitions.map((d) => [d.pipelineId, d]))
  let hasShell = false
  let hasWriteFile = false
  let hasIm = false
  let hasSharedSink = false
  let hasAnySink = false
  let hasToolCapableAgentStep = false
  let hasFileExtraction = false
  let hasSubpipeline = false
  let hasRemote = false
  const unresolvedChildIds = new Set<string>()
  const botTargets = new Set<string>()
  const visited = new Set<string>()
  if (selfPipelineId) {
    visited.add(selfPipelineId)
  }

  const visitRoot = (node: PelagoPipelineNode, depth: number): void => {
    if (pipelineContainsShellGate(node)) {
      hasShell = true
    }
    if (pipelineContainsWriteFileSink(node)) {
      hasWriteFile = true
    }
    if (pipelineContainsImSink(node)) {
      hasIm = true
    }
    if (pipelineContainsSharedSink(node)) {
      hasSharedSink = true
    }
    if (pipelineContainsRemoteAgent(node)) {
      hasRemote = true
    }
    const extra = inspectA2aExposureFlags(node)
    if (extra.hasAnySink) {
      hasAnySink = true
    }
    if (extra.hasToolCapableAgentStep) {
      hasToolCapableAgentStep = true
    }
    if (extra.hasFileExtraction) {
      hasFileExtraction = true
    }
    for (const target of collectPipelineBotTargets(node)) {
      botTargets.add(target)
    }
    const childIds = collectPipelineSubpipelineIds(node)
    if (childIds.length > 0) {
      hasSubpipeline = true
    }
    if (depth >= PELAGO_MAX_PIPELINE_DEPTH) {
      for (const cid of childIds) {
        if (!byId.has(cid)) {
          unresolvedChildIds.add(cid)
        }
      }
      return
    }
    for (const cid of childIds) {
      if (visited.has(cid)) {
        continue
      }
      visited.add(cid)
      const childDef = byId.get(cid)
      if (!childDef) {
        unresolvedChildIds.add(cid)
        continue
      }
      visitRoot(childDef.rootNode, depth + 1)
    }
  }

  visitRoot(rootNode, 0)
  return {
    hasShell,
    hasWriteFile,
    hasIm,
    hasSharedSink,
    hasAnySink,
    hasToolCapableAgentStep,
    hasFileExtraction,
    hasSubpipeline,
    hasRemote,
    unresolvedChildIds: [...unresolvedChildIds],
    botTargets: [...botTargets]
  }
}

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
