// Scrubbed Feishu Card 2.0 & Telegram cards + 409 anti-race execution for external CLI PreToolUse gates.
import { isScreenAskConflictError } from '../../shared/approvals/screen-ask-id'
import type {
  ExternalCliAskLifecycleEvent,
  ExternalCliAskResolutionDecision,
  UnifiedApprovalAsk
} from '../../shared/approvals/unified-approval-ask'
import {
  IM_BRIDGE_CHANNELS,
  type ImBridgeChannelId,
  type ImBridgeConfigFile
} from '../../shared/im-bridge/im-bridge-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { ImCallbackTapOutcome, ImMarkResolvedOptions } from './im-bridge-approval-executor'
import {
  buildResolvedApprovalCard,
  type ImApprovalCardSender,
  type ImApprovalCardUpdater,
  type ImApprovalDeliveryMessage
} from './im-bridge-approval-tracking'
import type { ImBridgeCallbackRegistry, StoredImCallbackEntry } from './im-bridge-callback-registry'
import { sanitizeImInlineText } from './im-bridge-command-format'
import { imExternalCliCopy } from './im-bridge-external-cli-i18n'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'
import type { ImApprovalCardAction, ImRenderedCardPayload } from './im-bridge-prompt-cards'

export type ExternalCliAskResolver = (input: {
  askId: string
  decision: ExternalCliAskResolutionDecision
  expectedScreenAskId?: string
  reason?: string
  resolvedBy?: string
}) =>
  | { ask: UnifiedApprovalAsk; decision: ExternalCliAskResolutionDecision }
  | Promise<{ ask: UnifiedApprovalAsk; decision: ExternalCliAskResolutionDecision }>

function escapeCodeFence(raw: string): string {
  return raw.replaceAll('```', '``\u200b`')
}

export function buildExternalCliAskCard(input: {
  ask: UnifiedApprovalAsk
  secrets: readonly string[]
  actions?: readonly ImApprovalCardAction[]
  resolvedBanner?: string
  locale?: ImBridgeLocale
}): ImRenderedCardPayload {
  const { ask, secrets, resolvedBanner } = input
  const copy = imCopy(input.locale)
  const cliCopy = imExternalCliCopy(input.locale)
  const agentLabel = sanitizeImInlineText(String(ask.agent ?? 'cli').toUpperCase(), 24)
  const actor = ask.botName
    ? `${sanitizeImInlineText(scrubDirectToolText(ask.botName, secrets), 48)} (${agentLabel})`
    : agentLabel
  const tool = sanitizeImInlineText(scrubDirectToolText(ask.toolName, secrets), 96)
  const lines = [
    `**${copy.actor}**: ${actor}`,
    `**${copy.action}**: \`${tool}\``,
    `**${cliCopy.askIdLabel}**: \`${ask.screenAskId}\``
  ]
  if (ask.failPolicy === 'fail-closed') {
    lines.push(`**${cliCopy.policyLabel}**: \`fail-closed\``)
  }
  const preview = (ask.command ?? ask.detail ?? ask.argsPreview ?? '').trim()
  if (preview) {
    const scrubbed = scrubDirectToolText(preview, secrets)
    const clean = escapeCodeFence(sliceAtCodeUnitLimit(scrubbed, 800))
    lines.push('', `\`\`\`\n${clean}\n\`\`\``)
  }
  if (resolvedBanner) {
    lines.push('', `**${copy.status}**: ${resolvedBanner}`)
  }
  return {
    title: cliCopy.cliAskTitle(agentLabel, Boolean(resolvedBanner)),
    markdown: lines.join('\n'),
    template: resolvedBanner ? 'grey' : ask.failPolicy === 'fail-closed' ? 'orange' : 'blue',
    footerNote: resolvedBanner ?? `${copy.defaultGovFooter} (${ask.screenAskId})`,
    actions: resolvedBanner ? [] : (input.actions ?? [])
  }
}

export function buildExternalCliAskCardForOwner(input: {
  ask: UnifiedApprovalAsk
  channel: ImBridgeChannelId
  ownerUserId: string
  targetKey: string
  secrets: readonly string[]
  callbacks: ImBridgeCallbackRegistry
  locale?: ImBridgeLocale
}): ImRenderedCardPayload {
  const copy = imCopy(input.locale)
  const actions: ImApprovalCardAction[] = [
    {
      id: 'allow',
      label: copy.approve,
      style: 'primary',
      token: input.callbacks.issue(input.channel, input.ownerUserId, {
        targetKind: 'external_cli_ask',
        targetKey: input.targetKey,
        askId: input.ask.askId,
        screenAskId: input.ask.screenAskId,
        decision: 'allow',
        actionLabel: copy.approve
      })
    },
    {
      id: 'deny',
      label: copy.reject,
      style: 'danger',
      token: input.callbacks.issue(input.channel, input.ownerUserId, {
        targetKind: 'external_cli_ask',
        targetKey: input.targetKey,
        askId: input.ask.askId,
        screenAskId: input.ask.screenAskId,
        decision: 'deny',
        actionLabel: copy.reject
      })
    }
  ]
  return buildExternalCliAskCard({
    ask: input.ask,
    secrets: input.secrets,
    actions,
    locale: input.locale
  })
}

