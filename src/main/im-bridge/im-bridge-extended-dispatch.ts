// Live inbound/outbound dispatch wiring for DingTalk Stream & opt-in WeChat iLink extended channels.
import type {
  DingTalkChannelStoredConfig,
  WeixinIlinkChannelStoredConfig
} from '../../shared/im-bridge/im-bridge-extended-schemas'
import type { ImBridgeOwnerBinding } from '../../shared/im-bridge/im-bridge-schemas'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import type {
  DingTalkActionCardButton,
  DingTalkInboundMessage,
  DingTalkStreamClient
} from './dingtalk-stream-client'
import type { ImBridgeApprovalSync } from './im-bridge-approval-sync'
import type { BlockedRingBuffer } from './im-bridge-blocked-ring-buffer'
import type { ImBridgeChatRouter } from './im-bridge-chat-router'
import type { ImBridgeCommandRouter } from './im-bridge-command-router'
import { parseImSlashCommand, type ImInboundMessage } from './im-bridge-inbound-types'
import { isVerifiedPairedOwnerMessage } from './im-bridge-pairing-store'
import type { WeixinIlinkClient, WeixinInboundEvent } from './weixin-ilink-client'

export type ExtendedImPipelineDeps = {
  getCommandRouter?: () => ImBridgeCommandRouter | undefined
  getChatRouter?: () => ImBridgeChatRouter | undefined
  getApprovalSync?: () => ImBridgeApprovalSync | undefined
  dispatchEmployeeChat?: (input: {
    channel: 'dingtalk' | 'weixinIlink'
    owner: ImBridgeOwnerBinding
    messageId: string
    text: string
    defaultBotId?: string
    deliverReply: (reply: { title: string; text: string; failed?: boolean }) => Promise<void>
  }) => Promise<{ ok: true } | { ok: false; error: string }>
}

function buildEffectiveOwner(
  pairedOwner: ImBridgeOwnerBinding | null,
  userId: string,
  chatId: string,
  displayName?: string,
  at = Date.now()
): ImBridgeOwnerBinding {
  if (pairedOwner) {
    return { ...pairedOwner, dmChatId: chatId }
  }
  return {
    ownerUserId: userId,
    ...(displayName ? { ownerDisplayName: displayName } : {}),
    dmChatId: chatId,
    pairedAt: at
  }
}

function toSyntheticInbound(input: {
  senderUserId: string
  senderDisplayName?: string
  chatId: string
  isPrivateChat: boolean
  messageId: string
  text: string
  timestampMs: number
}): ImInboundMessage {
  return {
    channel: 'feishu',
    senderUserId: input.senderUserId,
    ...(input.senderDisplayName ? { senderDisplayName: input.senderDisplayName } : {}),
    chatId: input.chatId,
    isPrivateChat: input.isPrivateChat,
    messageId: input.messageId,
    text: input.text,
    timestampMs: input.timestampMs
  }
}

export async function dispatchDingTalkInboundMessage(args: {
  msg: DingTalkInboundMessage
  cfg: DingTalkChannelStoredConfig
  client: DingTalkStreamClient
  blockedSenders: BlockedRingBuffer
  collectSecrets: () => Promise<string[]>
  notifyChanged: () => void
  pipeline: ExtendedImPipelineDeps
}): Promise<void> {
  const { msg, cfg, client } = args
  const allowlist = { allowedUserIds: cfg.allowedUserIds, allowedChatIds: cfg.allowedChatIds }
  const authorized = isVerifiedPairedOwnerMessage(
    cfg.pairedOwner,
    { senderUserId: msg.senderStaffId, chatId: msg.conversationId, isPrivateChat: msg.isPrivateChat },
    allowlist
  )
  if (!authorized) {
    args.blockedSenders.record({
      id: msg.isPrivateChat ? msg.senderStaffId : msg.conversationId,
      kind: msg.isPrivateChat ? 'user' : 'group',
      channel: 'dingtalk',
      displayName: msg.senderNick,
      chatId: msg.conversationId,
      preview: msg.text,
      at: msg.createAt
    })
    args.notifyChanged()
    return
  }

  const secrets = await args.collectSecrets().catch(() => [])
  const safeReplyMarkdown = async (title: string, markdown: string) => {
    if (!msg.sessionWebhook) { return }
    await client.sendMarkdownReply({ sessionWebhook: msg.sessionWebhook, title, markdown, secrets })
  }
  const safeReplyActionCard = async (
    title: string,
    markdown: string,
    buttons: readonly DingTalkActionCardButton[]
  ) => {
    if (!msg.sessionWebhook) { return }
    await client.sendActionCardReply({
      sessionWebhook: msg.sessionWebhook,
      title,
      markdown,
      buttons,
      secrets
    })
  }

  const owner = buildEffectiveOwner(
    cfg.pairedOwner,
    msg.senderStaffId,
    msg.conversationId,
    msg.senderNick,
    msg.createAt
  )
  const synthetic = toSyntheticInbound({
    senderUserId: msg.senderStaffId,
    senderDisplayName: msg.senderNick,
    chatId: msg.conversationId,
    isPrivateChat: msg.isPrivateChat,
    messageId: msg.messageId,
    text: msg.text,
    timestampMs: msg.createAt
  })

  const commandRouter = args.pipeline.getCommandRouter?.()
  if (commandRouter) {
    const cmd = parseImSlashCommand(msg.text)
    const cmdResult = await commandRouter.tryHandleOwnerCommand(synthetic, {
      activeBotId: owner.activeBotId,
      defaultBotId: cfg.defaultBotId
    })
    if (cmdResult) {
      await (cmd?.name === 'approvals' && cmdResult.replyText.includes('/approve')
        ? safeReplyActionCard('Pelago Approvals', cmdResult.replyText, [
            { title: 'Open Pelago Desktop', actionURL: 'https://pelago.local/approvals' }
          ])
        : safeReplyMarkdown('Pelago', cmdResult.replyText))
      return
    }
  }

  const approvalSync = args.pipeline.getApprovalSync?.()
  if (approvalSync) {
    const interactive = await approvalSync
      .tryHandleOwnerTextReply(synthetic, owner)
      .catch(() => ({ handled: false as const }))
    if (interactive.handled) {
      await safeReplyMarkdown('Pelago Approval', interactive.replyText)
      return
    }
  }

  if (args.pipeline.dispatchEmployeeChat) {
    const res = await args.pipeline.dispatchEmployeeChat({
      channel: 'dingtalk',
      owner,
      messageId: msg.messageId,
      text: msg.text,
      defaultBotId: cfg.defaultBotId,
      deliverReply: async ({ title, text }) => {
        await safeReplyMarkdown(title, scrubDirectToolText(text, secrets))
      }
    })
    if (!res.ok) {
      await safeReplyMarkdown('Pelago', scrubDirectToolText(res.error, secrets))
    }
    return
  }

  const chatRouter = args.pipeline.getChatRouter?.()
  if (chatRouter) {
    const dispatched = await chatRouter.dispatchOwnerMessage({
      msg: synthetic,
      owner,
      allowlist,
      defaultBotId: cfg.defaultBotId
    })
    if (!dispatched.ok) {
      await safeReplyMarkdown('Pelago', scrubDirectToolText(dispatched.error, secrets))
    }
  }
}

