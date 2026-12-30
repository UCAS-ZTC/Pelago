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
import { memoryNotesOf } from '../../shared/ztc-bots/pelago-memory-notes'
import {
  pelagoApprovalRequestKind,
  pelagoExternalReadGrant,
  pelagoSensitiveReadPath
} from '../../shared/ztc-bots/pelago-approval-request-kind'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { ImApprovalCardAction, ImRenderedCardPayload } from './im-bridge-card-renderers'
import { sanitizeImInlineText } from './im-bridge-command-format'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'
import { imSensitiveReadCopy } from './im-bridge-sensitive-read-copy'

export {
  renderFeishuApprovalCard,
  renderTelegramApprovalMessage,
  type ImApprovalCardAction,
  type ImRenderedCardPayload
} from './im-bridge-card-renderers'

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
  const requestKind = pelagoApprovalRequestKind(proposal)
  const sensitiveRead = requestKind === 'sensitive_read' ? imSensitiveReadCopy(input.locale) : null
  const externalGrant = requestKind === 'external_read' ? pelagoExternalReadGrant(proposal) : null
  const externalSummary = externalGrant
    ? input.locale === 'zh-Hant'
      ? externalGrant.kind === 'file'
        ? `\u67e5\u770b\u6a94\u6848 ${externalGrant.path} \u7684\u5167\u5bb9\uff08\u53ea\u770b\u4e0d\u6539\uff09\uff0c\u672c\u6b21\u5c0d\u8a71\u5167\u4e0d\u518d\u554f\u3002`
        : `\u67e5\u770b ${externalGrant.path} \u88e1\u7684\u5167\u5bb9\uff08\u53ea\u770b\u4e0d\u6539\uff09\uff0c\u672c\u6b21\u5c0d\u8a71\u5167\u4e0d\u518d\u554f\u3002`
      : input.locale === 'en'
        ? externalGrant.kind === 'file'
          ? `View file ${externalGrant.path} (read-only), and won't ask again in this chat.`
          : `View contents of ${externalGrant.path} (read-only), and won't ask again in this chat.`
        : externalGrant.kind === 'file'
          ? `\u770b\u6587\u4ef6 ${externalGrant.path} \u7684\u5185\u5bb9\uff08\u53ea\u770b\u4e0d\u6539\uff09\uff0c\u672c\u6b21\u5bf9\u8bdd\u5185\u4e0d\u518d\u95ee\u3002`
          : `\u770b ${externalGrant.path} \u91cc\u7684\u5185\u5bb9\uff08\u53ea\u770b\u4e0d\u6539\uff09\uff0c\u672c\u6b21\u5bf9\u8bdd\u5185\u4e0d\u518d\u95ee\u3002`
    : null
  // The stored reason of a protected read is fixed English; its warning line says the same.
  const reason = proposal.reason && !sensitiveRead && !externalGrant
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
  const summary = sanitizeImInlineText(
    scrubDirectToolText(
      sensitiveRead?.summary(pelagoSensitiveReadPath(proposal)) ??
        externalSummary ??
        // Why, in the employee's own words; the command itself stands below.
        (str('purpose') || proposal.summary),
      secrets
    ),
    300
  )
  const isIrreversible =
    !externalGrant &&
    (parsedPayload?.irreversible === true || isPelagoIrreversibleGovernanceAction(proposal.action))
  const isHumanApproval =
    input.isHumanApproval ??
    (proposal.action === 'pipeline.gate_approval' && str('pausedReason') !== 'gate_escalated')
  const cwdRaw = str('cwd')
  const runIdRaw = str('runId')
  const vaultMethod = str('httpMethod')
  const vaultLabel = str('vaultEntryLabel')
  const notesRaw = memoryNotesOf(parsedPayload)
    .map((note, index) => `${index + 1}. ${note.text}`)
    .join('\n')
  const previewRaw =
    notesRaw ||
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
    `**${copy.action}**: ${sensitiveRead?.action ?? `\`${proposal.action}\``}`,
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
    lines.push(sensitiveRead?.warning ?? copy.irreversibleWarning)
  }
  if (reason) {
    lines.push(`**${copy.reason}**: ${reason}`)
  }
  if (previewRaw.trim()) {
    const scrubbedPreview = scrubDirectToolText(previewRaw.trim(), secrets)
    // Every note on a memory sheet is part of the answer, so more of it is shown.
    const limit = notesRaw ? 2400 : 800
    const truncated = scrubbedPreview.length > limit
    const sliced = sliceAtCodeUnitLimit(scrubbedPreview, limit)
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
