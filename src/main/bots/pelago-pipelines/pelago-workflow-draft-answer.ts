// The owner's answer to a waiting plan: switch it on, try it once, or drop it. The owner answers anywhere; an
// employee passes on only what the owner wrote in the chat of the plan, after they had seen it.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import type {
  PelagoWorkflowConfirmSource,
  PelagoWorkflowDraft
} from '../../../shared/ztc-bots/pelago-workflow-plan'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { sameSession } from '../bot-turn-for'
import { PELAGO_MAX_SCHEDULED_PIPELINES } from './pelago-pipeline-scheduler'
import { analyzePipelineSecurityScope } from './pelago-pipeline-security-scope'
import {
  rememberDraftConfirmUndo,
  WORKFLOW_CONFIRM_UNDO_UI_WINDOW_MS
} from './pelago-workflow-draft-undo'
import { isPlainAnswer, readOwnerAnswer } from './pelago-workflow-owner-answer'

export type WorkflowDraftAnswer = 'confirm' | 'trial' | 'discard'
export type WorkflowDraftAnswerer =
  | { kind: 'owner' }
  | { kind: 'employee'; bot: Pick<Bot, 'id' | 'name'>; sessionId: string }

export type WorkflowDraftAnswerInput = {
  pipelineId: string
  /** The one the answer is for. */
  revision: number
  by: WorkflowDraftAnswerer
  /** Where the confirmation came from, recorded in the governance audit log. */
  source?: PelagoWorkflowConfirmSource
}

export type ConfirmWorkflowDraftReceipt = {
  pipeline: PelagoPipelineDefinition
  confirmedAt: number
  undoDeadlineAt?: number
}

function confirmSourceSummaryLabel(
  by: WorkflowDraftAnswerer,
  source: PelagoWorkflowConfirmSource
): string {
  if (by.kind !== 'owner') {
    return source === 'cli'
      ? 'confirmed by the owner in the chat via CLI'
      : 'confirmed by the owner in the chat'
  }
  switch (source) {
    case 'chat_card':
      return 'confirmed by the owner via chat card'
    case 'automations_page':
      return 'confirmed by the owner via automations page'
    case 'home_dialog':
      return 'confirmed by the owner via home dialog'
    case 'cli':
      return 'confirmed by the owner via CLI'
    default:
      return 'confirmed by the owner'
  }
}

/** Said in front, so that a window can put it into its own words. */
export type WorkflowDraftRefusal =
  | 'plan_gone'
  | 'plan_changed'
  | 'workflow_changed'
  | 'owner_only'
  | 'not_answered'
  | 'trial_running'
  | 'employee_missing'
  | 'too_many_schedules'

function refuse(code: WorkflowDraftRefusal, words: string): never {
  throw new Error(`[${code}] ${words}`)
}

const gone = (): never =>
  refuse('plan_gone', 'No plan waits here: it was confirmed or dropped meanwhile.')
const changed = (draft: PelagoWorkflowDraft): never =>
  refuse(
    'plan_changed',
    `The plan "${draft.name}" changed meanwhile. It is at revision ${draft.revision} now; the answer was for an earlier one. Show the owner the new one and ask again.`
  )

async function waitingDraft(
  runtime: OrcaRuntimeService,
  { pipelineId, revision, by }: WorkflowDraftAnswerInput
): Promise<PelagoWorkflowDraft> {
  const draft = (await runtime.pelagoPipelines.getDraft(pipelineId)) ?? gone()
  if (
    by.kind === 'employee' &&
    (draft.createdByBotId !== by.bot.id ||
      draft.sessionId === null ||
      !sameSession(draft.sessionId, by.sessionId))
  ) {
    refuse(
      'owner_only',
      'This plan was not made by you in this chat. The owner answers it on its card or on the workflow page.'
    )
  }
  return draft.revision === revision ? draft : changed(draft)
}

