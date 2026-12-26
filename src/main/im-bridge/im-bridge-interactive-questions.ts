// Stateful multi-select, free-text & multi-question IM wizard card builder (scrubbed + trilingual).
import type { AgentJournalQuestionItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { computeScreenAskIdForQuestionItem } from '../../shared/approvals/screen-ask-id'
import { agentSessionPromptQuestions } from '../../shared/agent-session/requests/prompts/agent-session-question-answer'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { ImBridgeCallbackRegistry } from './im-bridge-callback-registry'
import { sanitizeImInlineText } from './im-bridge-command-format'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'
import type {
  ImQuestionWizardState,
  ImSerializedPromptQuestion
} from './im-bridge-interactive-store'
import type { ImApprovalCardAction, ImRenderedCardPayload } from './im-bridge-prompt-cards'

export {
  ImInteractivePromptStore,
  type ImGateNoteState,
  type ImInteractivePromptState,
  type ImQuestionWizardState,
  type ImSerializedPromptQuestion,
  type LiveImInteractivePrompt
} from './im-bridge-interactive-store'

const MAX_RENDERED_OPTIONS = 8

function safeOptLabel(raw: string | undefined, fallback: string, secrets: readonly string[]): string {
  const clean = raw ? sanitizeImInlineText(scrubDirectToolText(raw, secrets), 44) : ''
  return clean || fallback
}

/** Builds a scrubbed question wizard state safe for plaintext SQLite persistence. */
export function buildQuestionWizardState(input: {
  sessionId: string
  itemId: string
  botName?: string
  item: AgentJournalQuestionItem
  secrets?: readonly string[]
}): ImQuestionWizardState {
  const sec = input.secrets ?? []
  const rawQuestions = agentSessionPromptQuestions(input.item)
  const questions: ImSerializedPromptQuestion[] = rawQuestions.map((q) => ({
    id: q.id,
    ...(q.header ? { header: scrubDirectToolText(q.header, sec) } : {}),
    question: scrubDirectToolText(q.question, sec),
    multiSelect: q.multiSelect === true,
    ...(q.freeTextQuestionId ? { freeTextQuestionId: q.freeTextQuestionId } : {}),
    options: q.options.slice(0, MAX_RENDERED_OPTIONS).map((o) => ({
      id: o.id,
      label: scrubDirectToolText(o.label, sec),
      ...(o.description ? { description: scrubDirectToolText(o.description, sec) } : {})
    }))
  }))
  const first = questions[0]
  const screenAskId = computeScreenAskIdForQuestionItem(input.sessionId, input.item)
  return {
    kind: 'question_wizard',
    sessionId: input.sessionId,
    itemId: input.itemId,
    screenAskId,
    ...(input.botName ? { botName: sanitizeImInlineText(scrubDirectToolText(input.botName, sec), 48) } : {}),
    questions,
    stepIndex: 0,
    answers: {},
    awaitingTextInput: Boolean(first && first.options.length === 0)
  }
}

/** Renders single-choice, multi-select (`☐`/`☑`), pure free-text, or multi-question IM cards cleanly. */
export function renderQuestionWizardCard(input: {
  state: ImQuestionWizardState
  channel: ImBridgeChannelId
  ownerUserId: string
  targetKey: string
  secrets: readonly string[]
  callbacks: ImBridgeCallbackRegistry
  locale?: ImBridgeLocale
}): ImRenderedCardPayload {
  const { state, channel, ownerUserId, targetKey, secrets, callbacks } = input
  const copy = imCopy(input.locale)
  const who = state.botName
    ? sanitizeImInlineText(scrubDirectToolText(state.botName, secrets), 48)
    : 'Agent'
  const total = state.questions.length
  const q = state.questions[Math.min(state.stepIndex, Math.max(0, total - 1))]
  if (!q) {
    return {
      title: copy.questionTitle(who),
      markdown: `**${copy.employee}**: ${who}\n\n(${copy.bannerExpired})`,
      template: 'turquoise',
      actions: []
    }
  }
  const ans = state.answers[q.id] ?? { optionIds: [] }
  const selected = new Set(ans.optionIds)
  const lines: string[] = [`**${copy.employee}**: ${who}`]
  if (total > 1) {
    lines.push(`**${copy.step}**: ${state.stepIndex + 1} / ${total}`)
  }
  if (q.header) {
    lines.push(`**${copy.topic}**: ${sanitizeImInlineText(scrubDirectToolText(q.header, secrets), 80)}`)
  }
  lines.push('', sliceAtCodeUnitLimit(scrubDirectToolText(q.question, secrets).trim(), 700))

  const optionDescs = q.options
    .filter((o) => o.description?.trim())
    .map(
      (o) =>
        `• **${safeOptLabel(o.label, o.id, secrets)}**: ${sanitizeImInlineText(scrubDirectToolText(o.description!, secrets), 120)}`
    )
  if (optionDescs.length > 0) {
    lines.push('', ...optionDescs)
  }

  const askTag = state.screenAskId ? { screenAskId: state.screenAskId } : {}
  const actions: ImApprovalCardAction[] = []
  if (q.options.length > 0 && q.multiSelect) {
    q.options.forEach((opt, idx) => {
      const checked = selected.has(opt.id)
      const baseLabel = safeOptLabel(opt.label, `#${idx + 1}`, secrets)
      actions.push({
        id: `tog_${idx}`,
        label: `${checked ? '☑' : '☐'} ${baseLabel}`,
        style: checked ? 'primary' : 'default',
        token: callbacks.issue(channel, ownerUserId, {
          targetKind: 'inline_question_toggle',
          targetKey,
          sessionId: state.sessionId,
          itemId: state.itemId,
          ...askTag,
          questionId: q.id,
          optionId: opt.id,
          actionLabel: baseLabel
        })
      })
    })
    actions.push({
      id: 'submit',
      label:
        total > 1 && state.stepIndex + 1 < total
          ? copy.nextStep(selected.size)
          : copy.submitSelected(selected.size),
      style: 'primary',
      token: callbacks.issue(channel, ownerUserId, {
        targetKind: 'inline_question_submit',
        targetKey,
        sessionId: state.sessionId,
        itemId: state.itemId,
        ...askTag,
        questionId: q.id
      })
    })
  } else if (q.options.length > 0) {
    q.options.forEach((opt, idx) => {
      const label = safeOptLabel(opt.label, `#${idx + 1}`, secrets)
      actions.push({
        id: `opt_${idx}`,
        label,
        style: idx === 0 ? 'primary' : 'default',
        token: callbacks.issue(channel, ownerUserId, {
          targetKind: 'inline_question',
          targetKey,
          sessionId: state.sessionId,
          itemId: state.itemId,
          ...askTag,
          questionId: q.id,
          optionId: opt.id,
          actionLabel: label
        })
      })
    })
  }

  if (q.options.length > 0 && q.freeTextQuestionId) {
    actions.push({
      id: 'custom_text',
      label: state.awaitingTextInput ? copy.awaitingTextBtn : copy.textReplyBtn,
      style: 'default',
      token: callbacks.issue(channel, ownerUserId, {
        targetKind: 'inline_question_text',
        targetKey,
        sessionId: state.sessionId,
        itemId: state.itemId,
        ...askTag,
        questionId: q.id
      })
    })
  }
  actions.push({
    id: 'cancel',
    label: copy.cancel,
    style: 'danger',
    token: callbacks.issue(channel, ownerUserId, {
      targetKind: 'inline_question_cancel',
      targetKey,
      sessionId: state.sessionId,
      itemId: state.itemId,
      ...askTag
    })
  })

  if (state.awaitingTextInput || q.options.length === 0) {
    lines.push('', copy.awaitingTextBody)
  } else if (q.multiSelect) {
    lines.push('', copy.multiSelectHint(selected.size))
  }
  const footerMode =
    state.awaitingTextInput || q.options.length === 0
      ? 'text'
      : q.multiSelect
        ? 'multi'
        : q.freeTextQuestionId
          ? 'singleWithText'
          : 'singleOnly'
  const baseFooter = copy.questionFooter(footerMode)
  return {
    title: copy.questionTitle(who, state.stepIndex + 1, total),
    markdown: lines.join('\n'),
    template: 'turquoise',
    footerNote: state.screenAskId ? `${baseFooter} (${state.screenAskId})` : baseFooter,
    actions
  }
}
