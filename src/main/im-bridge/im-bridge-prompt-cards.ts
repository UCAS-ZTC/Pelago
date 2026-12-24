// Scrubbed Feishu Card 2.0 & Telegram inline keyboard card builders for Governance & Inline Approvals.
import type {
  AgentJournalApprovalItem,
  AgentJournalPromptOption,
  AgentJournalQuestionItem
} from '../../shared/agent-session/journal/agent-session-journal-types'
import { agentSessionPromptQuestions } from '../../shared/agent-session/requests/prompts/agent-session-question-answer'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import {
  isPelagoIrreversibleGovernanceAction,
  type PelagoGovernanceProposalRecord
} from '../../shared/ztc-bots/pelago-governance-contract'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import {
  buildFeishuCard20,
  type FeishuCard20Document,
  type FeishuCardButton,
  type FeishuCardTemplate
} from './feishu-card-builder'
import { sanitizeImInlineText } from './im-bridge-command-format'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'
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
  if (payload.actions.length === 0) {
    return { text, buttons: [] }
  }
  if (payload.actions.length <= 3) {
    return {
      text,
      buttons: [payload.actions.map((act) => ({ text: act.label, callback_data: act.token }))]
    }
  }
  const rows: TelegramInlineButton[][] = []
  const optionActs = payload.actions.filter((a) => a.id.startsWith('opt_') || a.id.startsWith('tog_'))
  const controlActs = payload.actions.filter(
    (a) => !a.id.startsWith('opt_') && !a.id.startsWith('tog_')
  )
  for (let i = 0; i < optionActs.length; i += 2) {
    rows.push(
      optionActs.slice(i, i + 2).map((act) => ({ text: act.label, callback_data: act.token }))
    )
  }
  if (controlActs.length > 0) {
    for (let i = 0; i < controlActs.length; i += 3) {
      rows.push(
        controlActs.slice(i, i + 3).map((act) => ({ text: act.label, callback_data: act.token }))
      )
    }
  }
  return { text, buttons: rows }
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
  desktopOnly?: boolean
  awaitingRetryNote?: boolean
  isHumanApproval?: boolean
  locale?: ImBridgeLocale
}): ImRenderedCardPayload {
  const { proposal, secrets, resolvedBanner, desktopOnly, awaitingRetryNote } = input
  const copy = imCopy(input.locale)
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
  const str = (key: string) =>
    typeof parsedPayload?.[key] === 'string' ? (parsedPayload[key] as string).trim() : ''
  const isIrreversible =
    parsedPayload?.irreversible === true || isPelagoIrreversibleGovernanceAction(proposal.action)
  const isHumanApproval =
    input.isHumanApproval ??
    (proposal.action === 'pipeline.gate_approval' && str('pausedReason') !== 'gate_escalated')
  const cwdRaw = str('cwd')
  const runIdRaw = str('runId')
  const vaultMethod = str('httpMethod')
  const vaultLabel = str('vaultEntryLabel')
  const previewRaw =
    str('command') ||
    (proposal.action === 'pipeline.gate_approval' ? str('prompt') : '') ||
    (proposal.action === 'exec.browser_action' && str('argsPreview')) ||
    (proposal.action === 'exec.a2a_invoke' && (str('diffPreview') || str('argsPreview'))) ||
    (proposal.action === 'exec.vault_proxy' && str('argsPreview')) ||
    (proposal.action === 'exec.vault_proxy' && str('url')
      ? `${vaultMethod || 'GET'} ${str('url')}${vaultLabel ? ` [${vaultLabel}]` : ''}`
      : '') ||
    str('url') ||
    str('query') ||
    str('diffPreview') ||
    str('displayPath') ||
    str('argsPreview')
  const lines = [
    `**${copy.actor}**: ${actor}`,
    `**${copy.action}**: \`${proposal.action}\``,
    `**${copy.summary}**: ${summary}`
  ]
  if (runIdRaw) {
    lines.push(`**${copy.pipelineRun}**: \`${sanitizeImInlineText(scrubDirectToolText(runIdRaw, secrets), 64)}\``)
  }
  if (cwdRaw) {
    lines.push(`**${copy.cwd}**: \`${sanitizeImInlineText(scrubDirectToolText(cwdRaw, secrets), 160)}\``)
  }
  const domainRaw = str('domain')
  if (proposal.action === 'exec.a2a_invoke' && domainRaw) {
    lines.push(`**Host**: \`${sanitizeImInlineText(scrubDirectToolText(domainRaw, secrets), 160)}\``)
  }
  if (isIrreversible && !resolvedBanner) {
    lines.push(copy.irreversibleWarning)
  }
  if (reason) {
    lines.push(`**${copy.reason}**: ${reason}`)
  }
  if (previewRaw.trim()) {
    const scrubbedPreview = scrubDirectToolText(previewRaw.trim(), secrets)
    const truncated = scrubbedPreview.length > 800
    const sliced = sliceAtCodeUnitLimit(scrubbedPreview, 800)
    const cleanPreview = escapeCodeFenceBody(sliced)
    const suffix = truncated
      ? `\n[TRUNCATED: +${Buffer.byteLength(scrubbedPreview.slice(sliced.length), 'utf8')} bytes omitted]`
      : ''
    lines.push('', `\`\`\`\n${cleanPreview}${suffix}\n\`\`\``)
  }
  if (desktopOnly && !resolvedBanner) {
    lines.push('', copy.desktopRequired)
  }
  if (awaitingRetryNote && !resolvedBanner) {
    lines.push('', copy.awaitingNoteBody(isHumanApproval))
  }
  if (resolvedBanner) {
    lines.push('', `**${copy.status}**: ${resolvedBanner}`)
  }
  const titleKind = resolvedBanner
    ? 'resolved'
    : desktopOnly
      ? 'desktop'
      : isIrreversible
        ? 'irreversible'
        : 'normal'
  return {
    title: copy.govTitle(proposal.proposalId.slice(0, 8), titleKind),
    markdown: lines.join('\n'),
    template: resolvedBanner ? 'grey' : isIrreversible ? 'red' : 'orange',
    footerNote:
      resolvedBanner ??
      (desktopOnly
        ? copy.desktopRequiredFooter
        : awaitingRetryNote
          ? copy.awaitingNoteFooter
          : copy.defaultGovFooter),
    actions: resolvedBanner || desktopOnly ? [] : (input.actions ?? [])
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