export async function dispatchWeixinInboundMessage(args: {
  msg: WeixinInboundEvent
  cfg: WeixinIlinkChannelStoredConfig
  client: WeixinIlinkClient
  blockedSenders: BlockedRingBuffer
  collectSecrets: () => Promise<string[]>
  notifyChanged: () => void
  pipeline: ExtendedImPipelineDeps
}): Promise<void> {
  const { msg, cfg, client } = args
  if (!cfg.experimentalWeixinConsentAccepted) {
    return
  }
  const pairedId = cfg.pairedOwner?.ownerUserId || cfg.userId
  if (!pairedId || msg.fromUserId !== pairedId) {
    args.blockedSenders.record({
      id: msg.fromUserId,
      kind: 'user',
      channel: 'weixinIlink',
      chatId: msg.fromUserId,
      preview: msg.text,
      at: msg.createTimeMs
    })
    args.notifyChanged()
    return
  }

  const secrets = await args.collectSecrets().catch(() => [])
  const replyText = async (text: string) => {
    await client.sendTextMessage(msg.fromUserId, scrubDirectToolText(text, secrets), secrets)
  }

  const owner = buildEffectiveOwner(
    cfg.pairedOwner,
    msg.fromUserId,
    msg.fromUserId,
    undefined,
    msg.createTimeMs
  )
  const synthetic = toSyntheticInbound({
    senderUserId: msg.fromUserId,
    chatId: msg.fromUserId,
    isPrivateChat: true,
    messageId: msg.messageId || `wx_${msg.createTimeMs}`,
    text: msg.text,
    timestampMs: msg.createTimeMs
  })

  const commandRouter = args.pipeline.getCommandRouter?.()
  if (commandRouter) {
    const cmdResult = await commandRouter.tryHandleOwnerCommand(synthetic, {
      activeBotId: owner.activeBotId,
      defaultBotId: cfg.defaultBotId
    })
    if (cmdResult) {
      await replyText(cmdResult.replyText)
      return
    }
  }

  const approvalSync = args.pipeline.getApprovalSync?.()
  if (approvalSync) {
    const interactive = await approvalSync
      .tryHandleOwnerTextReply(synthetic, owner)
      .catch(() => ({ handled: false as const }))
    if (interactive.handled) {
      await replyText(interactive.replyText)
      return
    }
  }

  if (args.pipeline.dispatchEmployeeChat) {
    const res = await args.pipeline.dispatchEmployeeChat({
      channel: 'weixinIlink',
      owner,
      messageId: synthetic.messageId,
      text: msg.text,
      defaultBotId: cfg.defaultBotId,
      deliverReply: async ({ text }) => {
        await replyText(text)
      }
    })
    if (!res.ok) {
      await replyText(res.error)
    }
  }
}

export async function sendDingTalkAttachmentWithDlp(args: {
  client: DingTalkStreamClient
  bytes: Uint8Array
  fileName: string
  secrets?: readonly string[]
}): Promise<{ allowed: true }> {
  await args.client.assertAttachmentAllowed(args.bytes, args.fileName, args.secrets)
  return { allowed: true }
}
