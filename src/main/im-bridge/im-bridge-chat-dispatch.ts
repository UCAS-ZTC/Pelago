// Attachment staging & durable turn admission helper extracted from ImBridgeChatRouter.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../shared/bot-types'
import type { ImBridgeOwnerBinding } from '../../shared/im-bridge/im-bridge-schemas'
import { getAgentSessionAttachmentStore } from '../native-chat/agent-session-attachments/agent-session-attachment-store-registry'
import {
  buildImTurnMessageBlocks,
  ingestImInboundAttachments,
  type InboundAttachmentDownloader
} from './im-bridge-attachments'
import { toDurablePendingReply } from './im-bridge-chat-recovery'
import type { ImChatRouterHost } from './im-bridge-chat-router'
import type { FeishuTopicSessionRouter } from './feishu-topic-isolation'
import { imCopy, type ImBridgeLocale } from './im-bridge-i18n'
import { IM_UNSUPPORTED_ATTACHMENT_NOTICE, type ImInboundMessage } from './im-bridge-inbound-types'
import type { ImBridgeDbRemote } from './im-bridge-sqlite-ops'
import {
  buildVerifiedOwnerImAsker,
  prunePendingImDeliveries,
  removePendingImDelivery,
  sendVerifiedOwnerConnectorTurn,
  type PendingImDelivery
} from './im-bridge-turn-reply'

const MAX_PENDING_PER_SESSION = 16

const isRetryableFenceRefusal = (code: string): boolean =>
  code === 'agent_session_conflict' || code === 'continuation_superseded'

export type ImTurnRouteResolver = (input: {
  bot: Bot
  sessionId: string
  textHint: string
  hasImages: boolean
  hasPdf: boolean
  runtimeFence: number
}) => Promise<{ turnModelId?: string } | null>

export async function stageAndAdmitImOwnerTurn(input: {
  msg: ImInboundMessage
  owner: ImBridgeOwnerBinding
  bot: Bot
  promptText: string
  cleanMsgId: string
  pendingBySession: Map<string, PendingImDelivery[]>
  db?: ImBridgeDbRemote
  downloadAttachment?: InboundAttachmentDownloader
  storeAttachmentFile?: (name: string, bytes: Uint8Array) => Promise<string>
  locale?: ImBridgeLocale
  ensureBotChatSession: (botId: string, scopeKey?: string) => Promise<string>
  topicRouter?: FeishuTopicSessionRouter
  replyInThread?: boolean
  requireHost: () => Promise<ImChatRouterHost>
  attachToHost: (host: ImChatRouterHost) => void
  resolveTurnRoute?: ImTurnRouteResolver
  isDisposed: () => boolean
  onPendingChanged?: () => void
}): Promise<
  | { ok: true; bot: Bot; sessionId: string; attachmentWarnings?: string[] }
  | { ok: false; error: string }
