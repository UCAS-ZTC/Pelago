// Scrubbed Feishu Card 2.0 & Telegram inline keyboard card builders for Governance & Inline Approvals.
import type {
  AgentJournalApprovalItem,
  AgentJournalPromptOption,
  AgentJournalQuestionItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionPromptQuestions } from '../../shared/agent-session/requests/prompts/agent-session-question-answer'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import {
  buildFeishuCard20,
  type FeishuCard20Document,
  type FeishuCardButton,
  type FeishuCardTemplate
} from './feishu-card-builder'
import { sanitizeImInlineText } from './im-bridge-command-format'
import type { TelegramInlineButton } from './telegram-bot-types'

export type ImApprovalCardAction = {
  id: string
  label: string
  style: 'primary' | 'default' | 'danger'
  token: string
}

export type ImRenderedCardPayload = {
  title: string
  markdown: string
  template: FeishuCardTemplate
  footerNote?: string
  actions: readonly ImApprovalCardAction[]
}

export function renderFeishuApprovalCard(payload: ImRenderedCardPayload): FeishuCard20Document {
  const buttons: FeishuCardButton[] = payload.actions.map((act) => ({
    id: act.id,
    label: act.label,
    style: act.style,
    callbackValue: { t: act.token }
  }))
  return buildFeishuCard20({
    title: payload.title,
    markdown: payload.markdown,
    template: payload.template,
    ...(payload.footerNote ? { footerNote: payload.footerNote } : {}),
    ...(buttons.length > 0 ? { buttons } : {})
  })
}

export function renderTelegramApprovalMessage(payload: ImRenderedCardPayload): {
  text: string
  buttons: readonly (readonly TelegramInlineButton[])[]
} {
  const footer = payload.footerNote ? `\n\n${payload.footerNote}` : ''
  const text = `**${payload.title}**\n\n${payload.markdown}${footer}`
  const row: TelegramInlineButton[] = payload.actions.map((act) => ({
    text: act.label,
    callback_data: act.token
  }))
  return { text, buttons: row.length > 0 ? [row] : [] }
}

/** Selects allow/deny options preferring `reject_once`/`reject_always` before cancel fallback (keeps Codex/AGY turns alive). */
export function pickInlineApprovalOptions(options: readonly AgentJournalPromptOption[]): {
  allowOption: AgentJournalPromptOption | null
  allowAlwaysOption: AgentJournalPromptOption | null
  denyOption: AgentJournalPromptOption | null
} {
  const allowOnce =
    options.find((o) => o.intent === 'allow_once') ??
    options.find((o) => o.intent === 'allow_always') ??
    options.find((o) => !o.intent && /allow|approve|yes/i.test(o.label)) ??
    null
  const allowAlways =
    options.find((o) => o.intent === 'allow_always' && o.id !== allowOnce?.id) ?? null
  const denyOption =
    options.find((o) => o.intent === 'reject_once') ??
    options.find((o) => o.intent === 'reject_always') ??
    options.find((o) => !o.intent && /deny|reject|refuse|no\b/i.test(o.label)) ??
    null
  return { allowOption: allowOnce, allowAlwaysOption: allowAlways, denyOption }
}

function escapeCodeFenceBody(raw: string): string {
  return raw.replaceAll('```', '``\u200b`')
}

export function buildGovernanceProposalCard(input: {
  proposal: PelagoGovernanceProposalRecord
  secrets: readonly string[]
  actions?: readonly ImApprovalCardAction[]
  resolvedBanner?: string
}): ImRenderedCardPayload {
  const { proposal, secrets, resolvedBanner } = input
  const actor = sanitizeImInlineText(scrubDirectToolText(proposal.actorBotName, secrets), 64)
  const summary = sanitizeImInlineText(scrubDirectToolText(proposal.summary, secrets), 300)
  const reason = proposal.reason
    ? sanitizeImInlineText(scrubDirectToolText(proposal.reason, secrets), 280)
    : ''
  let parsedPayload: Record<string, unknown> | null = null
  try {
    const raw: unknown = JSON.parse(proposal.payloadJson)
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      parsedPayload = raw as Record<string, unknown>
    }
  } catch {
    parsedPayload = null
  }
  const isIrreversible =
    parsedPayload?.irreversible === true ||
    proposal.action === 'exec.shell' ||
    proposal.action === 'exec.mcp_tool'
  const cwdRaw = typeof parsedPayload?.cwd === 'string' ? parsedPayload.cwd.trim() : ''
  const previewRaw =
    typeof parsedPayload?.command === 'string'
      ? parsedPayload.command
      : typeof parsedPayload?.diffPreview === 'string' && parsedPayload.diffPreview.trim()
        ? parsedPayload.diffPreview
        : typeof parsedPayload?.displayPath === 'string'
          ? parsedPayload.displayPath
          : typeof parsedPayload?.argsPreview === 'string'
            ? parsedPayload.argsPreview
            : ''
  const lines = [
    `**Actor**: ${actor}`,
    `**Action**: \`${proposal.action}\``,
    `**Summary**: ${summary}`
  ]
  if (cwdRaw) {
    lines.push(`**CWD**: \`${sanitizeImInlineText(scrubDirectToolText(cwdRaw, secrets), 160)}\``)
  }
  if (isIrreversible && !resolvedBanner) {
    lines.push(
      '**⚠️ Warning**: Irreversible external/terminal action — cannot be automatically rolled back. Please double-check before approving.'
    )
  }
  if (reason) {
    lines.push(`**Reason**: ${reason}`)
  }
  if (previewRaw.trim()) {
    const scrubbedPreview = scrubDirectToolText(previewRaw.trim(), secrets)
    const truncated = scrubbedPreview.length > 800
    const cleanPreview = escapeCodeFenceBody(sliceAtCodeUnitLimit(scrubbedPreview, 800))
    const suffix = truncated
      ? `\n[TRUNCATED: +${Buffer.byteLength(scrubbedPreview.slice(800), 'utf8')} bytes omitted — inspect full request on Desktop]`
      : ''
    lines.push('', `\`\`\`\n${cleanPreview}${suffix}\n\`\`\``)
  }
  if (resolvedBanner) {
    lines.push('', `**Status**: ${resolvedBanner}`)
  }
  return {
    title: resolvedBanner
      ? `Governance Resolved · ${proposal.proposalId.slice(0, 8)}`
      : isIrreversible
        ? `⚠️ Irreversible Approval · ${proposal.proposalId.slice(0, 8)}`
        : `Governance Approval · ${proposal.proposalId.slice(0, 8)}`,
    markdown: lines.join('\n'),
    template: resolvedBanner ? 'grey' : isIrreversible ? 'red' : 'orange',
    footerNote: resolvedBanner ?? 'Tap below or review inside Pelago Desktop.',
    actions: resolvedBanner ? [] : (input.actions ?? [])
  }
}

