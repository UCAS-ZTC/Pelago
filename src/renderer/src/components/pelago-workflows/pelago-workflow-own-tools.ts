// Tools the owner added themselves, as a workflow's plan names them.
import { Plug, Sparkles, Terminal, type LucideIcon } from 'lucide-react'
import type { PelagoPipelineNode } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  PelagoWorkflowOwnTool,
  PelagoWorkflowPlan,
  PelagoWorkflowPlanStep
} from '../../../../shared/ztc-bots/pelago-workflow-plan'

export const OWN_TOOL_ICONS: Record<PelagoWorkflowOwnTool['kind'], LucideIcon> = {
  mcp: Plug,
  skill: Sparkles,
  program: Terminal
}

/** Also of a plan written before plans named own tools. */
export function ownToolsOfStep(
  step: Omit<PelagoWorkflowPlanStep, 'ownTools'> & { ownTools?: PelagoWorkflowOwnTool[] }
): PelagoWorkflowOwnTool[] {
  return step.ownTools ?? []
}

export function usesOwnTools(plan: PelagoWorkflowPlan): boolean {
  return plan.steps.some(
    (step) => ownToolsOfStep(step).length > 0 || (step.review?.ownTools?.length ?? 0) > 0
  )
}

/** A tool of the owner's own without which a saved step is not done; the host keeps these with the step. */
export type MustUseTool = Pick<PelagoWorkflowOwnTool, 'kind' | 'name'> & { operations: string[] }

function isMustUseTool(value: unknown): value is MustUseTool {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    'name' in value &&
    typeof value.name === 'string' &&
    'operations' in value &&
    Array.isArray(value.operations)
  )
}

export function mustUseToolsOf(node: PelagoPipelineNode): MustUseTool[] {
  const kept: unknown = 'mustUseTools' in node ? node.mustUseTools : null
  return Array.isArray(kept) ? kept.filter(isMustUseTool) : []
}
