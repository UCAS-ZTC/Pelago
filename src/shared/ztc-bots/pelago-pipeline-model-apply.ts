// Pure immutable AST updater for applying winning Model-Swap Eval overrides to a pipeline definition.
import type {
  PelagoPipelineModelOverride,
  PelagoPipelineNode,
  PelagoPipelineSequenceNode
} from './pelago-pipeline-contract'

function resolveOverrideForAgentStep(
  overrides: readonly PelagoPipelineModelOverride[],
  nodeId: string,
  botTarget: string,
  resolveBotId?: (target: string) => string | null
): PelagoPipelineModelOverride | null {
  const resolvedBotId = resolveBotId ? resolveBotId(botTarget) : null
  return (
    overrides.find((o) => o.targetKind === 'step' && o.targetId === nodeId) ??
    overrides.find(
      (o) =>
        o.targetKind === 'bot' &&
        (o.targetId === botTarget || (resolvedBotId !== null && o.targetId === resolvedBotId))
    ) ??
    overrides.find((o) => o.targetKind === 'all') ??
    null
  )
}

function transformNode(
  node: PelagoPipelineNode,
  overrides: readonly PelagoPipelineModelOverride[],
  stepFilter: ReadonlySet<string> | null,
  resolveBotId: ((target: string) => string | null) | undefined,
  updatedStepIds: string[]
): PelagoPipelineNode {
  if (node.kind === 'agent_step') {
    if (stepFilter && !stepFilter.has(node.id)) {
      return node
    }
    const matched = resolveOverrideForAgentStep(overrides, node.id, node.botTarget, resolveBotId)
    if (!matched) {
      return node
    }
    const next = { ...node }
    if (matched.modelSpec) {
      next.modelSpec = matched.modelSpec
      if (matched.tier) {
        next.tier = matched.tier
      } else {
        delete next.tier
      }
    } else if (matched.tier) {
      next.tier = matched.tier
      delete next.modelSpec
    }
    updatedStepIds.push(node.id)
    return next
  }
  if (node.kind === 'sequence') {
    return {
      ...node,
      steps: node.steps.map((child) =>
        transformNode(child, overrides, stepFilter, resolveBotId, updatedStepIds)
      )
    }
  }
  if (node.kind === 'parallel') {
    return {
      ...node,
      branches: node.branches.map((branch) =>
        transformNode(branch, overrides, stepFilter, resolveBotId, updatedStepIds)
      )
    }
  }
  if (node.kind === 'loop') {
    return {
      ...node,
      body: node.body.map((child) =>
        transformNode(child, overrides, stepFilter, resolveBotId, updatedStepIds)
      )
    }
  }
  if (node.kind === 'branch') {
    return {
      ...node,
      thenSteps: node.thenSteps.map((child) =>
        transformNode(child, overrides, stepFilter, resolveBotId, updatedStepIds)
      ),
      ...(node.elseSteps
        ? {
            elseSteps: node.elseSteps.map((child) =>
              transformNode(child, overrides, stepFilter, resolveBotId, updatedStepIds)
            )
          }
        : {})
    }
  }
  return node
}

/** Applies eval model overrides immutably to matching `agent_step` nodes in a pipeline AST. */
export function applyModelOverridesToPipelineAst(
  rootNode: PelagoPipelineSequenceNode,
  overrides: readonly PelagoPipelineModelOverride[],
  options?: { stepIds?: readonly string[]; resolveBotId?: (target: string) => string | null }
): { rootNode: PelagoPipelineSequenceNode; updatedStepIds: string[] } {
  const stepFilter = options?.stepIds !== undefined ? new Set(options.stepIds) : null
  const updatedStepIds: string[] = []
  const nextRoot = transformNode(
    rootNode,
    overrides,
    stepFilter,
    options?.resolveBotId,
    updatedStepIds
  )
  if (nextRoot.kind !== 'sequence') {
    throw new Error('Root pipeline node must remain a sequence node.')
  }
  return { rootNode: nextRoot, updatedStepIds }
}