export function buildInlineApprovalCard(input: {
  botName?: string
  item: AgentJournalApprovalItem
  secrets: readonly string[]
  actions?: readonly ImApprovalCardAction[]
  resolvedBanner?: string
}): ImRenderedCardPayload {
  const { item, secrets, resolvedBanner } = input
  const who = input.botName
    ? sanitizeImInlineText(scrubDirectToolText(input.botName, secrets), 48)
    : 'Agent'
  const tool = sanitizeImInlineText(
    scrubDirectToolText(item.displayName ?? item.toolName ?? item.title, secrets),
    96
  )
  const lines = [`**Employee**: ${who}`, `**Tool**: \`${tool}\``]
  if (item.description) {
    lines.push(
      `**Action**: ${sliceAtCodeUnitLimit(scrubDirectToolText(item.description, secrets).trim(), 400)}`
    )
  }
  if (item.blockedPath) {
    lines.push(
      `**Path**: \`${sanitizeImInlineText(scrubDirectToolText(item.blockedPath, secrets), 160)}\``
    )
  }
  if (item.detail) {
    const cleanDetail = escapeCodeFenceBody(
      sliceAtCodeUnitLimit(scrubDirectToolText(item.detail, secrets).trim(), 900)
    )
    lines.push('', `\`\`\`\n${cleanDetail}\n\`\`\``)
  }
  if (resolvedBanner) {
    lines.push('', `**Status**: ${resolvedBanner}`)
  }
  return {
    title: resolvedBanner ? `Tool Approval Resolved · ${who}` : `Tool Approval Needed · ${who}`,
    markdown: lines.join('\n'),
    template: resolvedBanner ? 'grey' : 'blue',
    footerNote: resolvedBanner ?? 'Approve or deny remotely; Desktop stays in sync.',
    actions: resolvedBanner ? [] : (input.actions ?? [])
  }
}

export function extractSingleChoiceQuestion(item: AgentJournalQuestionItem): {
  questionId: string
  promptText: string
  options: readonly AgentJournalPromptOption[]
} | null {
  const questions = agentSessionPromptQuestions(item)
  if (questions.length !== 1) {
    return null
  }
  const q = questions[0]!
  if (q.multiSelect || q.options.length === 0 || q.options.length > 4) {
    return null
  }
  return { questionId: q.id, promptText: q.question, options: q.options }
}

export function buildInlineQuestionCard(input: {
  botName?: string
  item: AgentJournalQuestionItem
  secrets: readonly string[]
  actions?: readonly ImApprovalCardAction[]
  resolvedBanner?: string
  desktopOnly?: boolean
}): ImRenderedCardPayload {
  const { item, secrets, resolvedBanner, desktopOnly } = input
  const who = input.botName
    ? sanitizeImInlineText(scrubDirectToolText(input.botName, secrets), 48)
    : 'Agent'
  const qText = sliceAtCodeUnitLimit(scrubDirectToolText(item.question, secrets).trim(), 800)
  const lines = [`**Employee**: ${who}`, '', qText]
  if (desktopOnly && !resolvedBanner) {
    lines.push('', '(This question requires detailed input in Pelago Desktop.)')
  }
  if (resolvedBanner) {
    lines.push('', `**Status**: ${resolvedBanner}`)
  }
  return {
    title: resolvedBanner ? `Question Answered · ${who}` : `Agent Question · ${who}`,
    markdown: lines.join('\n'),
    template: resolvedBanner ? 'grey' : 'turquoise',
    footerNote:
      resolvedBanner ??
      (desktopOnly ? 'Open Pelago Desktop to answer.' : 'Select an option below.'),
    actions: resolvedBanner ? [] : (input.actions ?? [])
  }
}
