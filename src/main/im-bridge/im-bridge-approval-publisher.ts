// Card publishing & pending-prompt enumeration helpers for IM Bridge dual-approval sync.
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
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
import {
  buildInlineApprovalCard,
  buildInlineQuestionCard,
  extractSingleChoiceQuestion,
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
}): ImRenderedCardPayload | null {
  const { channel, ownerUserId, sessionId, itemId, targetKey, botName, item, secrets, callbacks } =
    input
  if (item.body.kind === 'approval') {
    const { allowOption, allowAlwaysOption, denyOption } = pickInlineApprovalOptions(
      item.body.options
    )
    const actions: ImApprovalCardAction[] = []
    if (allowOption) {
      const label = safeOptionLabel(allowOption.label, 'Allow', secrets)
      actions.push({
        id: 'allow',
        label,
        style: 'primary',
        token: callbacks.issue(channel, ownerUserId, {
          targetKind: 'inline_approval',
          targetKey,
          sessionId,
          itemId,
          optionId: allowOption.id,
          actionLabel: label
        })
      })
    }
    if (allowAlwaysOption && !input.suppressAlwaysAllow) {
      const label = safeOptionLabel(allowAlwaysOption.label, 'Always Allow', secrets)
      actions.push({
        id: 'allow_always',
        label,
        style: 'default',
        token: callbacks.issue(channel, ownerUserId, {
          targetKind: 'inline_approval',
          targetKey,
          sessionId,
          itemId,
          optionId: allowAlwaysOption.id,
          actionLabel: label
        })
      })
    }
    const denyLabel = safeOptionLabel(denyOption?.label, 'Deny', secrets)
    actions.push({
      id: 'deny',
      label: denyLabel,
      style: 'danger',
      token: callbacks.issue(channel, ownerUserId, {
        targetKind: 'inline_approval',
        targetKey,
        sessionId,
        itemId,
        ...(denyOption ? { optionId: denyOption.id } : { fallbackCancel: true }),
        actionLabel: denyLabel
      })
    })
    return buildInlineApprovalCard({ botName, item: item.body, secrets, actions })
  }
  if (item.body.kind === 'question') {
    const single = extractSingleChoiceQuestion(item.body)
    const actions: ImApprovalCardAction[] = single
      ? single.options.map((opt, idx) => {
          const label = safeOptionLabel(opt.label, `Option ${idx + 1}`, secrets)
          return {
            id: `opt_${idx}`,
            label,
            style: idx === 0 ? 'primary' : 'default',
            token: callbacks.issue(channel, ownerUserId, {
              targetKind: 'inline_question',
              targetKey,
              sessionId,
              itemId,
              questionId: single.questionId,
              optionId: opt.id,
              actionLabel: label
            })
          }
        })
      : []
    return buildInlineQuestionCard({
      botName,
      item: item.body,
      secrets,
      actions,
      desktopOnly: !single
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
      callbacks: input.callbacks
    })
    if (
      await deliverIfStillLive({
        ...input,
        channel,
        dmChatId: owner.dmChatId,
        card,
        staleBanner: 'Approval no longer pending.'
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
  let sentCount = 0
  for (const { channel, owner } of targets) {
    if (!input.isChannelStillValid(channel) || !input.isTargetStillLive()) {
      continue
    }
    const card = buildInlinePromptCardForOwner({
      channel,
      ownerUserId: owner.ownerUserId,
      sessionId: input.sessionId,
      itemId: input.itemId,
      targetKey: input.targetKey,
      botName: input.botName,
      item,
      secrets: input.secrets,
      callbacks: input.callbacks,
      suppressAlwaysAllow: input.suppressAlwaysAllow
    })
    if (
      card &&
      (await deliverIfStillLive({
        ...input,
        channel,
        dmChatId: owner.dmChatId,
        card,
        staleBanner: 'Already resolved in Pelago Desktop.'
      }))
    ) {
      sentCount += 1
    }
  }
  return sentCount
}
