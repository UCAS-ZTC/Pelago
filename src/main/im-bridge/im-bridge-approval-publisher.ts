// Card publishing & pending-prompt enumeration helpers for IM Bridge dual-approval sync.
import { approvalNoticeInWords } from './im-bridge-approval-notices'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { computeScreenAskIdForApprovalItem } from '../../shared/approvals/screen-ask-id'
export { buildExternalCliAskCard, buildExternalCliAskCardForOwner, publishExternalCliAskCards } from './im-bridge-external-cli-ask-cards'
import {
  IM_BRIDGE_CHANNELS,
  type ImBridgeChannelId,
  type ImBridgeConfigFile,
  type ImBridgeOwnerBinding
} from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import { readActionableImPrompt, type ImApprovalSyncHost } from './im-bridge-approval-executor'
import {
  buildResolvedApprovalCard,
  makeGovernanceCardForOwner,
  type ImApprovalCardSender,
  type ImApprovalCardUpdater,
  type ImApprovalDeliveryMessage
} from './im-bridge-approval-tracking'
import type { ImBridgeCallbackRegistry } from './im-bridge-callback-registry'
import { sanitizeImInlineText } from './im-bridge-command-format'
import type { ImBridgeLocale } from './im-bridge-i18n'
import {
  buildQuestionWizardState,
  renderQuestionWizardCard,
  type ImInteractivePromptStore,
  type ImQuestionWizardState
} from './im-bridge-interactive-questions'
import {
  buildInlineApprovalCard,
  pickInlineApprovalOptions,
  type ImApprovalCardAction,
  type ImRenderedCardPayload
} from './im-bridge-prompt-cards'

function safeOptionLabel(
  raw: string | undefined,
  fallback: string,
  secrets: readonly string[]
): string {
  const clean = raw ? sanitizeImInlineText(scrubDirectToolText(raw, secrets), 64) : ''
  return clean || fallback
}

const GENERIC_ALLOW_ALWAYS_RE = /^(?:always\s+allow|allow\s+always|allow_always)$/i

/** Normalizes generic external ACP "Always allow" labels to accurate session-scoped wording (W0-05). */
function safeSessionScopedAllowLabel(
  raw: string | undefined,
  locale: ImBridgeLocale | undefined,
  secrets: readonly string[]
): string {
  const sessionFallback = locale === 'zh' ? '本会话允许' : 'Allow for this session'
  const clean = safeOptionLabel(raw, sessionFallback, secrets)
  return GENERIC_ALLOW_ALWAYS_RE.test(clean) ? sessionFallback : clean
}

export function buildInlinePromptCardForOwner(input: {
  channel: ImBridgeChannelId
  ownerUserId: string
  sessionId: string
  itemId: string
  targetKey: string
  botName?: string
  item: AgentJournalRenderItem
  secrets: readonly string[]
  callbacks: ImBridgeCallbackRegistry
  suppressAlwaysAllow?: boolean
  locale?: ImBridgeLocale
}): ImRenderedCardPayload | null {
  const { channel, ownerUserId, sessionId, itemId, targetKey, botName, item, secrets, callbacks } =
    input
  if (item.body.kind === 'approval') {
    const screenAskId = computeScreenAskIdForApprovalItem(sessionId, item.body)
    const { allowOption, allowAlwaysOption, denyOption } = pickInlineApprovalOptions(
      item.body.options
    )
    const actions: ImApprovalCardAction[] = []
    const base = { targetKind: 'inline_approval' as const, targetKey, sessionId, itemId, screenAskId }
    if (allowOption) {
      const label = safeOptionLabel(allowOption.label, 'Allow', secrets)
      actions.push({ id: 'allow', label, style: 'primary', token: callbacks.issue(channel, ownerUserId, { ...base, optionId: allowOption.id, actionLabel: label }) })
    }
    if (allowAlwaysOption && !input.suppressAlwaysAllow) {
      const label = safeSessionScopedAllowLabel(allowAlwaysOption.label, input.locale, secrets)
      actions.push({ id: 'allow_always', label, style: 'default', token: callbacks.issue(channel, ownerUserId, { ...base, optionId: allowAlwaysOption.id, actionLabel: label }) })
    }
    const denyLabel = safeOptionLabel(denyOption?.label, 'Deny', secrets)
    actions.push({ id: 'deny', label: denyLabel, style: 'danger', token: callbacks.issue(channel, ownerUserId, { ...base, ...(denyOption ? { optionId: denyOption.id } : { fallbackCancel: true }), actionLabel: denyLabel }) })
    const card = buildInlineApprovalCard({ botName, item: item.body, secrets, actions })
    return { ...card, footerNote: `${card.footerNote} (${screenAskId})` }
  }
  if (item.body.kind === 'question') {
    const wizardState = buildQuestionWizardState({ sessionId, itemId, botName, item: item.body, secrets })
    return renderQuestionWizardCard({
      state: wizardState, channel, ownerUserId, targetKey, secrets, callbacks, locale: input.locale
    })
  }
  return null
}

