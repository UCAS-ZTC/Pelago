// Inbound IM owner verification, allowlist resolution, Feishu topic scope & Telegram group continue guard.
import type {
  ImBridgeChannelId,
  ImBridgeConfigFile,
  ImBridgeOwnerBinding
} from '../../shared/im-bridge/im-bridge-schemas'
import { feishuConversationScopeKey, type FeishuTopicSessionRouter } from './feishu-topic-isolation'
import type { BlockedRingBuffer } from './im-bridge-blocked-ring-buffer'
import type { ImBridgeChannelTransports } from './im-bridge-channel-transports'
import { parseImSlashCommand, type ImInboundMessage } from './im-bridge-inbound-types'
import { isVerifiedPairedOwnerMessage, type ImSenderAllowlist } from './im-bridge-pairing-store'
import type { TelegramGroupContinueGuard } from './telegram-group-guard'

export type AuthorizedInboundContext = {
  allowlist: ImSenderAllowlist
  replyChatId: string
  replyInThread: boolean
  effectiveOwner: ImBridgeOwnerBinding
  normalizedMsg: ImInboundMessage
  onFeishuThreadCreated?: (chatId: string, parentMsgId: string, threadId: string) => void
  onTelegramReplySent?: (chatId: string) => void
}

/** Verifies owner/allowlist authorization, applies Telegram group continue guard & resolves Feishu topic scope. */
export async function preflightInboundImMessage(args: {
  config: ImBridgeConfigFile
  msg: ImInboundMessage
  transports: ImBridgeChannelTransports
  blockedSenders?: BlockedRingBuffer
  topicRouter?: FeishuTopicSessionRouter
  telegramGroupGuard?: TelegramGroupContinueGuard
  onApprovedDmChat?: (channel: ImBridgeChannelId, dmChatId: string, senderUserId: string) => void
  notifyChanged: () => void
}): Promise<AuthorizedInboundContext | null> {
  const { config, msg } = args
  const chCfg = config[msg.channel]
  const allowlist: ImSenderAllowlist = {
    allowedUserIds: chCfg.allowedUserIds,
    allowedChatIds: chCfg.allowedChatIds
  }
  if (!isVerifiedPairedOwnerMessage(chCfg.pairedOwner, msg, allowlist)) {
    if (args.blockedSenders) {
      args.blockedSenders.record({
        id: msg.isPrivateChat ? msg.senderUserId : msg.chatId,
        kind: msg.isPrivateChat ? 'user' : 'group',
        channel: msg.channel,
        displayName: msg.senderDisplayName,
        chatId: msg.chatId,
        preview: msg.text || '[attachment]',
        at: msg.timestampMs
      })
      args.notifyChanged()
    }
    return null
  }
  if (msg.isPrivateChat && chCfg.allowedUserIds?.includes(msg.senderUserId)) {
    args.onApprovedDmChat?.(msg.channel, msg.chatId, msg.senderUserId)
  }
  const replyInThread = Boolean(chCfg.replyInThread && msg.channel === 'feishu' && !msg.isPrivateChat)
  const onFeishuThreadCreated = args.topicRouter
    ? (chatId: string, parentMsgId: string, threadId: string) => {
        args.topicRouter!.rebindMessageToTopic(chatId, parentMsgId, threadId)
      }
    : undefined
  const onTelegramReplySent = args.telegramGroupGuard
    ? (chatId: string) => {
        args.telegramGroupGuard!.recordBotReply(chatId)
      }
    : undefined
  const replyChatId = msg.chatId
  const effectiveOwner: ImBridgeOwnerBinding = chCfg.pairedOwner
    ? { ...chCfg.pairedOwner, dmChatId: replyChatId }
    : {
        ownerUserId: msg.senderUserId,
        ...(msg.senderDisplayName ? { ownerDisplayName: msg.senderDisplayName } : {}),
        dmChatId: replyChatId,
        pairedAt: msg.timestampMs
      }
  const normalizedMsg: ImInboundMessage =
    msg.channel === 'feishu' && !msg.isPrivateChat
      ? {
          ...msg,
          conversationScopeKey: feishuConversationScopeKey({
            isPrivateChat: false,
            senderUserId: msg.senderUserId,
            topicId: msg.topicId,
            messageId: msg.messageId,
            replyInThread
          })
        }
      : msg

  if (normalizedMsg.channel === 'telegram' && !normalizedMsg.isPrivateChat && args.telegramGroupGuard) {
    const slash = parseImSlashCommand(normalizedMsg.text)
    if (slash?.name === 'continue') {
      const cont = args.telegramGroupGuard.handleContinueCommand({
        chatId: normalizedMsg.chatId,
        isPrivateChat: false,
        args: slash.rawArgs
      })
      await args.transports
        .sendTextOrMarkdown({
          channel: 'telegram',
          dmChatId: replyChatId,
          replyToMessageId: normalizedMsg.messageId,
          text: cont.replyText,
          onTelegramReplySent
        })
        .catch(() => undefined)
      return null
    }
    const decision = args.telegramGroupGuard.shouldRespond({
      chatId: normalizedMsg.chatId,
      isPrivateChat: false,
      text: normalizedMsg.text,
      botUsername:
        config.telegram.botUsername ??
        args.transports.getMetrics('telegram').botIdentity?.replace(/^@/, ''),
      isReplyToBot: normalizedMsg.isReplyToBot
    })
    if (!decision.allow) {
      return null
    }
  }

  return {
    allowlist,
    replyChatId,
    replyInThread,
    effectiveOwner,
    normalizedMsg,
    onFeishuThreadCreated,
    onTelegramReplySent
  }
}