> {
  const hasText = input.msg.text.trim().length > 0
  const rawAttachments = input.msg.attachments ?? []
  let attachmentWarnings: string[] = []
  let blocks: ReturnType<typeof buildImTurnMessageBlocks> | undefined
  if (rawAttachments.length > 0) {
    const unsupportedNotice = input.locale
      ? imCopy(input.locale).unsupportedAttachmentNotice
      : IM_UNSUPPORTED_ATTACHMENT_NOTICE
    if (!input.downloadAttachment) {
      if (!hasText) {
        return { ok: false, error: unsupportedNotice }
      }
    } else {
      const storeFile =
        input.storeAttachmentFile ??
        (async (name: string, bytes: Uint8Array) => {
          const store = getAgentSessionAttachmentStore()
          if (!store) {
            throw new Error('Attachment store is not initialized.')
          }
          return store.storeFile(name, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
        })
      const ingested = await ingestImInboundAttachments({
        channel: input.msg.channel,
        messageId: input.cleanMsgId,
        attachments: rawAttachments,
        download: input.downloadAttachment,
        storeFile
      })
      attachmentWarnings = ingested.warnings
      if (ingested.staged.length === 0 && !hasText) {
        return {
          ok: false,
          error: imCopy(input.locale).attachmentFailed(
            attachmentWarnings.join('; ') || unsupportedNotice
          )
        }
      }
      if (ingested.staged.length > 0) {
        blocks = buildImTurnMessageBlocks(input.promptText, ingested.staged, input.locale)
      }
    }
  }

  const asker = buildVerifiedOwnerImAsker(input.msg.channel, input.owner, input.cleanMsgId)
  const messageRef = asker.messageRef ?? `${input.msg.channel}:${input.cleanMsgId}`

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let sessionId = ''
    let pendingId = ''
    try {
      const scopeKey = input.msg.conversationScopeKey
      const resolvedScope =
        scopeKey && !input.msg.isPrivateChat
          ? input.topicRouter
            ? input.topicRouter.getOrCreateSessionKey(
                input.msg.chatId,
                scopeKey,
                () => `${input.bot.id}:${input.msg.chatId}:${scopeKey}`
              )
            : `${input.bot.id}:${input.msg.chatId}:${scopeKey}`
          : undefined
      sessionId = await input.ensureBotChatSession(input.bot.id, resolvedScope)
      const host = await input.requireHost()
      if (input.isDisposed()) {
        return { ok: false, error: 'IM bridge stopped.' }
      }
      input.attachToHost(host)
      const queue = prunePendingImDeliveries(input.pendingBySession, sessionId)
      if (queue.some((entry) => entry.messageRef === messageRef)) {
        return {
          ok: true,
          bot: input.bot,
          sessionId,
          ...(attachmentWarnings.length > 0 ? { attachmentWarnings } : {})
        }
      }
      if (queue.length >= MAX_PENDING_PER_SESSION) {
        return { ok: false, error: `Too many pending messages queued for "${input.bot.name}".` }
      }
      const fence = host.deps.store.requireWritableRecord(sessionId).lease.runtimeFence
      const turnBlocks = blocks ?? []
      const hasImages = turnBlocks.some((b) => b.type === 'image-ref')
      const hasPdf =
        /\.pdf(?:\b|\s|$)/i.test(input.promptText) ||
        rawAttachments.some((a) => /\.pdf$/i.test(a.fileName || '') || a.mimeType === 'application/pdf')
      let turnOptions: Readonly<Record<string, string>> | undefined
      if (input.resolveTurnRoute) {
        const routed = await input.resolveTurnRoute({
          bot: input.bot,
          sessionId,
          textHint: input.promptText,
          hasImages,
          hasPdf,
          runtimeFence: fence
        })
        if (routed?.turnModelId) {
          turnOptions = { model: routed.turnModelId }
        }
      }
      pendingId = randomUUID()
      const now = Date.now()
      const pendingEntry: PendingImDelivery = {
        id: pendingId,
        messageRef,
        channel: input.msg.channel,
        dmChatId: input.owner.dmChatId,
        replyToMessageId: input.cleanMsgId,
        ...(input.replyInThread ? { replyInThread: true } : {}),
        ...(!input.msg.isPrivateChat ? { isGroupChat: true } : {}),
        ...(input.msg.conversationScopeKey ? { conversationScopeKey: input.msg.conversationScopeKey } : {}),
        ...(input.msg.topicId ? { topicId: input.msg.topicId } : {}),
        botId: input.bot.id,
        botName: input.bot.name,
        createdAt: now,
        lastProgressAt: now,
        progressCount: 0
      }
      queue.push(pendingEntry)
      input.pendingBySession.set(sessionId, queue)
      await input.db?.upsertPendingReply(toDurablePendingReply(sessionId, pendingEntry)).catch(() => undefined)
      input.onPendingChanged?.()
      const outcome = await sendVerifiedOwnerConnectorTurn({
        host,
        sessionId,
        channel: input.msg.channel,
        botId: input.bot.id,
        promptText: input.promptText,
        ...(blocks ? { blocks } : {}),
        asker,
        runtimeFence: fence,
        ...(turnOptions ? { turnOptions } : {})
      })
      if (outcome.kind === 'refused') {
        removePendingImDelivery(input.pendingBySession, sessionId, pendingId)
        await input.db?.deletePendingReply(pendingId).catch(() => undefined)
        input.onPendingChanged?.()
        if (attempt === 0 && isRetryableFenceRefusal(outcome.refusal.code)) {
          continue
        }
        return { ok: false, error: `Failed to deliver to ${input.bot.name}: ${outcome.refusal.message}` }
      }
      return {
        ok: true,
        bot: input.bot,
        sessionId,
        ...(attachmentWarnings.length > 0 ? { attachmentWarnings } : {})
      }
    } catch (err) {
      if (sessionId && pendingId) {
        removePendingImDelivery(input.pendingBySession, sessionId, pendingId)
        await input.db?.deletePendingReply(pendingId).catch(() => undefined)
        input.onPendingChanged?.()
      }
      return {
        ok: false,
        error: `Failed to deliver to ${input.bot.name}: ${err instanceof Error ? err.message : String(err)}`
      }
    }
  }
  return { ok: false, error: `Failed to deliver to ${input.bot.name}: session conflict.` }
}