/** Commands, files, messages to others and other computers: the owner says yes to these themselves. */
function reachesFar(
  allDefs: readonly PelagoPipelineDefinition[],
  definition: PelagoPipelineDefinition
): boolean {
  const scope = analyzePipelineSecurityScope(allDefs, definition.rootNode, definition.pipelineId)
  return (
    scope.hasShell ||
    scope.hasWriteFile ||
    scope.hasIm ||
    scope.hasRemote ||
    scope.unresolvedChildIds.length > 0
  )
}

async function assertOwnerSaidSo(
  runtime: OrcaRuntimeService,
  draft: PelagoWorkflowDraft,
  by: WorkflowDraftAnswerer,
  answer: 'confirm' | 'trial'
): Promise<void> {
  if (by.kind === 'owner') {
    return
  }
  const allDefs = await runtime.pelagoPipelines.listDefinitions(false)
  if (reachesFar(allDefs, draft.definition)) {
    refuse(
      'owner_only',
      'This workflow runs commands, writes files or sends messages. Only the owner can confirm it, on its card or on the workflow page.'
    )
  }
  const said = await readOwnerAnswer(runtime, by.sessionId, draft)
  if (!said) {
    refuse(
      'not_answered',
      'The owner has not answered this plan yet. Tell them in plain words what will happen and end your turn; only a message they send after seeing the plan counts, not this turn and not a schedule, an event or a task.'
    )
  }
  const grants = await runtime.pelagoPipelines.store().getDraftGrants(draft.pipelineId)
  if (grants.some((grant) => !grant.readOnly) && !isPlainAnswer(said, answer)) {
    refuse(
      'not_answered',
      "This plan lets steps change things with the owner's own tools, and their message is not a plain yes. Ask them to say yes, or to press the button on the plan's card."
    )
  }
}

function assertEmployeesThere(runtime: OrcaRuntimeService, draft: PelagoWorkflowDraft): void {
  const there = new Set(runtime.bots.list().map((bot) => bot.id))
  const missing = draft.plan.steps
    .flatMap((step) => [
      { id: step.employeeBotId, name: step.employeeName },
      ...(step.review ? [{ id: step.review.employeeBotId, name: step.review.employeeName }] : [])
    ])
    // A full definition may name a role such as `$chief`, which is looked up when the step runs.
    .find(({ id }) => !there.has(id) && !/^(?:\$|dept:)/.test(id))
  if (missing) {
    refuse('employee_missing', `"${missing.name}" is no longer there. Ask for a new plan without them.`)
  }
}

