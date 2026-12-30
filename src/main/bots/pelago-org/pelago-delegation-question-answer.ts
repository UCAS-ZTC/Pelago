// Answering delegation questions (upward answers and downward check-in replies) with late-answer & taint guards.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import { PELAGO_OWNER_ORIGIN_LABEL } from '../../../shared/orchestration/workers/dispatched-worker-attention'
import { isOrgAncestor } from '../../../shared/ztc-bots/pelago-org-tree'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import {
  hasTurnReadExternalContent,
  markDelegationReadExternalContent,
  markNextTurnReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import {
  buildAssigneeReplyPrompt,
  buildDelegationAnswerPrompt,
  buildQuestionAnswerMessageId
} from './pelago-delegation-question-prompts'
import {
  sendQuestionMessage,
  withdrawQuestionWakesForHops
} from './pelago-delegation-question-routing'
import { untrackOpenPipelineQuestionForSession } from './pelago-delegation-question-session-state'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { RECOVERABLE_DELEGATION_STATUSES } from './pelago-delegation-wake'

const RECOVERABLE_SET = new Set<string>(RECOVERABLE_DELEGATION_STATUSES)

export type AnswerDelegationQuestionResult = {
  ok: boolean
  taskEnded?: boolean
  question: PelagoDelegationQuestionRecord
  message: string
}

export async function answerDelegationQuestion(
  deps: PelagoSupervisorDeps,
  now: number,
  input: {
    callerBot: Bot | null
    callerSessionId?: string
    questionId: string
    text: string
  }
): Promise<AnswerDelegationQuestionResult> {
  const store = deps.store()
  const bots = deps.listBots()
  const departments = deps.listDepartments ? await deps.listDepartments() : undefined
  const question = await store.getDelegationQuestion(input.questionId)
  if (!question) {
    throw new Error(`Question not found: ${input.questionId}`)
  }
  if (question.status === 'canceled' || question.status === 'closed') {
    return {
      ok: false,
      taskEnded: true,
      question,
      message: 'This task has already ended; your answer was not sent.'
    }
  }
  if (question.status === 'answered') {
    return { ok: false, question, message: 'This question has already been answered.' }
  }

  let delegation: PelagoDelegationRecord | null = null
  if (question.delegationId) {
    delegation = await store.getDelegation(question.delegationId)
    if (!delegation || !RECOVERABLE_SET.has(delegation.status)) {
      const closed =
        (await store.updateDelegationQuestion(
          question.questionId,
          { status: 'closed', closeReason: 'delegation_settled' },
          now,
          ['open']
        )) ?? { ...question, status: 'closed' as const, closeReason: 'delegation_settled' }
      deps.notifyChanged()
      return {
        ok: false,
        taskEnded: true,
        question: closed,
        message: 'This task has already ended; your answer was not sent.'
      }
    }
  } else if (question.sourceKind === 'pipeline_step' && question.pipelineRunId) {
    const active = await deps.isPipelineRunActive?.(question.pipelineRunId).catch(() => true)
    if (active === false) {
      const closed =
        (await store.updateDelegationQuestion(
          question.questionId,
          { status: 'closed', closeReason: 'pipeline_ended' },
          now,
          ['open']
        )) ?? { ...question, status: 'closed' as const, closeReason: 'pipeline_ended' }
      untrackOpenPipelineQuestionForSession(question.askerSessionId, question.questionId)
      deps.notifyChanged()
      return {
        ok: false,
        taskEnded: true,
        question: closed,
        message: 'This workflow has already ended; your answer was not sent.'
      }
    }
  }

  if (input.callerBot) {
    if (input.callerBot.paused) {
      throw new Error(`Paused employee "${input.callerBot.name}" cannot answer questions.`)
    }
    if (question.direction === 'downward') {
      if (question.currentTargetBotId !== input.callerBot.id) {
        throw new Error('Only the assigned employee can reply to this check-in question.')
      }
    } else {
      if (question.askerBotId === input.callerBot.id) {
        throw new Error('You cannot answer your own question.')
      }
      const allowed =
        question.currentTargetBotId === input.callerBot.id ||
        Boolean(
          question.askerBotId &&
            isOrgAncestor(bots, input.callerBot.id, question.askerBotId, departments)
        )
      if (!allowed) {
        throw new Error('Only the person this question was sent to, a superior, or the owner can answer it.')
      }
    }
  }

  const vaultSecrets = deps.collectVaultSecrets
    ? await deps.collectVaultSecrets().catch(() => [])
    : []
  const safeAnswer = scrubDirectToolText(input.text, vaultSecrets).trim()
  if (!safeAnswer) {
    throw new Error('Answer text cannot be empty.')
  }
  const answerTainted = Boolean(
    question.readExternalContent ||
      (input.callerSessionId && hasTurnReadExternalContent(input.callerSessionId))
  )

  const answered = await store.updateDelegationQuestion(
    question.questionId,
    {
      status: 'answered',
      answerText: safeAnswer,
      answeredByBotId: input.callerBot?.id ?? null,
      answeredAt: now,
      answerReadExternalContent: answerTainted
    },
    now,
    ['open']
  )
  if (!answered) {
    const latest = (await store.getDelegationQuestion(question.questionId)) ?? question
    return {
      ok: false,
      taskEnded: latest.status === 'canceled' || latest.status === 'closed',
      question: latest,
      message:
        latest.status === 'answered'
          ? 'This question has already been answered.'
          : 'This task has already ended; your answer was not sent.'
    }
  }

  untrackOpenPipelineQuestionForSession(answered.askerSessionId, answered.questionId)
  await withdrawQuestionWakesForHops(deps, question, bots)

  if (answered.direction === 'upward') {
    if (delegation) {
      const waitedMs = Math.max(0, now - answered.createdAt)
      const nextPausedMs = (delegation.waitingPausedMs ?? 0) + waitedMs
      const resumed =
        (await store.updateDelegation(
          delegation.delegationId,
          { lastActivityAt: now, stallNotifiedAt: null, waitingPausedMs: nextPausedMs },
          now,
          RECOVERABLE_DELEGATION_STATUSES
        )) ?? delegation
      await deps.syncDelegationBriefingCard?.(resumed).catch(() => undefined)
      if (answerTainted) {
        markDelegationReadExternalContent(delegation.delegationId)
      }
    }
    const askerBot = answered.askerBotId
      ? bots.find((entry) => entry.id === answered.askerBotId) ?? null
      : null
    if (askerBot && !askerBot.paused) {
      const answererLabel = input.callerBot?.name ?? PELAGO_OWNER_ORIGIN_LABEL
      const prompt = buildDelegationAnswerPrompt({
        question: answered,
        answererLabel,
        answerText: safeAnswer,
        tainted: answerTainted
      })
      const messageId = buildQuestionAnswerMessageId(answered.questionId, now)
      const sent = await sendQuestionMessage(deps, askerBot, answered.askerSessionId, prompt, {
        taskKind: delegation?.routing?.taskKind ?? 'delegation_general',
        messageId,
        delivery: 'queue',
        ...(answerTainted ? { readExternalContent: true } : {})
      })
      if (answerTainted && sent.sessionId) {
        markNextTurnReadExternalContent(sent.sessionId)
      }
    }
  } else {
    const issuerBot = answered.askerBotId
      ? bots.find((entry) => entry.id === answered.askerBotId) ?? null
      : null
    if (issuerBot && !issuerBot.paused) {
      const assigneeName = input.callerBot?.name ?? answered.currentTargetBotId ?? 'Employee'
      const prompt = buildAssigneeReplyPrompt({
        question: answered,
        assigneeName,
        replyText: safeAnswer,
        tainted: answerTainted
      })
      const messageId = buildQuestionAnswerMessageId(answered.questionId, now)
      await sendQuestionMessage(deps, issuerBot, answered.askerSessionId, prompt, {
        taskKind: 'report_upward',
        messageId,
        delivery: 'queue',
        ...(answerTainted ? { readExternalContent: true } : {})
      })
    }
  }

  deps.notifyChanged()
  await deps.emitEvent({
    type: 'delegation.question_answered',
    source: input.callerBot ? `bot:${input.callerBot.id}` : 'owner',
    subject: answered.delegationId ?? answered.questionId,
    actorBotId: input.callerBot?.id,
    payload: {
      questionId: answered.questionId,
      delegationId: answered.delegationId,
      pipelineRunId: answered.pipelineRunId,
      direction: answered.direction
    },
    result: { ok: true, status: 'answered' }
  })
  return {
    ok: true,
    question: answered,
    message: 'Answer delivered. The employee will continue from where they paused.'
  }
}
