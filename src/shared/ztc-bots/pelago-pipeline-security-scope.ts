// Shared pure cycle-safe transitive capability analyzer for Pelago SOP Pipelines (main + renderer).
import {
  collectPipelineBotTargets,
  collectPipelineSubpipelineIds,
  pipelineContainsImSink,
  pipelineContainsRemoteAgent,
  pipelineContainsSharedSink,
  pipelineContainsShellGate,
  pipelineContainsWriteFileSink
} from './pelago-pipeline-ast-checks'
import {
  PELAGO_MAX_PIPELINE_DEPTH,
  type PelagoPipelineDefinition,
  type PelagoPipelineNode
} from './pelago-pipeline-contract'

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

/** True if running this pipeline from an event rule requires explicit `allowTrustedTools` opt-in (fail-closed on unresolved children). */
export function pipelineScopeRequiresTrustedLocalTools(
  scope: Pick<
    PipelineTransitiveSecurityScope,
    'hasToolCapableAgentStep' | 'hasShell' | 'hasFileExtraction' | 'hasRemote' | 'unresolvedChildIds'
  >
): boolean {
  return (
    scope.hasToolCapableAgentStep ||
    scope.hasShell ||
    scope.hasFileExtraction ||
    scope.hasRemote ||
    scope.unresolvedChildIds.length > 0
  )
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
