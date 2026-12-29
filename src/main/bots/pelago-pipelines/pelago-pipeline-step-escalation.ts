// Which tier a workflow step asks for. A step is done by the employee's main agent, the program and model chosen
// for them; only a tier or model the owner set on the step (or for a replay) says otherwise. Nothing read from
// the text, no kind of work, no failure and no rejected result moves a step to another program or model.
import { inferLocalTaskHint } from '../../../shared/ztc-bots/pelago-model-policy-hints'
import { clampTier } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type {
  PelagoRoutableTier,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoPipelineAgentStepNode } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type { PelagoPipelineWorkspaceContext } from './pelago-pipeline-workspace-binding'

export type PipelineStepTier = {
  /** For the usage record only. */
  taskKind: PelagoTaskKind
  /** Set by the owner; held to the policy's ceiling. */
  explicitTier?: PelagoRoutableTier
}

export function resolvePipelineStepTier(args: {
  node: PelagoPipelineAgentStepNode
  workspace?: PelagoPipelineWorkspaceContext | null
  policyCeiling: PelagoRoutableTier
  requestedTier?: PelagoRoutableTier
}): PipelineStepTier {
  const hinted = args.node.specialty ?? inferLocalTaskHint({ text: args.node.promptTemplate })?.specialty
  const isCoding =
    hinted === 'coding' || hinted === 'debugging' || Boolean(args.workspace?.isGitWorktree)
  return {
    taskKind: isCoding ? 'delegation_code' : 'delegation_general',
    ...(args.requestedTier
      ? { explicitTier: clampTier(args.requestedTier, args.policyCeiling) }
      : {})
  }
}
