// Workflow-step upward questions and issuer-to-assignee downward check-ins.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { PELAGO_OWNER_ORIGIN_LABEL } from '../../../shared/orchestration/workers/dispatched-worker-attention'
import {
  areQuestionsSemanticallySame,
  collectQuestionCycleBlockedBotIds,
  normalizeQuestionForDedup
} from './pelago-delegation-question-guards'
import {
  buildIssuerCheckInPrompt,
  buildQuestionWakeMessageId
} from './pelago-delegation-question-prompts'
import {
  deliverQuestionToCurrentTargetOrEscalate,
  isQuestionTargetChatReachable,
  resolveNextUpwardTarget,
  sendQuestionMessage
} from './pelago-delegation-question-routing'
import { trackOpenPipelineQuestionForSession } from './pelago-delegation-question-session-state'
import type {
  ActivePipelineStepContext,
  PelagoSupervisorDeps
} from './pelago-delegation-supervisor-types'
import type { AskDelegationQuestionResult } from './pelago-delegation-questions'

export function questionTargetDisplayName(bots: readonly Bot[], targetBotId: string | null): string {
  if (!targetBotId) {
    return PELAGO_OWNER_ORIGIN_LABEL
  }
  return bots.find((entry) => entry.id === targetBotId)?.name ?? targetBotId
}

export async function askUpwardForPipelineStep(
  deps: PelagoSupervisorDeps,
  now: number,
  args: {
    callerBot: Bot
    callerSessionId: string
    step: ActivePipelineStepContext
    safeQuestion: string
    safeOptions: string[]
    callerTainted: boolean
    bots: readonly Bot[]
    departments: readonly PelagoDepartmentRecord[] | undefined
  }
): Promise<AskDelegationQuestionResult> {
  const { callerBot, callerSessionId, step, safeQuestion, safeOptions, callerTainted, bots, departments } =
    args
  const store = deps.store()
  const prior = await store.listDelegationQuestions({
    pipelineRunId: step.runId,
    direction: 'upward',
    limit: 50
  })
  const openMatch = prior.find(
    (q) =>
      q.status === 'open' &&
      q.pipelineStepId === step.stepExecId &&
      areQuestionsSemanticallySame(
        { text: q.questionText, norm: q.questionNorm, options: q.options },
        { text: safeQuestion, options: safeOptions }
      )
  )
  if (openMatch) {
    const waitingOn = questionTargetDisplayName(bots, openMatch.currentTargetBotId)
    return {
      ok: true,
      deduplicated: true,
      alreadyOpen: true,
      direction: 'upward',
      question: openMatch,
      waitingOn,
      message: `This question was already sent to ${waitingOn} and is still waiting for an answer.`
    }
  }
  const answeredMatch = prior.find(
    (q) =>
      q.status === 'answered' &&
      q.pipelineStepId === step.stepExecId &&
      q.answerText &&
      areQuestionsSemanticallySame(
        { text: q.questionText, norm: q.questionNorm, options: q.options },
        { text: safeQuestion, options: safeOptions }
      )
  )
  if (answeredMatch) {
    return {
      ok: true,
      deduplicated: true,
      reusedAnswer: true,
      direction: 'upward',
      question: answeredMatch,
      answerText: answeredMatch.answerText,
      message: `Already answered earlier: ${answeredMatch.answerText}`
    }
  }

  const allOpen = await store.listDelegationQuestions({ openOnly: true, limit: 200 })
  const blocked = collectQuestionCycleBlockedBotIds({
    askerBotId: callerBot.id,
    openQuestions: allOpen
  })
  const initiator = step.initiatedByBotId
    ? bots.find((entry) => entry.id === step.initiatedByBotId) ?? null
    : null
  const initiatorReachable =
    initiator && !blocked.has(initiator.id) && isQuestionTargetChatReachable(deps, initiator, null)
  const originOwnerSessionId = step.ownerSessionId ?? null
  const target = initiatorReachable
    ? { targetBot: initiator, targetSessionId: null, targetDelegationId: null }
    : step.initiatedByBotId
      ? await resolveNextUpwardTarget({
          deps,
          bots,
          departments,
          currentDelegationId: null,
          currentBotId: step.initiatedByBotId,
          askerBotId: callerBot.id,
          blockedBotIds: blocked,
          originOwnerSessionId
        })
      : { targetBot: null, targetSessionId: originOwnerSessionId, targetDelegationId: null }

  const created = await store.createDelegationQuestion(
    {
      direction: 'upward',
      sourceKind: 'pipeline_step',
      pipelineRunId: step.runId,
      pipelineStepId: step.stepExecId,
      taskTitle: `${step.pipelineName}: ${step.nodeTitle}`,
      askerBotId: callerBot.id,
      askerSessionId: callerSessionId,
      questionText: safeQuestion,
      questionNorm: normalizeQuestionForDedup(safeQuestion),
      options: safeOptions,
      readExternalContent: callerTainted,
      currentTargetBotId: target.targetBot?.id ?? null,
      currentTargetSessionId: target.targetSessionId,
      originOwnerSessionId,
      hopChain: [
        {
          botId: target.targetBot?.id ?? null,
          sessionId: target.targetSessionId,
          delegationId: null,
          askedAt: now
        }
      ],
      targetAssignedAt: now
    },
    now
  )
  trackOpenPipelineQuestionForSession(callerSessionId, created.questionId)
  const delivered = await deliverQuestionToCurrentTargetOrEscalate(deps, created, now)
  const waitingOn = questionTargetDisplayName(bots, delivered.currentTargetBotId)
  return {
    ok: true,
    direction: 'upward',
    question: delivered,
    waitingOn,
    message: `Question sent to ${waitingOn}. This workflow step stays paused waiting for the answer.`
  }
}

