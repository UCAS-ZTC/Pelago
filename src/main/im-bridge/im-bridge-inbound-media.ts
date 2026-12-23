// Supported inbound attachment extraction & unsupported media classification for Feishu & Telegram.
import { toJsonRecord } from './feishu-ws-frame-reassembler'
import type { TelegramMessage } from './telegram-bot-types'

export type ImUnsupportedAttachmentKind = 'image' | 'file' | 'audio' | 'video' | 'sticker' | 'media'

export type ImInboundAttachment = {
  kind: 'image' | 'file' | 'audio'
  fileName: string
  mimeType?: string
  fileSize?: number
  /** Audio duration in seconds (normalized from Feishu ms or Telegram s). */
  durationSec?: number
  /** Feishu message resource key (`image_key` or `file_key`). */
  feishuKey?: string
  feishuResourceType?: 'image' | 'file'
  /** Telegram Bot API `file_id`. */
  telegramFileId?: string
}

export const MAX_INBOUND_ATTACHMENTS_PER_MSG = 4
const MAX_PREFERRED_TELEGRAM_PHOTO_BYTES = 5 * 1024 * 1024

const FEISHU_UNSUPPORTED_TYPE_MAP: Readonly<Record<string, ImUnsupportedAttachmentKind>> = {
  media: 'video',
  video: 'video',
  sticker: 'sticker'
}

function parsePositiveSeconds(raw: unknown, fromMillis = false): number | undefined {
  const num =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw.trim())
        ? Number(raw.trim())
        : Number.NaN
  if (!Number.isFinite(num) || num <= 0) {
    return undefined
  }
  return Math.max(1, Math.round(fromMillis ? num / 1000 : num))
}

function cleanFileName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') {
    return fallback
  }
  const stripped = raw
    .replace(/[/\\]/g, '_')
    .replace(/\p{Cc}+/gu, '')
    .trim()
    .slice(0, 160)
  return stripped || fallback
}

function extractPostBlock(block: Record<string, unknown>): {
  text: string
  attachments: ImInboundAttachment[]
  embeddedUnsupported: ImUnsupportedAttachmentKind | null
} {
  const lines: string[] = []
  const attachments: ImInboundAttachment[] = []
  let embeddedUnsupported: ImUnsupportedAttachmentKind | null = null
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
      if (!rec) {
        continue
      }
      const tag = typeof rec.tag === 'string' ? rec.tag.trim().toLowerCase() : ''
      const imageKey = typeof rec.image_key === 'string' ? rec.image_key.trim() : ''
      const fileKey = typeof rec.file_key === 'string' ? rec.file_key.trim() : ''
      if (tag === 'img' && imageKey) {
        if (attachments.length < MAX_INBOUND_ATTACHMENTS_PER_MSG) {
          attachments.push({
            kind: 'image',
            fileName: `feishu-image-${attachments.length + 1}.png`,
            feishuKey: imageKey,
            feishuResourceType: 'image'
          })
        }
      } else if (tag === 'media' || tag === 'video') {
        embeddedUnsupported ??= 'media'
      } else if (fileKey) {
        if (attachments.length < MAX_INBOUND_ATTACHMENTS_PER_MSG) {
          attachments.push({
            kind: 'file',
            fileName: cleanFileName(rec.file_name, `feishu-file-${attachments.length + 1}`),
            feishuKey: fileKey,
            feishuResourceType: 'file'
          })
        }
      } else if (imageKey) {
        if (attachments.length < MAX_INBOUND_ATTACHMENTS_PER_MSG) {
          attachments.push({
            kind: 'image',
            fileName: `feishu-image-${attachments.length + 1}.png`,
            feishuKey: imageKey,
            feishuResourceType: 'image'
          })
        }
      }
      if (typeof rec.text === 'string') {
        segments.push(rec.text)
      }
    }
    const line = segments.join('').trim()
    if (line) {
      lines.push(line)
    }
  }
  return { text: lines.join('\n').trim(), attachments, embeddedUnsupported }
}

/** Extracts text and supported image/file attachments from a Feishu `post` rich-text payload. */
export function extractFeishuPost(contentObj: Record<string, unknown>): {
  text: string
  attachments: ImInboundAttachment[]
  embeddedUnsupported: ImUnsupportedAttachmentKind | null
} {
  if (Array.isArray(contentObj.content)) {
    return extractPostBlock(contentObj)
  }
  let fallbackUnsupported: ImUnsupportedAttachmentKind | null = null
  let fallbackAttachments: ImInboundAttachment[] = []
  for (const val of Object.values(contentObj)) {
    const sub = toJsonRecord(val)
    if (sub && Array.isArray(sub.content)) {
      const extracted = extractPostBlock(sub)
      if (extracted.text || extracted.attachments.length > 0) {
        return extracted
      }
      if (extracted.embeddedUnsupported) {
        fallbackUnsupported ??= extracted.embeddedUnsupported
      }
      if (fallbackAttachments.length === 0) {
        fallbackAttachments = extracted.attachments
      }
    }
  }
  return { text: '', attachments: fallbackAttachments, embeddedUnsupported: fallbackUnsupported }
}