export function eligibleImApprovalChannels(
  config: ImBridgeConfigFile,
  toggle: 'governanceApprovals' | 'inlineToolApprovals',
  onlyChannel?: ImBridgeChannelId
): { channel: ImBridgeChannelId; owner: ImBridgeOwnerBinding }[] {
  const out: { channel: ImBridgeChannelId; owner: ImBridgeOwnerBinding }[] = []
  for (const ch of IM_BRIDGE_CHANNELS) {
    if (onlyChannel && ch !== onlyChannel) {
      continue
    }
    const cfg = config[ch]
    if (cfg.enabled && cfg.pairedOwner && cfg.pushSubscriptions[toggle]) {
      out.push({ channel: ch, owner: cfg.pairedOwner })
    }
  }
  return out
}

async function deliverIfStillLive(input: {
  channel: ImBridgeChannelId
  dmChatId: string
  card: ImRenderedCardPayload
  targetKey: string
  staleBanner: string
  callbacks: ImBridgeCallbackRegistry
  sendApprovalCard: ImApprovalCardSender
  updateApprovalCard: ImApprovalCardUpdater
  isChannelStillValid: (channel: ImBridgeChannelId) => boolean
  isTargetStillLive: () => boolean
  onDelivered: (card: ImRenderedCardPayload, msg: ImApprovalDeliveryMessage) => void
}): Promise<boolean> {
  const msgId = await input
    .sendApprovalCard({ channel: input.channel, dmChatId: input.dmChatId, card: input.card })
    .catch(() => null)
  if (!msgId) {
    return false
  }
  if (!input.isChannelStillValid(input.channel) || !input.isTargetStillLive()) {
    input.callbacks.invalidateTarget(input.targetKey)
    if (input.isChannelStillValid(input.channel)) {
      void input
        .updateApprovalCard({
          channel: input.channel,
          dmChatId: input.dmChatId,
          messageId: msgId,
          card: buildResolvedApprovalCard(input.card, input.staleBanner)
        })
        .catch(() => undefined)
    }
    return false
  }
  input.onDelivered(input.card, {
    channel: input.channel,
    dmChatId: input.dmChatId,
    messageId: msgId
  })
  return true
}

