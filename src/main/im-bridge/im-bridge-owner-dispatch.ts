// Inbound owner message orchestration, `notify_im` delivery & public snapshot builder.
import {
  IM_BRIDGE_CHANNELS,
  maskImSecretTail,
  type ImBridgeChannelId,
  type ImBridgeChannelRuntimeStatus,
  type ImBridgeSnapshot
} from '../../shared/im-bridge/im-bridge-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { ZtcEventEnvelope } from '../../shared/ztc-events/ztc-event-types'
import { collectActiveModelFabricVaultSecrets } from '../pelago-direct/pelago-direct-model-catalog'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type { ImBridgeChannelTransports } from './im-bridge-channel-transports'
import type { ImBridgeChatRouter } from './im-bridge-chat-router'
import { sanitizeImInlineText } from './im-bridge-command-format'
import type { ImBridgeCommandRouter } from './im-bridge-command-router'
import type { ImBridgeConfigStore } from './im-bridge-config-store'
import {
  IM_CAPTION_ATTACHMENT_IGNORED_NOTICE,
  IM_UNSUPPORTED_ATTACHMENT_NOTICE,
  type ImInboundMessage
} from './im-bridge-inbound-types'
import { isVerifiedPairedOwnerMessage, type ImBridgePairingStore } from './im-bridge-pairing-store'

export async function dispatchInboundImMessage(
  deps: {
    configStore: ImBridgeConfigStore
    commandRouter: ImBridgeCommandRouter
    chatRouter: ImBridgeChatRouter
    transports: ImBridgeChannelTransports
    notifyChanged: () => void
  },
  msg: ImInboundMessage
): Promise<void> {
  if (!msg.unsupportedAttachment) {
    const pairResult = await deps.commandRouter.tryHandlePairingCommand(msg)
    if (pairResult) {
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
  if (!isVerifiedPairedOwnerMessage(chCfg.pairedOwner, msg)) {
    return
  }
  if (msg.unsupportedAttachment) {
    const hasCaptionText = msg.text.trim().length > 0
    await deps.transports
      .sendTextOrMarkdown({
        channel: msg.channel,
        dmChatId: chCfg.pairedOwner.dmChatId,
        replyToMessageId: msg.messageId,
        text: hasCaptionText
          ? IM_CAPTION_ATTACHMENT_IGNORED_NOTICE
          : IM_UNSUPPORTED_ATTACHMENT_NOTICE
      })
      .catch(() => undefined)
    if (!hasCaptionText) {
      return
    }
  }
  const cmdResult = await deps.commandRouter.tryHandleOwnerCommand(msg, {
    activeBotId: chCfg.pairedOwner.activeBotId,
    defaultBotId: chCfg.defaultBotId
  })
  if (cmdResult) {
    await deps.transports
      .sendTextOrMarkdown({
        channel: msg.channel,
        dmChatId: chCfg.pairedOwner.dmChatId,
        replyToMessageId: msg.messageId,
        text: cmdResult.replyText,
        markdown: cmdResult.markdown
      })
      .catch(() => undefined)
    return
  }
  const dispatched = await deps.chatRouter.dispatchOwnerMessage({
    msg,
    owner: chCfg.pairedOwner,
    defaultBotId: chCfg.defaultBotId
  })
  if (!dispatched.ok) {
    await deps.transports
      .sendTextOrMarkdown({
        channel: msg.channel,
        dmChatId: chCfg.pairedOwner.dmChatId,
        replyToMessageId: msg.messageId,
        text: dispatched.error
      })
      .catch(() => undefined)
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
  channel: ImBridgeChannelId
): Promise<void> {
  const [{ config }, secret] = await Promise.all([
    configStore.readConfig(),
    configStore.vault.getSecret(channel)
  ])
  const configured = channel === 'feishu' ? Boolean(config.feishu.appId && secret) : Boolean(secret)
  if (!config[channel].enabled || !configured) {
    throw new Error(`Enable and configure ${channel} credentials before generating a pairing code.`)
  }
}

export async function buildImBridgeSnapshot(deps: {
  configStore: ImBridgeConfigStore
  transports: ImBridgeChannelTransports
  pairing: ImBridgePairingStore
}): Promise<ImBridgeSnapshot> {
  const [
    { config, recoveredFromBackup, recoveryReason },
    feishuSecret,
    telegramSecret,
    protection
  ] = await Promise.all([
    deps.configStore.readConfig(),
    deps.configStore.vault.getSecret('feishu').catch(() => null),
    deps.configStore.vault.getSecret('telegram').catch(() => null),
    deps.configStore.vault.protection().catch(() => null)
  ])
  const buildStatus = (
    ch: ImBridgeChannelId,
    configured: boolean
  ): ImBridgeChannelRuntimeStatus => {
    const cfg = config[ch]
    const m = deps.transports.getMetrics(ch)
    return {
      channel: ch,
      enabled: cfg.enabled,
      configured,
      state: cfg.enabled ? m.state : 'disabled',
      ...(m.connectedAt ? { connectedAt: m.connectedAt } : {}),
      ...(m.lastError ? { lastError: m.lastError } : {}),
      ...(m.lastInboundAt ? { lastInboundAt: m.lastInboundAt } : {}),
      ...(m.lastOutboundAt ? { lastOutboundAt: m.lastOutboundAt } : {}),
      ...(m.botIdentity ? { botIdentity: m.botIdentity } : {}),
      pairedOwner: cfg.pairedOwner,
      activePairing: deps.pairing.getPublicPairingState(ch)
    }
  }
  return {
    feishu: {
      ...config.feishu,
      hasSecret: Boolean(feishuSecret),
      ...(feishuSecret ? { secretTail: maskImSecretTail(feishuSecret) } : {})
    },
    telegram: {
      ...config.telegram,
      hasSecret: Boolean(telegramSecret),
      ...(telegramSecret ? { secretTail: maskImSecretTail(telegramSecret) } : {})
    },
    statuses: {
      feishu: buildStatus('feishu', Boolean(config.feishu.appId && feishuSecret)),
      telegram: buildStatus('telegram', Boolean(telegramSecret))
    },
    vaultProtected: protection !== 'plaintext',
    recoveredFromBackup,
    ...(recoveryReason ? { recoveryReason } : {})
  }
}