/** Extracts supported `image` or `file` attachments from standalone Feishu message content. */
export function extractFeishuDirectAttachment(
  msgType: string,
  contentObj: Record<string, unknown> | null
): ImInboundAttachment | null {
  const kind = msgType.trim().toLowerCase()
  if (!contentObj) {
    return null
  }
  if (kind === 'image') {
    const imageKey = typeof contentObj.image_key === 'string' ? contentObj.image_key.trim() : ''
    if (!imageKey) {
      return null
    }
    return {
      kind: 'image',
      fileName: cleanFileName(contentObj.file_name, 'feishu-image.png'),
      feishuKey: imageKey,
      feishuResourceType: 'image'
    }
  }
  if (kind === 'file') {
    const fileKey = typeof contentObj.file_key === 'string' ? contentObj.file_key.trim() : ''
    if (!fileKey) {
      return null
    }
    return {
      kind: 'file',
      fileName: cleanFileName(contentObj.file_name, 'feishu-attachment.bin'),
      feishuKey: fileKey,
      feishuResourceType: 'file'
    }
  }
  if (kind === 'audio') {
    const fileKey = typeof contentObj.file_key === 'string' ? contentObj.file_key.trim() : ''
    if (!fileKey) {
      return null
    }
    const durationSec = parsePositiveSeconds(contentObj.duration, true)
    return {
      kind: 'audio',
      fileName: cleanFileName(contentObj.file_name, 'feishu-voice.ogg'),
      mimeType: 'audio/ogg',
      ...(durationSec !== undefined ? { durationSec } : {}),
      feishuKey: fileKey,
      feishuResourceType: 'file'
    }
  }
  return null
}

export function classifyFeishuUnsupportedAttachment(
  msgType: string
): ImUnsupportedAttachmentKind | null {
  const kind = msgType.trim().toLowerCase()
  if (!kind || kind === 'text' || kind === 'system' || kind === 'post') {
    return null
  }
  if (kind === 'image' || kind === 'file' || kind === 'audio') {
    return kind
  }
  return Object.hasOwn(FEISHU_UNSUPPORTED_TYPE_MAP, kind)
    ? FEISHU_UNSUPPORTED_TYPE_MAP[kind]!
    : 'media'
}

/** Extracts supported Telegram `photo` or `document` attachment metadata (`file_id`, size, mime, filename). */
export function extractTelegramAttachments(msg: TelegramMessage): ImInboundAttachment[] {
  const out: ImInboundAttachment[] = []
  if (Array.isArray(msg.photo) && msg.photo.length > 0) {
    const sizes = msg.photo
      .map((item) => toJsonRecord(item))
      .filter((r): r is Record<string, unknown> => Boolean(r && typeof r.file_id === 'string'))
    if (sizes.length > 0) {
      const withinLimit = sizes.filter(
        (s) => typeof s.file_size !== 'number' || s.file_size <= MAX_PREFERRED_TELEGRAM_PHOTO_BYTES
      )
      const chosen = (withinLimit.length > 0 ? withinLimit : sizes).at(-1)!
      out.push({
        kind: 'image',
        fileName: 'telegram-photo.jpg',
        mimeType: 'image/jpeg',
        ...(typeof chosen.file_size === 'number' ? { fileSize: chosen.file_size } : {}),
        telegramFileId: String(chosen.file_id).trim()
      })
    }
  }
  const doc = toJsonRecord(msg.document)
  if (doc && typeof doc.file_id === 'string' && doc.file_id.trim()) {
    out.push({
      kind: 'file',
      fileName: cleanFileName(doc.file_name, 'telegram-document.bin'),
      ...(typeof doc.mime_type === 'string' ? { mimeType: doc.mime_type.trim() } : {}),
      ...(typeof doc.file_size === 'number' ? { fileSize: doc.file_size } : {}),
      telegramFileId: doc.file_id.trim()
    })
  }
  const voice = toJsonRecord(msg.voice)
  if (voice && typeof voice.file_id === 'string' && voice.file_id.trim()) {
    const durationSec = parsePositiveSeconds(voice.duration, false)
    out.push({
      kind: 'audio',
      fileName: 'telegram-voice.ogg',
      mimeType: typeof voice.mime_type === 'string' && voice.mime_type.trim() ? voice.mime_type.trim() : 'audio/ogg',
      ...(typeof voice.file_size === 'number' ? { fileSize: voice.file_size } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
      telegramFileId: voice.file_id.trim()
    })
  }
  const audio = toJsonRecord(msg.audio)
  if (audio && typeof audio.file_id === 'string' && audio.file_id.trim()) {
    const durationSec = parsePositiveSeconds(audio.duration, false)
    out.push({
      kind: 'audio',
      fileName: cleanFileName(audio.file_name, 'telegram-audio.mp3'),
      ...(typeof audio.mime_type === 'string' && audio.mime_type.trim() ? { mimeType: audio.mime_type.trim() } : {}),
      ...(typeof audio.file_size === 'number' ? { fileSize: audio.file_size } : {}),
      ...(durationSec !== undefined ? { durationSec } : {}),
      telegramFileId: audio.file_id.trim()
    })
  }
  return out.slice(0, MAX_INBOUND_ATTACHMENTS_PER_MSG)
}

export function classifyTelegramUnsupportedAttachment(
  msg: TelegramMessage
): ImUnsupportedAttachmentKind | null {
  return msg.video || msg.video_note || msg.animation
    ? 'video'
    : msg.sticker
      ? 'sticker'
      : msg.contact || msg.location || msg.venue || msg.poll
        ? 'media'
        : null
}
