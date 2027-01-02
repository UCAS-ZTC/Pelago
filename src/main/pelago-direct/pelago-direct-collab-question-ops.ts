// Shared Pelago Direct collaboration ops & argument parser for delegation_ask, delegation_answer, delegation_progress.
import type { Bot } from '../../shared/bot-types'
import {
  PELAGO_AGREEMENT_MAX_CHARS,
  PELAGO_DELEGATION_PROGRESS_NOTE_MAX_CHARS,
  PELAGO_ORDER_CHANGE_NOTE_MAX_CHARS
} from '../../shared/ztc-bots/pelago-delegation-question-contract'
import { isNoteForOthers } from '../bots/pelago-org/pelago-colleague-task-chat'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  optBoundedStr,
  optStrArray,
  reqBoundedStr
} from './pelago-direct-collab-executor-dev'
import type { PelagoDirectQuestionToolName } from '../pelago-tools'
import type { PelagoDirectCollabCaller, PelagoDirectCollabServices } from './pelago-direct-collab-types'

export async function askCollabDelegationQuestion(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: {
    delegationId?: string
    questionId?: string
    question: string
    options?: string[]
  }
): Promise<Record<string, unknown>> {
  const res = await runtime.pelagoOrg.supervisor.askQuestion({
    callerBot,
    callerSessionId: sessionId,
    delegationId: input.delegationId,
    questionId: input.questionId,
    question: input.question,
    options: input.options
  })
  return {
    ok: res.ok,
    ...(res.redirectedToApproval ? { redirectedToApproval: true } : {}),
    ...(res.redirectedToNeedsOwner ? { redirectedToNeedsOwner: true } : {}),
    ...(res.deduplicated ? { deduplicated: true } : {}),
    ...(res.alreadyOpen ? { alreadyOpen: true } : {}),
    ...(res.reusedAnswer ? { reusedAnswer: true, answerText: res.answerText } : {}),
    ...(res.escalated ? { escalated: true } : {}),
    ...(res.cycleBroken ? { cycleBroken: true } : {}),
    ...(res.direction ? { direction: res.direction } : {}),
    ...(res.question ? { questionId: res.question.questionId, status: res.question.status } : {}),
    ...(res.waitingOn ? { waitingOn: res.waitingOn } : {}),
    message: res.message
  }
}

export async function answerCollabDelegationQuestion(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: { questionId: string; text: string }
): Promise<Record<string, unknown>> {
  const res = await runtime.pelagoOrg.supervisor.answerQuestion({
    callerBot,
    callerSessionId: sessionId,
    questionId: input.questionId,
    text: input.text
  })
  return {
    ok: res.ok,
    ...(res.taskEnded ? { taskEnded: true } : {}),
    questionId: res.question.questionId,
    status: res.question.status,
    message: res.message
  }
}

export async function recordCollabDelegationProgress(
  runtime: OrcaRuntimeService,
  callerBot: Bot,
  sessionId: string,
  input: { delegationId?: string; note: string; tellsEveryone?: boolean; agreement?: string }
): Promise<Record<string, unknown>> {
  const about = { callerBot, callerSessionId: sessionId, delegationId: input.delegationId }
  if (input.tellsEveryone || input.agreement || (await isNoteForOthers(runtime.pelagoOrg.store(), about))) {
    const told = await runtime.pelagoOrg.supervisor.changeOrder({
      callerBot,
      callerSessionId: sessionId,
      delegationId: input.delegationId,
      note: input.note,
      agreement: input.agreement,
      isOnlyNote: !input.tellsEveryone && !input.agreement
    })
    return { ok: true, ...told }
  }
  const delegation = await runtime.pelagoOrg.supervisor.recordProgress({
    callerBot,
    callerSessionId: sessionId,
    delegationId: input.delegationId,
    note: input.note
  })
  return {
    ok: true,
    delegationId: delegation.delegationId,
    note: delegation.progressNote,
    updatedAt: delegation.progressUpdatedAt
  }
}

export async function executeDirectDelegationQuestionTool(
  name: PelagoDirectQuestionToolName,
  args: Record<string, unknown>,
  caller: PelagoDirectCollabCaller,
  services: PelagoDirectCollabServices
): Promise<Record<string, unknown>> {
  if (name === 'delegation_ask') {
    if (!services.askDelegationQuestion) {
      throw new Error('Delegation question service is unavailable in this session.')
    }
    return services.askDelegationQuestion(caller, {
      question: reqBoundedStr(args, 'question', 4_000),
      options: optStrArray(args, 'options'),
      delegationId: optBoundedStr(args, 'delegation_id', 80),
      questionId: optBoundedStr(args, 'question_id', 80)
    })
  }
  if (name === 'delegation_answer') {
    if (!services.answerDelegationQuestion) {
      throw new Error('Delegation answer service is unavailable in this session.')
    }
    return services.answerDelegationQuestion(caller, {
      questionId: reqBoundedStr(args, 'question_id', 80),
      text: reqBoundedStr(args, 'text', 8_000)
    })
  }
  if (!services.recordDelegationProgress) {
    throw new Error('Delegation progress service is unavailable in this session.')
  }
  const agreement = optBoundedStr(args, 'agreement', PELAGO_AGREEMENT_MAX_CHARS)
  const tellsEveryone = args.tells_everyone === true || agreement !== undefined
  return services.recordDelegationProgress(caller, {
    note: reqBoundedStr(
      args,
      'note',
      tellsEveryone ? PELAGO_ORDER_CHANGE_NOTE_MAX_CHARS : PELAGO_DELEGATION_PROGRESS_NOTE_MAX_CHARS
    ),
    delegationId: optBoundedStr(args, 'delegation_id', 80),
    ...(tellsEveryone ? { tellsEveryone } : {}),
    ...(agreement ? { agreement } : {})
  })
}
