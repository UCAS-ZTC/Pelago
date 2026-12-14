// Normalized inbound IM message types, Feishu/Telegram event extractors & bot target resolvers.
import type { Bot } from '../../shared/bot-types'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { PelagoDepartmentRecord } from '../../shared/ztc-bots/pelago-department-schema'
import { resolveDynamicOrgBotTarget } from '../../shared/ztc-bots/pelago-org-tree'
import { parseJsonRecord, toJsonRecord } from './feishu-ws-frame-reassembler'
import type { TelegramMessage } from './telegram-bot-types'

export type ImUnsupportedAttachmentKind = 'image' | 'file' | 'audio' | 'video' | 'sticker' | 'media'

export const IM_UNSUPPORTED_ATTACHMENT_NOTICE =
  '当前 IM 桥接仅支持文本消息；请发送文字指令，或回到 Pelago 桌面端处理图片与文件。\n' +
  'IM Bridge currently supports text messages only. Please send a text prompt or use Pelago Desktop for images and files.'

export const IM_CAPTION_ATTACHMENT_IGNORED_NOTICE =
  '提示：当前 IM 桥接暂不支持读取图片或文件附件，已仅将文字说明发送给员工；如需处理附件请使用 Pelago 桌面端。\n' +
  'Note: IM Bridge cannot inspect image/file attachments yet—only your caption text was forwarded. Use Pelago Desktop for attachments.'

export type ImInboundMessage = {
  channel: ImBridgeChannelId
  senderUserId: string
  senderDisplayName?: string
  chatId: string
  isPrivateChat: boolean
  messageId: string
  text: string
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

function extractPostBlock(block: Record<string, unknown>): string {
  const lines: string[] = []
  const title = typeof block.title === 'string' ? block.title.trim() : ''
  if (title) {
    lines.push(title)
  }
  const paragraphs = Array.isArray(block.content) ? block.content : []
  for (const para of paragraphs) {
    if (!Array.isArray(para)) {
      continue
    }
    const segments: string[] = []
    for (const node of para) {
      const rec = toJsonRecord(node)
      if (typeof rec?.text === 'string') {
        segments.push(rec.text)
      }
    }
    const line = segments.join('').trim()
    if (line) {
      lines.push(line)
    }
  }
  return lines.join('\n').trim()
}

function extractFeishuPostText(contentObj: Record<string, unknown>): string {
  if (Array.isArray(contentObj.content)) {
    return extractPostBlock(contentObj)
  }
  for (const val of Object.values(contentObj)) {
    const sub = toJsonRecord(val)
    if (sub && Array.isArray(sub.content)) {
      const text = extractPostBlock(sub)
      if (text) {
        return text
      }
    }
  }
  return ''
}

const FEISHU_UNSUPPORTED_TYPE_MAP: Readonly<Record<string, ImUnsupportedAttachmentKind>> = {
  image: 'image', file: 'file', audio: 'audio', media: 'video', video: 'video', sticker: 'sticker'
}

function classifyFeishuUnsupportedAttachment(msgType: string): ImUnsupportedAttachmentKind | null {
  const kind = msgType.trim().toLowerCase()
  if (!kind || kind === 'text' || kind === 'system') {
    return null
  }
  return Object.hasOwn(FEISHU_UNSUPPORTED_TYPE_MAP, kind)
    ? FEISHU_UNSUPPORTED_TYPE_MAP[kind]!
    : 'media'
}

function classifyTelegramUnsupportedAttachment(
  msg: TelegramMessage
): ImUnsupportedAttachmentKind | null {
  return msg.photo
    ? 'image'
    : msg.document
      ? 'file'
      : msg.audio || msg.voice
        ? 'audio'
        : msg.video || msg.video_note || msg.animation
          ? 'video'
          : msg.sticker
            ? 'sticker'
            : msg.contact || msg.location || msg.venue || msg.poll
              ? 'media'
              : null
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
  let text = ''
  if (msgType === 'text' && typeof contentObj?.text === 'string') {
    text = contentObj.text
  } else if (msgType === 'post' && contentObj) {
    text = extractFeishuPostText(contentObj)
  }
  text = text.replace(FEISHU_MENTION_TAG_RE, '').trim()
  const unsupportedAttachment = text ? null : classifyFeishuUnsupportedAttachment(msgType)
  if (!text && !unsupportedAttachment) {
    return null
  }
  return {
    channel: 'feishu',
    senderUserId: openId,
    chatId,
    isPrivateChat: message.chat_type === 'p2p',
    messageId,
    text,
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
  const unsupportedAttachment = classifyTelegramUnsupportedAttachment(msg)
  if (!text && !unsupportedAttachment) {
    return null
  }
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
    text,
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
