// Pure AST preflight compatibility analyzer for Model-Swap Sandbox Replay Eval.
import type {
  PelagoPipelineDefinition,
  PelagoPipelineNode
} from '../../../../shared/ztc-bots/pelago-pipeline-contract'

export type EvalPreflightSummary = {
  readonly delegationStepCount: number
  readonly humanApprovalCount: number
  readonly remoteAgentStepCount: number
  readonly shellGateCount: number
  readonly hasLimitations: boolean
}

const MAX_WALK_DEPTH = 16

export function analyzeEvalBlueprintCompatibility(
  pipeline: PelagoPipelineDefinition | null | undefined
): EvalPreflightSummary {
  let delegationStepCount = 0
  let humanApprovalCount = 0
  let remoteAgentStepCount = 0
  let shellGateCount = 0

  const walk = (node: PelagoPipelineNode, depth: number): void => {
    if (depth > MAX_WALK_DEPTH) {
      return
    }
    if (node.kind === 'agent_step') {
      // `auto` works with the employee's tools too; a replay has none.
      if (node.executionMode !== 'direct_http') {
        delegationStepCount += 1
      }
      return
    }
    if (node.kind === 'remote_agent_step') {
      remoteAgentStepCount += 1
      return
    }
    if (node.kind === 'gate_step') {
      if (node.gate.kind === 'human_approval') {
        humanApprovalCount += 1
      } else if (node.gate.kind === 'shell') {
        shellGateCount += 1
      }
      return
    }
    if (node.kind === 'sequence') {
      node.steps.forEach((s) => walk(s, depth + 1))
    } else if (node.kind === 'parallel') {
      node.branches.forEach((b) => walk(b, depth + 1))
    } else if (node.kind === 'loop') {
      node.body.forEach((b) => walk(b, depth + 1))
    } else if (node.kind === 'branch') {
      node.thenSteps.forEach((s) => walk(s, depth + 1))
      node.elseSteps?.forEach((s) => walk(s, depth + 1))
    }
  }

  if (pipeline) {
    walk(pipeline.rootNode, 0)
  }

  return {
    delegationStepCount,
    humanApprovalCount,
    remoteAgentStepCount,
    shellGateCount,
    hasLimitations:
      delegationStepCount > 0 || humanApprovalCount > 0 || remoteAgentStepCount > 0
  }
}
