// Normalized inbound IM message types, Feishu/Telegram event extractors & bot target resolvers.
import type { Bot } from '../../shared/bot-types'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { resolveDynamicOrgBotTarget } from '../../shared/ztc-bots/pelago-org-tree'
import { parseJsonRecord, toJsonRecord } from './feishu-ws-frame-reassembler'
import { extractFeishuTopicId, feishuConversationScopeKey } from './feishu-topic-isolation'
import {
  classifyFeishuUnsupportedAttachment,
  classifyTelegramUnsupportedAttachment,
  extractFeishuDirectAttachment,
  extractFeishuPost,
  extractTelegramAttachments,
  type ImInboundAttachment,
  type ImUnsupportedAttachmentKind
} from './im-bridge-inbound-media'
import type { TelegramMessage } from './telegram-bot-types'

export type { ImInboundAttachment, ImUnsupportedAttachmentKind }

export const IM_UNSUPPORTED_ATTACHMENT_NOTICE =
  '当前 IM 桥接支持文字、语音、图片（PNG/JPG/GIF/WebP）与文档（PDF/Word/Excel/PPT/CSV/Markdown/TXT）；暂不支持视频或表情包，请改发支持的格式或在 Pelago 桌面端处理。\n' +
  'IM Bridge supports text, voice messages, images, and documents (PDF/DOCX/XLSX/PPTX/CSV/MD/TXT). Video and stickers are not supported yet.'

export const IM_CAPTION_ATTACHMENT_IGNORED_NOTICE =
  '提示：该消息包含暂不支持的媒体类型（如视频/表情包），已将文字说明与可读取的语音/图片/文档转发给员工。\n' +
  'Note: Unsupported media (video/sticker) was skipped; your text and supported attachments were forwarded.'

export type ImInboundMessage = {
  channel: ImBridgeChannelId
  senderUserId: string
  senderDisplayName?: string
  chatId: string
  isPrivateChat: boolean
  messageId: string
  /** Optional parent message id when the owner explicitly replied to an earlier IM card/message. */
  replyToMessageId?: string
  /** True when the inbound Telegram message is a direct reply to a bot message. */
  isReplyToBot?: boolean
  /** Feishu/Lark group topic thread_id (`group:topic:<thread_id>` isolation). */
  topicId?: string
  /** Deterministic conversation isolation scope key (e.g. `group:topic:<thread_id>`). */
  conversationScopeKey?: string
  text: string
  attachments?: ImInboundAttachment[]
  unsupportedAttachment?: ImUnsupportedAttachmentKind
  timestampMs: number
}

export type ImSlashCommand = {
  name: string
  targetBotUsername?: string
  args: string[]
  rawArgs: string
}

const FEISHU_MENTION_TAG_RE = /@_user_\d+\s*/g
const SLASH_CMD_RE = /^\/([a-zA-Z][a-zA-Z0-9_-]{0,31})(?:@([a-zA-Z0-9_]+))?(?:\s+([\s\S]*))?$/
const AT_BOT_PREFIX_RE = /^@([^\s@]{1,64})\s+([\s\S]+)$/
const CONTROL_CHARS_GLOBAL_RE = /\p{Cc}+/gu

function sanitizeDisplayName(raw: string | undefined): string | undefined {
  if (!raw) {
    return undefined
  }
  const clean = raw.replace(CONTROL_CHARS_GLOBAL_RE, ' ').replace(/\s+/g, ' ').trim()
  return clean ? sliceAtCodeUnitLimit(clean, 128) : undefined
}

function parseFeishuTimestampMs(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? raw : Date.now()
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const parsed = Number(raw.trim())
    return Number.isFinite(parsed) && parsed > 0 ? parsed : Date.now()
  }
  return Date.now()
}

