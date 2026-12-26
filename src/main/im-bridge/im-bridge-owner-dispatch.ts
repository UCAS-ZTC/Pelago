// Inbound owner message orchestration, `notify_im` delivery & public snapshot builder.
import { IM_BRIDGE_CHANNELS, type ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import {
  defaultImChannelAdapterRegistry,
  type ImChannelAdapterRegistry
} from './im-bridge-adapter-registry'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { ZtcEventEnvelope } from '../../shared/ztc-events/ztc-event-types'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { ImBridgeApprovalSync } from './im-bridge-approval-sync'
import type { ImBridgeChannelTransports } from './im-bridge-channel-transports'
import type { ImBridgeChatRouter } from './im-bridge-chat-router'
import { sanitizeImInlineText } from './im-bridge-command-format'
import type { ImBridgeCommandRouter } from './im-bridge-command-router'
import type { ImBridgeConfigStore } from './im-bridge-config-store'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'
import {
  IM_CAPTION_ATTACHMENT_IGNORED_NOTICE,
  IM_UNSUPPORTED_ATTACHMENT_NOTICE,
  type ImInboundMessage
} from './im-bridge-inbound-types'
import type { FeishuTopicSessionRouter } from './feishu-topic-isolation'
import type { BlockedRingBuffer } from './im-bridge-blocked-ring-buffer'
import { preflightInboundImMessage } from './im-bridge-owner-preflight'
import type { TelegramGroupContinueGuard } from './telegram-group-guard'
import { preprocessInboundImVoice } from './im-bridge-voice-dispatch'
import type { ImVoiceTranscribeInput, ImVoiceTranscribeResult } from './im-bridge-voice-transcription'
export { buildImBridgeSnapshot } from './im-bridge-snapshot'

export async function dispatchInboundImMessage(
  deps: {
    configStore: ImBridgeConfigStore
    commandRouter: ImBridgeCommandRouter
    chatRouter: ImBridgeChatRouter
    approvalSync?: ImBridgeApprovalSync
    transports: ImBridgeChannelTransports
    notifyChanged: () => void
    getLocale?: () => ImBridgeLocale
    blockedSenders?: BlockedRingBuffer
    topicRouter?: FeishuTopicSessionRouter
    telegramGroupGuard?: TelegramGroupContinueGuard
    onApprovedDmChat?: (channel: ImBridgeChannelId, dmChatId: string, senderUserId: string) => void
    transcribeVoice?: (input: ImVoiceTranscribeInput) => Promise<ImVoiceTranscribeResult>
  },
  msg: ImInboundMessage
): Promise<void> {
  if (!msg.unsupportedAttachment && !(msg.attachments && msg.attachments.length > 0)) {
    const pairResult = await deps.commandRouter.tryHandlePairingCommand(msg)
    if (pairResult) {
      deps.chatRouter.invalidateChannel?.(msg.channel)
      deps.notifyChanged()
      await deps.transports
        .sendTextOrMarkdown({
          channel: msg.channel,
          dmChatId: msg.chatId,
          replyToMessageId: msg.messageId,
          text: pairResult.replyText,
          markdown: pairResult.markdown
        })
        .catch(() => undefined)
      return
    }
  }
  const { config } = await deps.configStore.readConfig().catch(() => ({ config: null }))
  if (!config) {
    return
  }
  const chCfg = config[msg.channel]
  const auth = await preflightInboundImMessage({
    config, msg, transports: deps.transports, blockedSenders: deps.blockedSenders,
    topicRouter: deps.topicRouter, telegramGroupGuard: deps.telegramGroupGuard,
    onApprovedDmChat: deps.onApprovedDmChat, notifyChanged: deps.notifyChanged
  })
  if (!auth) { return }
  const { allowlist, replyChatId, replyInThread, effectiveOwner, normalizedMsg, onFeishuThreadCreated, onTelegramReplySent } = auth
  const replyExtra = { replyInThread, onFeishuThreadCreated, onTelegramReplySent }
  const voiceOutcome = await preprocessInboundImVoice(
    {
      transports: deps.transports,
      voiceConfig: config.voice,
      dmChatId: replyChatId,
      locale: deps.getLocale?.() ?? 'en',
      collectSecrets: () => collectMergedImSecrets(deps.configStore),
      transcribeVoice: deps.transcribeVoice
    },
    normalizedMsg
  )
  if (voiceOutcome.kind === 'handled') {
    return
  }
  const effectiveMsg = voiceOutcome.msg
  const hasSupportedAttachments = Boolean(
    effectiveMsg.attachments && effectiveMsg.attachments.length > 0
  )
  if (effectiveMsg.unsupportedAttachment) {
    const hasForwardableContent = effectiveMsg.text.trim().length > 0 || hasSupportedAttachments
    const explicitLocale = deps.getLocale?.()
    const localizedNotice = explicitLocale
      ? hasForwardableContent
        ? imCopy(explicitLocale).captionAttachmentIgnoredNotice
        : imCopy(explicitLocale).unsupportedAttachmentNotice
      : hasForwardableContent
        ? IM_CAPTION_ATTACHMENT_IGNORED_NOTICE
        : IM_UNSUPPORTED_ATTACHMENT_NOTICE
    await deps.transports.sendTextOrMarkdown({ channel: effectiveMsg.channel, dmChatId: replyChatId, replyToMessageId: effectiveMsg.messageId, ...replyExtra, text: localizedNotice }).catch(() => undefined)
    if (!hasForwardableContent) { return }
  }
  if (!hasSupportedAttachments) {
    const cmdResult = await deps.commandRouter.tryHandleOwnerCommand(effectiveMsg, { activeBotId: effectiveOwner.activeBotId, defaultBotId: chCfg.defaultBotId })
    if (cmdResult) {
      await deps.transports.sendTextOrMarkdown({ channel: effectiveMsg.channel, dmChatId: replyChatId, replyToMessageId: effectiveMsg.messageId, ...replyExtra, text: cmdResult.replyText, markdown: cmdResult.markdown }).catch(() => undefined)
      return
    }
    const interactive = await deps.approvalSync?.tryHandleOwnerTextReply(effectiveMsg, effectiveOwner).catch(() => ({ handled: false as const }))
    if (interactive?.handled) {
      await deps.transports.sendTextOrMarkdown({ channel: effectiveMsg.channel, dmChatId: replyChatId, replyToMessageId: effectiveMsg.messageId, ...replyExtra, text: interactive.replyText, markdown: true }).catch(() => undefined)
      return
    }
  }
  const dispatched = await deps.chatRouter.dispatchOwnerMessage({
    msg: effectiveMsg, owner: effectiveOwner, allowlist, replyInThread, defaultBotId: chCfg.defaultBotId,
    ...(voiceOutcome.voiceChatPrefix ? { voiceChatPrefix: voiceOutcome.voiceChatPrefix } : {})
  })
  if (!dispatched.ok) {
    const secrets = await collectMergedImSecrets(deps.configStore).catch(() => [])
    await deps.transports.sendTextOrMarkdown({ channel: effectiveMsg.channel, dmChatId: replyChatId, replyToMessageId: effectiveMsg.messageId, ...replyExtra, text: scrubDirectToolText(dispatched.error, secrets) }).catch(() => undefined)
    return
  }
  if (dispatched.attachmentWarnings && dispatched.attachmentWarnings.length > 0) {
    const secrets = await collectMergedImSecrets(deps.configStore).catch(() => [])
    const safeList = dispatched.attachmentWarnings.map((w) => sliceAtCodeUnitLimit(scrubDirectToolText(w, secrets), 180)).join('\n• ')
    await deps.transports.sendTextOrMarkdown({
      channel: effectiveMsg.channel, dmChatId: replyChatId, replyToMessageId: effectiveMsg.messageId, ...replyExtra,
      text: imCopy(deps.getLocale?.()).attachmentPartialWarning(sanitizeImInlineText(dispatched.bot.name, 48), safeList)
    }).catch(() => undefined)
  }
}

export async function collectMergedImSecrets(configStore: ImBridgeConfigStore): Promise<string[]> {
  const [globalSecrets, localSecrets] = await Promise.all([
    collectActiveModelFabricVaultSecrets().catch(() => []),
    configStore.vault.listAllSecrets().catch(() => [])
  ])
  return [...new Set([...globalSecrets, ...localSecrets])]
}

export async function deliverOwnerImEventNotice(
  deps: {
    configStore: ImBridgeConfigStore
    transports: ImBridgeChannelTransports
  },
  input: {
    channels?: readonly ImBridgeChannelId[]
    title?: string
    message: string
    severity?: 'info' | 'warning' | 'critical'
    event: ZtcEventEnvelope
  }
): Promise<string> {
  const { config } = await deps.configStore.readConfig()
  const requested = new Set(
    input.channels && input.channels.length > 0 ? input.channels : IM_BRIDGE_CHANNELS
  )
  const targets: { channel: ImBridgeChannelId; dmChatId: string }[] = []
  for (const ch of requested) {
    const cfg = config[ch]
    if (cfg.enabled && cfg.pairedOwner) {
      targets.push({ channel: ch, dmChatId: cfg.pairedOwner.dmChatId })
    }
  }
  if (targets.length === 0) {
    throw new Error('No enabled and paired IM channels available for notify_im.')
  }
  const secrets = await collectMergedImSecrets(deps.configStore)
  const safeBody = sliceAtCodeUnitLimit(scrubDirectToolText(input.message, secrets).trim(), 4_000)
  if (!safeBody) {
    throw new Error('notify_im message rendered to empty text after sanitization.')
  }
  const safeTitle =
    sanitizeImInlineText(scrubDirectToolText(input.title ?? '', secrets), 120) ||
    sanitizeImInlineText(`Event · ${input.event.type}`, 120)
  const delivered: ImBridgeChannelId[] = []
  for (const t of targets) {
    const msgId = await deps.transports
      .deliverNotice({
        channel: t.channel,
        dmChatId: t.dmChatId,
        title: safeTitle,
        body: safeBody,
        severity: input.severity ?? 'info'
      })
      .catch(() => null)
    if (msgId) {
      delivered.push(t.channel)
    }
  }
  if (delivered.length === 0) {
    throw new Error('Failed to deliver notify_im message to any active IM transport.')
  }
  return `Sent IM notification to ${delivered.join(', ')}`
}

export async function deliverOwnerImTestMessage(
  deps: {
    configStore: ImBridgeConfigStore
    transports: ImBridgeChannelTransports
    reconcile: () => Promise<void>
    notifyChanged: () => void
  },
  channel: ImBridgeChannelId,
  message?: string
): Promise<{ ok: true; messageId: string }> {
  const { config } = await deps.configStore.readConfig()
  const cfg = config[channel]
  if (!cfg.enabled) {
    throw new Error(`Channel "${channel}" is not enabled.`)
  }
  if (!cfg.pairedOwner) {
    throw new Error(`Channel "${channel}" is not paired to an owner DM yet.`)
  }
  await deps.reconcile()
  const secrets = await collectMergedImSecrets(deps.configStore)
  const safeText = sliceAtCodeUnitLimit(
    scrubDirectToolText(
      message ??
        'Pelago IM Bridge connection test succeeded. You can send commands or chat directly here.',
      secrets
    ).trim(),
    2_000
  )
  if (!safeText) {
    throw new Error('Test message cannot be empty.')
  }
  const messageId = await deps.transports.deliverNotice({
    channel,
    dmChatId: cfg.pairedOwner.dmChatId,
    title: 'Pelago Test Notification',
    body: safeText,
    severity: 'info'
  })
  if (!messageId) {
    throw new Error(`Channel "${channel}" transport is not connected.`)
  }
  deps.notifyChanged()
  return { ok: true, messageId }
}

export async function assertImChannelReadyForPairing(
  configStore: ImBridgeConfigStore,
  channel: string,
  registry: ImChannelAdapterRegistry = defaultImChannelAdapterRegistry
): Promise<void> {
  const adapter = registry.require(channel)
  const [chCfg, secret] = await Promise.all([
    configStore.readChannelConfig(channel),
    configStore.readChannelSecret(channel)
  ])
  if (!adapter.isEnabled(chCfg) || !adapter.isConfigured(chCfg, secret)) {
    throw new Error(`Enable and configure ${channel} credentials before generating a pairing code.`)
  }
}
