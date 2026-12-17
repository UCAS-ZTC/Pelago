// Pure immutable AST updater for applying winning Model-Swap Eval overrides to a pipeline definition.
import type {
  PelagoPipelineDefinition,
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

/** Collects all unique child `subpipeline` IDs referenced anywhere in an AST. */
export function collectReferencedSubpipelineIds(node: PelagoPipelineNode): string[] {
  const out = new Set<string>()
  const walk = (cur: PelagoPipelineNode): void => {
    if (cur.kind === 'subpipeline') {
      out.add(cur.pipelineId)
    } else if (cur.kind === 'sequence') {
      cur.steps.forEach(walk)
    } else if (cur.kind === 'parallel') {
      cur.branches.forEach(walk)
    } else if (cur.kind === 'loop') {
      cur.body.forEach(walk)
    } else if (cur.kind === 'branch') {
      cur.thenSteps.forEach(walk)
      cur.elseSteps?.forEach(walk)
    }
  }
  walk(node)
  return [...out]
}

export type PipelineOverrideApplyPlanEntry = {
  pipeline: PelagoPipelineDefinition
  rootNode: PelagoPipelineSequenceNode
  updatedStepIds: string[]
  isRoot: boolean
}

function scopeOverridesForPipeline(
  overrides: readonly PelagoPipelineModelOverride[],
  pipelineId: string,
  isRoot: boolean
): PelagoPipelineModelOverride[] {
  const out: PelagoPipelineModelOverride[] = []
  const slashPrefix = `${pipelineId}/`
  const colonPrefix = `${pipelineId}:`
  for (const override of overrides) {
    if (override.targetKind !== 'step') {
      out.push(override)
      continue
    }
    const targetId = override.targetId ?? ''
    if (targetId.startsWith(slashPrefix)) {
      out.push({ ...override, targetId: targetId.slice(slashPrefix.length) })
    } else if (targetId.startsWith(colonPrefix)) {
      out.push({ ...override, targetId: targetId.slice(colonPrefix.length) })
    } else if (isRoot && !targetId.includes('/') && !targetId.includes(':')) {
      out.push(override)
    }
  }
  return out
}

function scopeStepIdsForPipeline(
  stepIds: readonly string[] | undefined,
  pipeline: PelagoPipelineDefinition,
  isRoot: boolean
): string[] | undefined {
  if (stepIds === undefined) {
    return undefined
  }
  const idSlash = `${pipeline.pipelineId}/`
  const idColon = `${pipeline.pipelineId}:`
  const nameSlash = `${pipeline.name}/`
  const matched: string[] = []
  for (const raw of stepIds) {
    if (raw.startsWith(idSlash)) {
      matched.push(raw.slice(idSlash.length))
    } else if (raw.startsWith(idColon)) {
      matched.push(raw.slice(idColon.length))
    } else if (raw.startsWith(nameSlash)) {
      matched.push(raw.slice(nameSlash.length))
    } else if (isRoot && !raw.includes('/') && !raw.includes(':')) {
      matched.push(raw)
    }
  }
  return matched
}

/** Plans immutable model-override updates across a root pipeline AND any recursively referenced child subpipelines. */
export function applyModelOverridesAcrossPipelines(
  rootPipelineId: string,
  allPipelines: readonly PelagoPipelineDefinition[],
  overrides: readonly PelagoPipelineModelOverride[],
  options?: {
    stepIds?: readonly string[]
    resolveBotId?: (target: string, ownerBotId: string | null) => string | null
  }
): {
  rootPlan: PipelineOverrideApplyPlanEntry | null
  childPlans: PipelineOverrideApplyPlanEntry[]
  totalUpdatedSteps: number
  updatedLabels: string[]
} {
  const byId = new Map(allPipelines.map((p) => [p.pipelineId, p]))
  const rootDef = byId.get(rootPipelineId)
  if (!rootDef) {
    return { rootPlan: null, childPlans: [], totalUpdatedSteps: 0, updatedLabels: [] }
  }
  const resolveForDef = (def: PelagoPipelineDefinition, isRoot: boolean) => {
    const scopedStepIds = scopeStepIdsForPipeline(options?.stepIds, def, isRoot)
    return options?.resolveBotId
      ? {
          stepIds: scopedStepIds,
          resolveBotId: (target: string) => options.resolveBotId!(target, def.ownerBotId)
        }
      : { stepIds: scopedStepIds }
  }
  const visited = new Set<string>([rootDef.pipelineId])
  const rootOverrides = scopeOverridesForPipeline(overrides, rootDef.pipelineId, true)
  const rootApplied = applyModelOverridesToPipelineAst(
    rootDef.rootNode,
    rootOverrides,
    resolveForDef(rootDef, true)
  )
  const rootPlan: PipelineOverrideApplyPlanEntry = {
    pipeline: rootDef,
    rootNode: rootApplied.rootNode,
    updatedStepIds: rootApplied.updatedStepIds,
    isRoot: true
  }
  const childPlans: PipelineOverrideApplyPlanEntry[] = []
  const queue = collectReferencedSubpipelineIds(rootDef.rootNode)
  while (queue.length > 0) {
    const nextId = queue.shift()!
    if (visited.has(nextId)) {
      continue
    }
    visited.add(nextId)
    const childDef = byId.get(nextId)
    if (!childDef) {
      continue
    }
    // Never propagate unscoped step-level overrides into shared child subpipelines.
    const childOverrides = scopeOverridesForPipeline(overrides, childDef.pipelineId, false)
    if (childOverrides.length > 0) {
      const applied = applyModelOverridesToPipelineAst(
        childDef.rootNode,
        childOverrides,
        resolveForDef(childDef, false)
      )
      if (applied.updatedStepIds.length > 0) {
        childPlans.push({
          pipeline: childDef,
          rootNode: applied.rootNode,
          updatedStepIds: applied.updatedStepIds,
          isRoot: false
        })
      }
    }
    for (const nestedId of collectReferencedSubpipelineIds(childDef.rootNode)) {
      if (!visited.has(nestedId)) {
        queue.push(nestedId)
      }
    }
  }
  const updatedLabels = [
    ...rootPlan.updatedStepIds,
    ...childPlans.flatMap((c) => c.updatedStepIds.map((id) => `${c.pipeline.name}/${id}`))
  ]
  return {
    rootPlan,
    childPlans,
    totalUpdatedSteps: updatedLabels.length,
    updatedLabels
  }
}