/** Extracts a normalized user message from a Feishu `im.message.receive_v1` event payload. */
export function parseFeishuInboundMessage(
  eventType: string,
  payload: Record<string, unknown>
): ImInboundMessage | null {
  if (eventType !== 'im.message.receive_v1') {
    return null
  }
  const event = toJsonRecord(payload.event)
  const sender = toJsonRecord(event?.sender)
  const senderId = toJsonRecord(sender?.sender_id)
  const message = toJsonRecord(event?.message)
  if (!sender || !message || sender.sender_type !== 'user') {
    return null
  }
  const openId = typeof senderId?.open_id === 'string' ? senderId.open_id.trim() : ''
  const chatId = typeof message.chat_id === 'string' ? message.chat_id.trim() : ''
  const messageId = typeof message.message_id === 'string' ? message.message_id.trim() : ''
  if (!openId || !chatId || !messageId) {
    return null
  }
  const msgType = typeof message.message_type === 'string' ? message.message_type : ''
  const contentRaw = typeof message.content === 'string' ? message.content : ''
  const contentObj = parseJsonRecord(contentRaw)
  const parentId =
    typeof message.parent_id === 'string' && message.parent_id.trim()
      ? message.parent_id.trim()
      : typeof message.root_id === 'string' && message.root_id.trim()
        ? message.root_id.trim()
        : undefined
  let text = ''
  let attachments: ImInboundAttachment[] = []
  let embeddedUnsupported: ImUnsupportedAttachmentKind | null = null
  if (msgType === 'text' && typeof contentObj?.text === 'string') {
    text = contentObj.text
  } else if (msgType === 'post' && contentObj) {
    const post = extractFeishuPost(contentObj)
    text = post.text
    attachments = post.attachments
    embeddedUnsupported = post.embeddedUnsupported
  } else {
    const direct = extractFeishuDirectAttachment(msgType, contentObj)
    if (direct) {
      attachments = [direct]
    }
  }
  text = text.replace(FEISHU_MENTION_TAG_RE, '').trim()
  const unsupportedAttachment =
    embeddedUnsupported ??
    (attachments.length > 0 || text ? null : classifyFeishuUnsupportedAttachment(msgType))
  if (!text && attachments.length === 0 && !unsupportedAttachment) {
    return null
  }
  const isPrivateChat = message.chat_type === 'p2p'
  const topicId = isPrivateChat ? undefined : extractFeishuTopicId(message)
  const conversationScopeKey = feishuConversationScopeKey({
    isPrivateChat,
    senderUserId: openId,
    topicId,
    messageId
  })
  return {
    channel: 'feishu',
    senderUserId: openId,
    chatId,
    isPrivateChat,
    messageId,
    ...(parentId ? { replyToMessageId: parentId } : {}),
    ...(topicId ? { topicId } : {}),
    conversationScopeKey,
    text,
    ...(attachments.length > 0 ? { attachments } : {}),
    ...(unsupportedAttachment ? { unsupportedAttachment } : {}),
    timestampMs: parseFeishuTimestampMs(message.create_time)
  }
}

/** Extracts a normalized user message from a Telegram `Message` update (ignores bots). */
export function parseTelegramInboundMessage(msg: TelegramMessage): ImInboundMessage | null {
  if (!msg.from || msg.from.is_bot) {
    return null
  }
  const text = (msg.text ?? msg.caption ?? '').trim()
  const attachments = extractTelegramAttachments(msg)
  const unsupportedAttachment = classifyTelegramUnsupportedAttachment(msg)
  if (!text && attachments.length === 0 && !unsupportedAttachment) {
    return null
  }
  const replyToMessageId =
    typeof msg.reply_to_message?.message_id === 'number'
      ? String(msg.reply_to_message.message_id)
      : undefined
  const isReplyToBot = msg.reply_to_message?.from?.is_bot === true
  const nameParts = [msg.from.first_name, msg.from.last_name].filter(
    (s): s is string => typeof s === 'string' && s.trim().length > 0
  )
  const displayName = sanitizeDisplayName(
    nameParts.join(' ').trim() || (msg.from.username ? `@${msg.from.username}` : undefined)
  )
  const timestampMs =
    typeof msg.date === 'number' && Number.isFinite(msg.date) && msg.date > 0
      ? msg.date * 1000
      : Date.now()
  return {
    channel: 'telegram',
    senderUserId: String(msg.from.id),
    ...(displayName ? { senderDisplayName: displayName } : {}),
    chatId: String(msg.chat.id),
    isPrivateChat: msg.chat.type === 'private',
    messageId: String(msg.message_id),
    ...(replyToMessageId ? { replyToMessageId } : {}),
    ...(isReplyToBot ? { isReplyToBot: true } : {}),
    text,
    ...(attachments.length > 0 ? { attachments } : {}),
    ...(unsupportedAttachment ? { unsupportedAttachment } : {}),
    timestampMs
  }
}

