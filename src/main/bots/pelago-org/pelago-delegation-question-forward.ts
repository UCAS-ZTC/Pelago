// Upward question forwarding (explicit & auto-matched) and explicit progress note recording.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { areQuestionsSemanticallySame } from './pelago-delegation-question-guards'
import {
  advanceQuestionOneHop,
  deliverQuestionToCurrentTargetOrEscalate
} from './pelago-delegation-question-routing'
import { questionTargetDisplayName } from './pelago-delegation-question-subflows'
import type { AskDelegationQuestionResult } from './pelago-delegation-questions'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor-types'
import { RECOVERABLE_DELEGATION_STATUSES } from './pelago-delegation-wake'

const RECOVERABLE_SET = new Set<string>(RECOVERABLE_DELEGATION_STATUSES)

export function cleanQuestionOptions(
  options: readonly string[] | undefined,
  scrub: (s: string) => string
): string[] {
  if (!options || options.length === 0) {
    return []
  }
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of options) {
    const cleaned = scrub(raw).trim().slice(0, 120)
    if (!cleaned || seen.has(cleaned)) {
      continue
    }
    seen.add(cleaned)
    out.push(cleaned)
    if (out.length >= 6) {
      break
    }
  }
  return out
}

export async function forwardOpenQuestionUpward(
  deps: PelagoSupervisorDeps,
  now: number,
  args: {
    callerBot: Bot | null
    questionId: string
    safeQuestion: string
    callerTainted: boolean
    bots: readonly Bot[]
  }
): Promise<AskDelegationQuestionResult> {
  if (!args.callerBot) {
    throw new Error('Only an active employee can forward an open question upward.')
  }
  const store = deps.store()
  const existing = await store.getDelegationQuestion(args.questionId)
  if (!existing) {
    throw new Error(`Question not found: ${args.questionId}`)
  }
  if (existing.status !== 'open') {
    throw new Error('This task or question has already ended.')
  }
  if (existing.currentTargetBotId !== args.callerBot.id) {
    throw new Error('You can only pass up a question currently assigned to you.')
  }
  const advanced = await advanceQuestionOneHop(deps, existing, now, {
    reason: 'manager_forwarded',
    note: args.safeQuestion !== existing.questionText ? args.safeQuestion.slice(0, 300) : null,
    extraExternalTaint: args.callerTainted
  })
  if (!advanced) {
    throw new Error('This question changed concurrently.')
  }
  const suffix =
    args.safeQuestion !== existing.questionText ? `: ${args.safeQuestion.slice(0, 240)}` : '.'
  const delivered = await deliverQuestionToCurrentTargetOrEscalate(deps, advanced, now, {
    escalationNote: `${args.callerBot.name} passed this question up${suffix}`
  })
  const waitingOn = questionTargetDisplayName(args.bots, delivered.currentTargetBotId)
  return {
    ok: true,
    escalated: true,
    direction: 'upward',
    question: delivered,
    waitingOn,
    message: `Passed the question up to ${waitingOn}. Their answer will go directly back to the asking employee.`
  }
}

export async function tryAutoForwardMatchingChildQuestion(
  deps: PelagoSupervisorDeps,
  now: number,
  args: {
    callerBot: Bot
    safeQuestion: string
    safeOptions: readonly string[]
    callerTainted: boolean
    bots: readonly Bot[]
  }
): Promise<AskDelegationQuestionResult | null> {
  const openForCaller = await deps.store().listDelegationQuestions({
    openOnly: true,
    direction: 'upward',
    targetBotId: args.callerBot.id,
    limit: 30
  })
  const matchingChild = openForCaller.find((q) =>
    areQuestionsSemanticallySame(
      { text: q.questionText, norm: q.questionNorm, options: q.options },
      { text: args.safeQuestion, options: args.safeOptions }
    )
  )
  if (!matchingChild) {
    return null
  }
  const advanced = await advanceQuestionOneHop(deps, matchingChild, now, {
    reason: 'manager_forwarded',
    extraExternalTaint: args.callerTainted
  })
  if (!advanced) {
    return null
  }
  const delivered = await deliverQuestionToCurrentTargetOrEscalate(deps, advanced, now, {
    escalationNote: `${args.callerBot.name} passed this question up.`
  })
  const waitingOn = questionTargetDisplayName(args.bots, delivered.currentTargetBotId)
  return {
    ok: true,
    escalated: true,
    direction: 'upward',
    question: delivered,
    waitingOn,
    message: `Passed the existing question up to ${waitingOn}. Their answer will go directly back to the asking employee.`
  }
}

export async function recordDelegationProgress(
  deps: PelagoSupervisorDeps,
  now: number,
  input: {
    callerBot: Bot
    callerSessionId?: string
    delegationId?: string
    note: string
  }
): Promise<PelagoDelegationRecord> {
  const store = deps.store()
  const record = input.delegationId
    ? await store.getDelegation(input.delegationId)
    : input.callerSessionId
      ? await store.findActiveDelegationBySession(input.callerSessionId)
      : null
  if (!record) {
    throw new Error('No active delegation found for this progress update.')
  }
  if (record.assigneeBotId !== input.callerBot.id) {
    throw new Error('You can only update progress on your own active task.')
  }
  if (!RECOVERABLE_SET.has(record.status)) {
    throw new Error('This task has already ended and cannot accept progress updates.')
  }
  const vaultSecrets = deps.collectVaultSecrets
    ? await deps.collectVaultSecrets().catch(() => [])
    : []
  const safeNote = scrubDirectToolText(input.note, vaultSecrets)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280)
  if (!safeNote) {
    throw new Error('Progress note cannot be empty.')
  }
  const updated = await store.updateDelegation(
    record.delegationId,
    { progressNote: safeNote, progressUpdatedAt: now, lastActivityAt: now },
    now,
    RECOVERABLE_DELEGATION_STATUSES
  )
  if (!updated) {
    throw new Error('This task has already ended and cannot accept progress updates.')
  }
  deps.notifyChanged()
  await deps.syncDelegationBriefingCard?.(updated).catch(() => undefined)
  return updated
}

export async function matchPriorDelegationQuestion(
  deps: PelagoSupervisorDeps,
  delegationId: string,
  safeQuestion: string,
  safeOptions: readonly string[],
  bots: readonly Bot[]
): Promise<AskDelegationQuestionResult | null> {
  const prior = await deps.store().listDelegationQuestions({
    delegationId,
    direction: 'upward',
    limit: 50
  })
  const openMatch = prior.find(
    (q) =>
      q.status === 'open' &&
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
      message: `This question was already sent to ${waitingOn} and is still waiting for an answer. Finish any unaffected parts, then pause and wait.`
    }
  }
  const answeredMatch = prior.find(
    (q) =>
      q.status === 'answered' &&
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
  return null
}