export async function publishGovernanceProposalCards(input: {
  proposal: PelagoGovernanceProposalRecord
  config: ImBridgeConfigFile
  onlyChannel?: ImBridgeChannelId
  secrets: readonly string[]
  targetKey: string
  callbacks: ImBridgeCallbackRegistry
  sendApprovalCard: ImApprovalCardSender
  updateApprovalCard: ImApprovalCardUpdater
  isChannelStillValid: (channel: ImBridgeChannelId) => boolean
  isTargetStillLive: () => boolean
  onDelivered: (card: ImRenderedCardPayload, msg: ImApprovalDeliveryMessage) => void
  locale?: ImBridgeLocale
}): Promise<number> {
  const targets = eligibleImApprovalChannels(input.config, 'governanceApprovals', input.onlyChannel)
  let sentCount = 0
  for (const { channel, owner } of targets) {
    if (!input.isChannelStillValid(channel) || !input.isTargetStillLive()) {
      continue
    }
    const card = makeGovernanceCardForOwner({
      proposal: input.proposal,
      channel,
      ownerUserId: owner.ownerUserId,
      targetKey: input.targetKey,
      secrets: input.secrets,
      callbacks: input.callbacks,
      locale: input.locale
    })
    if (
      await deliverIfStillLive({
        ...input,
        channel,
        dmChatId: owner.dmChatId,
        card,
        staleBanner: approvalNoticeInWords('Approval no longer pending.', input.locale)
      })
    ) {
      sentCount += 1
    }
  }
  return sentCount
}

export async function publishInlinePromptCards(input: {
  host: ImApprovalSyncHost
  sessionId: string
  itemId: string
  config: ImBridgeConfigFile
  onlyChannel?: ImBridgeChannelId
  secrets: readonly string[]
  botName?: string
  suppressAlwaysAllow?: boolean
  targetKey: string
  callbacks: ImBridgeCallbackRegistry
  sendApprovalCard: ImApprovalCardSender
  updateApprovalCard: ImApprovalCardUpdater
  isChannelStillValid: (channel: ImBridgeChannelId) => boolean
  isTargetStillLive: () => boolean
  onDelivered: (card: ImRenderedCardPayload, msg: ImApprovalDeliveryMessage) => void
  interactivePrompts?: ImInteractivePromptStore
  locale?: ImBridgeLocale
}): Promise<number> {
  const targets = eligibleImApprovalChannels(input.config, 'inlineToolApprovals', input.onlyChannel)
  if (targets.length === 0) {
    return 0
  }
  const item = await readActionableImPrompt(input.host, input.sessionId, input.itemId)
  if (
    !item ||
    (item.body.kind !== 'approval' && item.body.kind !== 'question') ||
    item.body.resolution.state !== 'pending'
  ) {
    return 0
  }
  const wizardTemplate: ImQuestionWizardState | null =
    item.body.kind === 'question'
      ? buildQuestionWizardState({
          sessionId: input.sessionId, itemId: input.itemId, botName: input.botName, item: item.body, secrets: input.secrets
        })
      : null
  let sentCount = 0
  for (const { channel, owner } of targets) {
    if (!input.isChannelStillValid(channel) || !input.isTargetStillLive()) {
      continue
    }
    const card = buildInlinePromptCardForOwner({
      channel, ownerUserId: owner.ownerUserId, sessionId: input.sessionId, itemId: input.itemId,
      targetKey: input.targetKey, botName: input.botName, item, secrets: input.secrets,
      callbacks: input.callbacks, suppressAlwaysAllow: input.suppressAlwaysAllow, locale: input.locale
    })
    let deliveredMsgId: string | null = null
    if (
      card &&
      (await deliverIfStillLive({
        ...input, channel, dmChatId: owner.dmChatId, card, staleBanner: approvalNoticeInWords('Already resolved in Pelago Desktop.', input.locale),
        onDelivered: (c, msg) => {
          deliveredMsgId = msg.messageId
          input.onDelivered(c, msg)
        }
      }))
    ) {
      if (wizardTemplate && input.interactivePrompts && deliveredMsgId) {
        await input.interactivePrompts.save({
          targetKey: input.targetKey, channel, dmChatId: owner.dmChatId, ownerUserId: owner.ownerUserId,
          state: { ...wizardTemplate, answers: {} }, cardMessageId: deliveredMsgId
        })
      }
      sentCount += 1
    }
  }
  return sentCount
}