export async function askAssigneeDownward(
  deps: PelagoSupervisorDeps,
  now: number,
  args: {
    delegation: PelagoDelegationRecord
    callerBot: Bot | null
    callerSessionId: string | null
    safeQuestion: string
    safeOptions: string[]
    callerTainted: boolean
    bots: readonly Bot[]
  }
): Promise<AskDelegationQuestionResult> {
  const { delegation, callerBot, callerSessionId, safeQuestion, safeOptions, callerTainted, bots } = args
  const assignee = bots.find((entry) => entry.id === delegation.assigneeBotId) ?? null
  if (!assignee || assignee.paused) {
    throw new Error('The assigned employee is currently paused or unavailable.')
  }
  const store = deps.store()
  const created = await store.createDelegationQuestion(
    {
      direction: 'downward',
      sourceKind: 'delegation',
      delegationId: delegation.delegationId,
      taskTitle: delegation.title,
      askerBotId: callerBot?.id ?? null,
      askerSessionId: callerSessionId ?? delegation.issuerSessionId,
      questionText: safeQuestion,
      questionNorm: normalizeQuestionForDedup(safeQuestion),
      options: safeOptions,
      readExternalContent: callerTainted,
      currentTargetBotId: assignee.id,
      currentTargetSessionId: delegation.assigneeSessionId,
      currentDelegationId: delegation.delegationId,
      originOwnerSessionId: callerBot ? null : (callerSessionId ?? delegation.issuerSessionId),
      hopChain: [
        {
          botId: assignee.id,
          sessionId: delegation.assigneeSessionId,
          delegationId: delegation.delegationId,
          askedAt: now
        }
      ],
      targetAssignedAt: now
    },
    now
  )
  const issuerLabel = callerBot?.name ?? PELAGO_OWNER_ORIGIN_LABEL
  const prompt = buildIssuerCheckInPrompt({
    question: created,
    issuerLabel,
    assigneeAgent: assignee.agent,
    assigneeSessionId: delegation.assigneeSessionId
  })
  const messageId = buildQuestionWakeMessageId(created.questionId, assignee.id, now)
  // Into the running turn, which goes on. "60 people now, please change it" waited for the end of that turn, and the
  // old version was handed in first. Words from outside wait, because only the start of a turn can set its limits.
  await sendQuestionMessage(deps, assignee, delegation.assigneeSessionId, prompt, {
    taskKind: delegation.routing?.taskKind ?? 'delegation_general',
    messageId,
    delivery: callerTainted ? 'queue' : 'now',
    ...(callerTainted ? { readExternalContent: true } : {})
  })
  if (callerBot && (callerSessionId ?? delegation.issuerSessionId)) {
    await Promise.resolve(
      deps.recordColleagueAsk?.((callerSessionId ?? delegation.issuerSessionId)!, {
        refId: created.questionId,
        kind: 'question',
        colleagueBotId: assignee.id,
        colleagueName: assignee.name,
        title: delegation.title,
        sentAt: now
      })
    ).catch(() => undefined)
  }
  deps.notifyChanged()
  return {
    ok: true,
    direction: 'downward',
    question: created,
    waitingOn: assignee.name,
    message: `Sent your question to ${assignee.name}. ${callerTainted ? 'If they are busy, it reaches them at their next pause.' : 'They have it at once and go on with the task.'}`
  }
}