export async function publishExternalCliAskCards(input: {
  ask: UnifiedApprovalAsk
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
  const targets: { channel: ImBridgeChannelId; owner: { ownerUserId: string; dmChatId: string } }[] = []
  for (const ch of IM_BRIDGE_CHANNELS) {
    if (input.onlyChannel && ch !== input.onlyChannel) {
      continue
    }
    const cfg = input.config[ch]
    if (cfg.enabled && cfg.pairedOwner && cfg.pushSubscriptions.inlineToolApprovals) {
      targets.push({ channel: ch, owner: cfg.pairedOwner })
    }
  }
  let sentCount = 0
  for (const { channel, owner } of targets) {
    if (!input.isChannelStillValid(channel) || !input.isTargetStillLive()) {
      continue
    }
    const card = buildExternalCliAskCardForOwner({
      ask: input.ask,
      channel,
      ownerUserId: owner.ownerUserId,
      targetKey: input.targetKey,
      secrets: input.secrets,
      callbacks: input.callbacks,
      locale: input.locale
    })
    const msgId = await input
      .sendApprovalCard({ channel, dmChatId: owner.dmChatId, card })
      .catch(() => null)
    if (!msgId) {
      continue
    }
    if (!input.isChannelStillValid(channel) || !input.isTargetStillLive()) {
      input.callbacks.invalidateTarget(input.targetKey)
      if (input.isChannelStillValid(channel)) {
        const cliCopy = imExternalCliCopy(input.locale)
        void input
          .updateApprovalCard({
            channel,
            dmChatId: owner.dmChatId,
            messageId: msgId,
            card: buildResolvedApprovalCard(card, cliCopy.cliAskNoLongerPending)
          })
          .catch(() => undefined)
      }
      continue
    }
    input.onDelivered(card, { channel, dmChatId: owner.dmChatId, messageId: msgId })
    sentCount += 1
  }
  return sentCount
}

export function formatExternalCliAskClosedBanner(
  ev: Extract<ExternalCliAskLifecycleEvent, { kind: 'resolved' | 'expired' }>,
  locale?: ImBridgeLocale
): string {
  const cliCopy = imExternalCliCopy(locale)
  if (ev.kind === 'resolved') {
    return ev.decision === 'allow'
      ? cliCopy.cliAskAllowedBy(ev.resolvedBy)
      : cliCopy.cliAskDeniedBy(ev.resolvedBy)
  }
  return ev.outcome === 'denied_fail_closed' ? cliCopy.cliAskExpiredFailClosed : cliCopy.cliAskExpired
}

export async function executeExternalCliAskCallback(input: {
  entry: Extract<StoredImCallbackEntry, { targetKind: 'external_cli_ask' }>
  originMessageId?: string
  resolveExternalCliAsk?: ExternalCliAskResolver
  markResolved: (
    targetKey: string,
    banner: string,
    opts?: ImMarkResolvedOptions
  ) => Promise<ImRenderedCardPayload | undefined>
  locale?: ImBridgeLocale
}): Promise<ImCallbackTapOutcome> {
  const { entry, resolveExternalCliAsk, markResolved } = input
  const copy = imCopy(input.locale)
  const cliCopy = imExternalCliCopy(input.locale)
  const resolveOpts: ImMarkResolvedOptions = {
    originChannel: entry.channel,
    ...(input.originMessageId ? { originMessageId: input.originMessageId } : {}),
    backgroundCrossChannel: entry.channel === 'feishu'
  }
  if (!resolveExternalCliAsk) {
    return { ok: false, toastType: 'error', toastText: cliCopy.cliAskResolverInactive }
  }
  try {
    await resolveExternalCliAsk({
      askId: entry.askId,
      decision: entry.decision,
      expectedScreenAskId: entry.screenAskId,
      resolvedBy: `im-bridge:${entry.channel}`
    })
    const banner =
      entry.decision === 'allow'
        ? cliCopy.cliAskAllowedVia(entry.channel)
        : cliCopy.cliAskDeniedVia(entry.channel)
    const updated = await markResolved(entry.targetKey, banner, resolveOpts)
    return { ok: true, toastType: 'success', toastText: banner, updatedCard: updated }
  } catch (error) {
    if (isScreenAskConflictError(error)) {
      const updated = await markResolved(entry.targetKey, copy.stalePromptConflict409, resolveOpts)
      return {
        ok: false,
        toastType: 'warning',
        toastText: copy.stalePromptConflict409,
        updatedCard: updated
      }
    }
    const msg = error instanceof Error ? error.message : cliCopy.slashApprovalFailed
    const updated = await markResolved(entry.targetKey, msg, resolveOpts)
    return { ok: false, toastType: 'info', toastText: msg.slice(0, 140), updatedCard: updated }
  }
}