export function parseImSlashCommand(text: string): ImSlashCommand | null {
  const match = SLASH_CMD_RE.exec(text.trim())
  if (!match) {
    return null
  }
  const name = match[1]!.toLowerCase()
  const targetBotUsername = match[2]?.trim() || undefined
  const rawArgs = (match[3] ?? '').trim()
  const args = rawArgs ? rawArgs.split(/\s+/) : []
  return { name, ...(targetBotUsername ? { targetBotUsername } : {}), args, rawArgs }
}

export function isImCommandForOtherBot(
  cmd: ImSlashCommand,
  channel: ImBridgeChannelId,
  ownUsername: string | undefined
): boolean {
  if (channel !== 'telegram' || !cmd.targetBotUsername || !ownUsername) {
    return false
  }
  return cmd.targetBotUsername.toLowerCase() !== ownUsername.replace(/^@/, '').toLowerCase()
}

/** Parses `@employee <message>` single-turn targeting without changing the sticky `/to` target. */
export function parseImAtMentionPrefix(text: string): { selector: string; body: string } | null {
  const match = AT_BOT_PREFIX_RE.exec(text.trim())
  if (!match) {
    return null
  }
  return { selector: match[1]!.trim(), body: match[2]!.trim() }
}

/** Resolves a bot strictly by dynamic selector (`$chief`), exact id, exact name, or exact slug (no prefix fuzzy match). */
export function resolveImBotExact(
  bots: readonly Bot[],
  selector: string,
  departments: readonly PelagoDepartmentRecord[] = []
): Bot | null {
  const trimmed = selector.trim()
  if (!trimmed) {
    return null
  }
  const dynamic = resolveDynamicOrgBotTarget(bots, trimmed, undefined, departments)
  if (dynamic) {
    return dynamic
  }
  const lower = trimmed.toLowerCase()
  const exact = bots.find(
    (bot) =>
      bot.id === trimmed || bot.name.toLowerCase() === lower || bot.id.toLowerCase() === lower
  )
  if (exact) {
    return exact
  }
  const exactSlug = bots.filter((bot) => bot.name.toLowerCase().replace(/\s+/g, '-') === lower)
  return exactSlug.length === 1 ? exactSlug[0]! : null
}

/** Resolves a bot by exact id/name/slug first, then unique case-insensitive prefix match. */
export function resolveImBotBySelector(
  bots: readonly Bot[],
  selector: string,
  departments: readonly PelagoDepartmentRecord[] = []
): Bot | null {
  const exact = resolveImBotExact(bots, selector, departments)
  if (exact) {
    return exact
  }
  const lower = selector.trim().toLowerCase()
  if (!lower) {
    return null
  }
  const prefixMatches = bots.filter((bot) => bot.name.toLowerCase().startsWith(lower))
  return prefixMatches.length === 1 ? prefixMatches[0]! : null
}

/** Chooses the active target employee: explicit override -> sticky active -> channel default -> `$chief` -> first active bot. */
export function resolveDefaultImBot(
  bots: readonly Bot[],
  options: {
    overrideSelector?: string
    activeBotId?: string
    defaultBotId?: string
    departments?: readonly PelagoDepartmentRecord[]
  }
): Bot | null {
  const departments = options.departments ?? []
  if (options.overrideSelector) {
    return resolveImBotBySelector(bots, options.overrideSelector, departments)
  }
  for (const id of [options.activeBotId, options.defaultBotId]) {
    if (id) {
      const found = resolveImBotBySelector(bots, id, departments)
      if (found) {
        return found
      }
    }
  }
  const chief = resolveDynamicOrgBotTarget(bots, '$chief', undefined, departments)
  if (chief) {
    return chief
  }
  return bots.find((bot) => !bot.paused) ?? bots[0] ?? null
}
