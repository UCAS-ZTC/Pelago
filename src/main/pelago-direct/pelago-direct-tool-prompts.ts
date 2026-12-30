// Interactive CAS approval and question prompt flows for Pelago Direct tool dispatch.
import { agentJournalItemKey } from '../../shared/agent-session/journal/agent-session-journal-item-key'
import type { AgentJournalTurnScope } from '../../shared/agent-session/journal/agent-session-journal-turn-scope'
import type { AgentJournalItemBody } from '../../shared/agent-session/journal/agent-session-journal-types'
import type { BotAgent } from '../../shared/bot-types'
import type { PelagoDirectCollabServices } from './pelago-direct-collab-types'
import {
  buildDirectJournalIdentity,
  formatDirectQuestionAnswersText,
  normalizeDirectQuestionOptions
} from './pelago-direct-journal-input'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import {
  buildDirectApprovalItem,
  buildDirectQuestionItem,
  type PelagoDirectPromptRegistry
} from './pelago-direct-prompt-registry'
import type { PelagoDirectEventSink } from './pelago-direct-stream-iteration'

export type DirectToolPromptContext = {
  sessionId: string
  agent: BotAgent
  turnScope: AgentJournalTurnScope
  alwaysAllowed: Set<string>
  prompts: PelagoDirectPromptRegistry
  sink: PelagoDirectEventSink
  signal: AbortSignal
  secrets: readonly string[]
  botId?: string | null
  initialBotId?: string | null
  pelagoDirectCollab?: PelagoDirectCollabServices
}

export type DirectToolApprovalResult =
  | { kind: 'approved' }
  | { kind: 'interrupted'; message: string }
  | { kind: 'denied'; message: string }

export type DirectAskUserQuestionResult =
  | { kind: 'answered'; text: string }
  | { kind: 'interrupted'; message: string }
  | { kind: 'error'; message: string }

function admitDirectPromptCard(
  ctx: DirectToolPromptContext,
  requestId: string,
  body: AgentJournalItemBody
): boolean {
  const identity = buildDirectJournalIdentity(ctx.agent, ctx.sessionId, requestId)
  // Bind synchronously before append so readers reacting to the SQLite listener never race `onCommit`.
  ctx.prompts.bindItem(requestId, agentJournalItemKey(identity))
  const onCommit = (item: { itemId: string }): void => ctx.prompts.bindItem(requestId, item.itemId)
  if (ctx.sink.tryAppendItem) {
    const admission = ctx.sink.tryAppendItem(identity, body, { turnScope: ctx.turnScope }, onCommit)
    if (!admission.accepted) {
      ctx.prompts.cancelRequest(requestId)
      return false
    }
  } else {
    ctx.sink.appendItem(identity, body, { turnScope: ctx.turnScope }, onCommit)
  }
  ctx.sink.publish()
  return true
}

export async function requestDirectToolApproval(
  ctx: DirectToolPromptContext,
  toolName: string,
  verdict: {
    title: string
    detail: string
    approvalKey: string
    blockedPath?: string
  }
): Promise<DirectToolApprovalResult> {
  const scrubbedDetail = scrubDirectToolText(verdict.detail, ctx.secrets)
  const detail =
    scrubbedDetail.length > 1200
      ? `${scrubbedDetail.slice(0, 1200)}… (truncated, ${Buffer.byteLength(scrubbedDetail, 'utf8')} bytes)`
      : scrubbedDetail
  const waiter = ctx.prompts.createApproval(ctx.signal)
  const admitted = admitDirectPromptCard(
    ctx,
    waiter.requestId,
    buildDirectApprovalItem({
      toolName,
      title: scrubDirectToolText(verdict.title, ctx.secrets),
      detail,
      ...(verdict.blockedPath
        ? { blockedPath: scrubDirectToolText(verdict.blockedPath, ctx.secrets) }
        : {})
    })
  )
  if (!admitted) {
    return {
      kind: 'denied',
      message: 'Unable to present approval prompt (session output closed).'
    }
  }
  const outcome = await waiter.promise
  if (outcome.kind === 'cancelled' || ctx.signal.aborted) {
    return { kind: 'interrupted', message: 'Cancelled before approval.' }
  }
  if (outcome.kind === 'reject') {
    return { kind: 'denied', message: 'User denied permission for this tool call.' }
  }
  if (outcome.kind === 'allow_always') {
    ctx.alwaysAllowed.add(verdict.approvalKey)
  }
  return { kind: 'approved' }
}

export async function executeDirectAskUserQuestion(
  ctx: DirectToolPromptContext,
  args: Record<string, unknown>
): Promise<DirectAskUserQuestionResult> {
  const questionText = typeof args.question === 'string' ? args.question.trim() : ''
  if (!questionText) {
    return {
      kind: 'error',
      message: 'ask_user_question requires a non-empty "question" string.'
    }
  }
  const rawHeader = typeof args.header === 'string' ? args.header : undefined
  const cleanOptions = normalizeDirectQuestionOptions(args.options, ctx.secrets)
  if (ctx.botId && ctx.pelagoDirectCollab?.askDelegatorInTurn) {
    const routed = await ctx.pelagoDirectCollab
      .askDelegatorInTurn(
        { sessionId: ctx.sessionId, initialBotId: ctx.initialBotId ?? ctx.botId },
        {
          question: scrubDirectToolText(questionText, ctx.secrets),
          options: cleanOptions.map((o) => o.label),
          signal: ctx.signal
        }
      )
      .catch(() => ({ handled: false as const }))
    if (routed.handled) {
      if (routed.kind === 'answered') {
        return { kind: 'answered', text: routed.answerText }
      }
      if (routed.kind === 'refused') {
        return { kind: 'error', message: routed.message }
      }
      return { kind: 'interrupted', message: 'Question cancelled.' }
    }
  }
  const built = buildDirectQuestionItem({
    question: scrubDirectToolText(questionText, ctx.secrets),
    header: rawHeader ? scrubDirectToolText(rawHeader, ctx.secrets) : undefined,
    options: cleanOptions,
    multiSelect: args.multi_select === true,
    allowFreeText: args.allow_free_text !== false
  })
  const waiter = ctx.prompts.createQuestion(ctx.signal, {
    allowFreeText: built.allowFreeText,
    optionLabels: built.optionLabels
  })
  if (!admitDirectPromptCard(ctx, waiter.requestId, built.body)) {
    return {
      kind: 'error',
      message: 'Unable to present question prompt (session output closed).'
    }
  }
  const qOutcome = await waiter.promise
  if (qOutcome.kind === 'cancelled' || ctx.signal.aborted) {
    return { kind: 'interrupted', message: 'Question cancelled.' }
  }
  const answerText = formatDirectQuestionAnswersText(
    qOutcome.answers,
    qOutcome.selectedOptionId,
    qOutcome.optionLabels
  )
  return { kind: 'answered', text: answerText }
}
