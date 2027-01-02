// Answering delegation questions with deliver-before-answered, fresh-chat replacement, pause deferral, and overlap-safe wait accounting.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import { PELAGO_OWNER_ORIGIN_LABEL } from '../../../shared/orchestration/workers/dispatched-worker-attention'
import { isOrgAncestor } from '../../../shared/ztc-bots/pelago-org-tree'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import {
  hasTurnReadExternalContent,
  markDelegationReadExternalContent,
  markTurnReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import {
  deliverDownwardReplyToIssuer,
  deliverUpwardAnswerToAsker,
  finalizeDelegationWaitWindowIfIdle,
  resolveQuestionAnswererName
} from './pelago-delegation-question-answer-delivery'
import { withdrawQuestionWakesForHops } from './pelago-delegation-question-routing'
import { untrackOpenPipelineQuestionForSession } from './pelago-delegation-question-session-state'
import { resolveDelegationQuestionWaiter } from './pelago-delegation-question-waiters'
import { keepOwnerAnswer } from './pelago-order-origin'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { RECOVERABLE_DELEGATION_STATUSES } from './pelago-delegation-wake'

const RECOVERABLE_SET = new Set<string>(RECOVERABLE_DELEGATION_STATUSES)

export type AnswerDelegationQuestionResult = {
  ok: boolean
  taskEnded?: boolean
  alreadyAnswered?: boolean
  existingAnswerText?: string | null
  answeredByName?: string | null
  deliveryFailed?: boolean
  deferredUntilResumed?: boolean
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
    const answeredByName = resolveQuestionAnswererName(bots, question.answeredByBotId)
    return {
      ok: false,
      alreadyAnswered: true,
      existingAnswerText: question.answerText,
      answeredByName,
      question,
      message: question.answerText
        ? `Someone already answered this (${answeredByName}): ${question.answerText}`
        : `Someone already answered this (${answeredByName}).`
    }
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

  // Step 1: Deliver BEFORE marking `answered` so a failed delivery never strands the waiting employee.
  let answerDeliveredAt: number | null = now
  let deferredUntilResumed = false
  let updatedAskerSessionId: string | null = null

  if (question.direction === 'upward') {
    const askerBot = question.askerBotId
      ? (bots.find((entry) => entry.id === question.askerBotId) ?? null)
      : null
    if (!askerBot) {
      return {
        ok: false,
        deliveryFailed: true,
        question,
        message: 'Could not deliver the answer because the asking employee is no longer available.'
      }
    }
    if (askerBot.paused) {
      // Save the answer with answerDeliveredAt = null so onBotResumed delivers it automatically.
      answerDeliveredAt = null
      deferredUntilResumed = true
    } else {
      const consumedInTurn = resolveDelegationQuestionWaiter(question.questionId, {
        kind: 'answered',
        answerText: safeAnswer,
        readExternalContent: answerTainted
      })
      if (consumedInTurn) {
        if (answerTainted && question.askerSessionId) {
          markTurnReadExternalContent(question.askerSessionId)
        }
      } else {
        const answererLabel = input.callerBot?.name ?? PELAGO_OWNER_ORIGIN_LABEL
        const outcome = await deliverUpwardAnswerToAsker({
          deps,
          now,
          question,
          delegation,
          askerBot,
          answererLabel,
          answerText: safeAnswer,
          tainted: answerTainted
        })
        if (!outcome.delivered) {
          return {
            ok: false,
            deliveryFailed: true,
            question,
            message: `${outcome.error} The question remains open so you can try again.`
          }
        }
        if (outcome.replacedSession && outcome.sessionId) {
          updatedAskerSessionId = outcome.sessionId
        }
      }
    }
  } else {
    const issuerBot = question.askerBotId
      ? (bots.find((entry) => entry.id === question.askerBotId) ?? null)
      : null
    if (issuerBot) {
      if (issuerBot.paused) {
        answerDeliveredAt = null
        deferredUntilResumed = true
      } else {
        const assigneeName = input.callerBot?.name ?? question.currentTargetBotId ?? 'Employee'
        const outcome = await deliverDownwardReplyToIssuer({
          deps,
          now,
          question,
          issuerBot,
          assigneeName,
          replyText: safeAnswer,
          tainted: answerTainted
        })
        if (!outcome.delivered) {
          return {
            ok: false,
            deliveryFailed: true,
            question,
            message: `${outcome.error} The question remains open so you can try again.`
          }
        }
      }
    }
  }

  // Step 2: Commit `answered` after delivery (or pause deferral) succeeded.
  const answered = await store.updateDelegationQuestion(
    question.questionId,
    {
      ...(updatedAskerSessionId ? { askerSessionId: updatedAskerSessionId } : {}),
      status: 'answered',
      answerText: safeAnswer,
      answeredByBotId: input.callerBot?.id ?? null,
      answeredAt: now,
      answerDeliveredAt,
      answerReadExternalContent: answerTainted
    },
    now,
    ['open']
  )
  if (!answered) {
    const latest = (await store.getDelegationQuestion(question.questionId)) ?? question
    const alreadyAnswered = latest.status === 'answered'
    const answeredByName = alreadyAnswered ? resolveQuestionAnswererName(bots, latest.answeredByBotId) : null
    return {
      ok: false,
      taskEnded: latest.status === 'canceled' || latest.status === 'closed',
      alreadyAnswered,
      existingAnswerText: alreadyAnswered ? latest.answerText : null,
      answeredByName,
      question: latest,
      message: alreadyAnswered
        ? latest.answerText
          ? `Someone already answered this (${answeredByName}): ${latest.answerText}`
          : 'Someone already answered this.'
        : 'This task has already ended; your answer was not sent.'
    }
  }

  untrackOpenPipelineQuestionForSession(answered.askerSessionId, answered.questionId)
  await withdrawQuestionWakesForHops(deps, question, bots)

  if (answered.direction === 'upward' && delegation) {
    await keepOwnerAnswer(deps, delegation, answered)
    const resumed = await finalizeDelegationWaitWindowIfIdle(
      deps,
      delegation,
      now,
      updatedAskerSessionId ? { assigneeSessionId: updatedAskerSessionId } : undefined
    )
    await deps.syncDelegationBriefingCard?.(resumed).catch(() => undefined)
    if (answerTainted) {
      markDelegationReadExternalContent(delegation.delegationId)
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
    result: { ok: true, status: 'answered', deferredUntilResumed }
  })
  return {
    ok: true,
    ...(deferredUntilResumed ? { deferredUntilResumed: true } : {}),
    question: answered,
    message: deferredUntilResumed
      ? 'Answer saved. The employee is currently paused and will receive it automatically when resumed.'
      : 'Answer delivered. The employee will continue from where they paused.'
  }
}
