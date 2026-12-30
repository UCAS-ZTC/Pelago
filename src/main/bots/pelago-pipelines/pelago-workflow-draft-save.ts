// Hands a workflow in as a plan that waits for its owner. Whatever an employee saves ends here, a change to an
// active workflow too: the saved version goes on until the owner has answered.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { workflowPlanOfDefinition } from '../../../shared/ztc-bots/pelago-workflow-plan-of-definition'
import type {
  PelagoWorkflowDraft,
  PelagoWorkflowPlan
} from '../../../shared/ztc-bots/pelago-workflow-plan'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { resolveHostDigestLocale } from '../pelago-org/pelago-operating-digest-labels'
import type { WorkflowToolGrant } from './pelago-pipeline-draft-store'
import { appendWorkflowDraftRow } from './pelago-workflow-chat-rows'

export async function handInWorkflowPlan(
  runtime: OrcaRuntimeService,
  input: {
    definition: PelagoPipelineDefinition
    plan: PelagoWorkflowPlan
    toolGrants?: readonly WorkflowToolGrant[]
    /** The saved version this was made from; null for a new workflow. */
    replacesVersion: number | null
    bot: Pick<Bot, 'id'>
    sessionId: string | null
  }
): Promise<PelagoWorkflowDraft> {
  const { definition, plan, bot, sessionId } = input
  const draft = await runtime.pelagoPipelines.store().saveDraft({
    pipelineId: definition.pipelineId,
    name: definition.name,
    plan,
    definition,
    replacesVersion: input.replacesVersion,
    createdByBotId: bot.id,
    sessionId,
    toolGrants: input.toolGrants ?? []
  })
  runtime.notifyBotsChanged({ kinds: ['pipelines'] })
  if (sessionId) {
    await appendWorkflowDraftRow(sessionId, draft, resolveHostDigestLocale(runtime))
  }
  return draft
}

/** A change handed in as a whole definition. One that leaves the steps alone keeps the words and the tools
 *  the owner agreed to for them; anything else is read from the definition, and its tools ask one by one. */
export async function handInWorkflowDefinition(
  runtime: OrcaRuntimeService,
  input: {
    definition: PelagoPipelineDefinition
    existing: PelagoPipelineDefinition | null
    bot: Pick<Bot, 'id'>
    sessionId: string | null
  }
): Promise<PelagoWorkflowDraft> {
  const { definition, existing } = input
  const names = new Map(runtime.bots.list().map((bot) => [bot.id, bot.name]))
  const read = workflowPlanOfDefinition(
    definition,
    (target) => names.get(target) ?? target,
    resolveHostDigestLocale(runtime)
  )
  const confirmed = existing
    ? await runtime.pelagoPipelines.store().getConfirmation(definition.pipelineId)
    : null
  const sameSteps =
    confirmed !== null &&
    confirmed.version === existing?.version &&
    JSON.stringify(existing.rootNode) === JSON.stringify(definition.rootNode)
  return handInWorkflowPlan(runtime, {
    definition,
    plan: sameSteps
      ? { ...confirmed.approval.plan, schedule: read.schedule, maxTotalCostUsd: read.maxTotalCostUsd }
      : read,
    toolGrants: sameSteps ? confirmed.approval.toolGrants : [],
    replacesVersion: existing?.version ?? null,
    bot: input.bot,
    sessionId: input.sessionId
  })
}