export async function confirmWorkflowDraftWithReceipt(
  runtime: OrcaRuntimeService,
  input: WorkflowDraftAnswerInput
): Promise<ConfirmWorkflowDraftReceipt> {
  const waiting = await waitingDraft(runtime, input)
  await assertOwnerSaidSo(runtime, waiting, input.by, 'confirm')
  assertEmployeesThere(runtime, waiting)
  if (waiting.definition.schedule?.enabled) {
    const others = (await runtime.pelagoPipelines.listDefinitions(false)).filter(
      (def) => def.schedule?.enabled === true && def.pipelineId !== waiting.pipelineId
    )
    if (others.length >= PELAGO_MAX_SCHEDULED_PIPELINES) {
      refuse(
        'too_many_schedules',
        `There are already ${PELAGO_MAX_SCHEDULED_PIPELINES} workflows with a schedule. Switch one off first.`
      )
    }
  }
  const confirmedAt = Date.now()
  const result = await runtime.pelagoPipelines
    .store()
    .confirmDraft(input.pipelineId, input.revision, confirmedAt)
  if (result.outcome === 'missing') {
    return gone()
  }
  if (result.outcome === 'changed') {
    return changed(result.draft)
  }
  if (result.outcome === 'replaced') {
    return refuse(
      'workflow_changed',
      `The workflow "${result.draft.name}" was changed after this plan was made. Ask for the plan again, so that nothing of it is lost.`
    )
  }
  const { pipeline, previous, draft, toolGrants, previousConfirmation } = result
  await runtime.pelagoPipelines.syncSchedule()
  const { by } = input
  const confirmSource: PelagoWorkflowConfirmSource =
    input.source ?? (by.kind === 'owner' ? 'automations_page' : 'employee_chat')
  if (by.kind === 'owner') {
    rememberDraftConfirmUndo(
      {
        pipelineId: input.pipelineId,
        revision: input.revision,
        confirmedVersion: pipeline.version,
        confirmedAt,
        draft,
        toolGrants,
        previous,
        previousConfirmation
      },
      confirmedAt
    )
  }
  await runtime.pelagoOrg.recordAudit({
    actorKind: by.kind === 'owner' ? 'owner' : 'bot',
    actorBotId: by.kind === 'owner' ? null : by.bot.id,
    actorBotName: by.kind === 'owner' ? null : by.bot.name,
    authorizedByBotId: null,
    delegationId: null,
    action: 'pipeline.upsert',
    targetId: pipeline.pipelineId,
    summary: `${previous ? 'Updated' : 'Created'} workflow "${pipeline.name}" v${pipeline.version} (plan revision ${input.revision}, ${confirmSourceSummaryLabel(by, confirmSource)})`,
    reason: null,
    beforeJson: JSON.stringify({ pipeline: previous }),
    afterJson: JSON.stringify({ pipeline, confirmSource, revision: input.revision })
  })
  runtime.notifyBotsChanged({ kinds: ['pipelines'] })
  return {
    pipeline,
    confirmedAt,
    ...(by.kind === 'owner'
      ? { undoDeadlineAt: confirmedAt + WORKFLOW_CONFIRM_UNDO_UI_WINDOW_MS }
      : {})
  }
}

export async function confirmWorkflowDraft(
  runtime: OrcaRuntimeService,
  input: WorkflowDraftAnswerInput
): Promise<PelagoPipelineDefinition> {
  return (await confirmWorkflowDraftWithReceipt(runtime, input)).pipeline
}

/** Runs the plan once as it stands. Nothing is switched on; the saved version is neither read nor changed. */
export async function tryWorkflowDraft(
  runtime: OrcaRuntimeService,
  input: WorkflowDraftAnswerInput & { values?: Record<string, unknown> }
): Promise<string> {
  const draft = await waitingDraft(runtime, input)
  const { by } = input
  await assertOwnerSaidSo(runtime, draft, by, 'trial')
  assertEmployeesThere(runtime, draft)
  const last = draft.trialRunId ? await runtime.pelagoPipelines.getRun(draft.trialRunId) : null
  if (last && (last.status === 'submitted' || last.status === 'working')) {
    refuse('trial_running', 'A trial of this plan is running already.')
  }
  const run = await runtime.pelagoPipelines.engine.startRun({
    pipelineId: draft.pipelineId,
    input: input.values ?? {},
    triggerKind: by.kind === 'owner' ? 'owner' : 'bot',
    provenance: 'owner',
    actsForOwner: true,
    initiatedByBotId: by.kind === 'owner' ? null : by.bot.id,
    ...(by.kind === 'owner' ? {} : { originSessionId: by.sessionId }),
    trial: { definition: draft.definition, revision: draft.revision }
  })
  runtime.notifyBotsChanged({ kinds: ['pipelines'] })
  return run.runId
}

export async function discardWorkflowDraft(
  runtime: OrcaRuntimeService,
  input: WorkflowDraftAnswerInput
): Promise<void> {
  await waitingDraft(runtime, input)
  const result = await runtime.pelagoPipelines
    .store()
    .discardDraft(input.pipelineId, input.revision)
  if (result.outcome === 'missing') {
    gone()
  }
  if (result.outcome === 'changed') {
    changed(result.draft)
  }
  runtime.notifyBotsChanged({ kinds: ['pipelines'] })
}
