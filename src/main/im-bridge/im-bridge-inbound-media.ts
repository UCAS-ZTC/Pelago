// Attachment classification and Feishu `post` rich-text/media extraction for IM Bridge inbound messages.
import { toJsonRecord } from './feishu-ws-frame-reassembler'
import type { TelegramMessage } from './telegram-bot-types'

export type ImUnsupportedAttachmentKind = 'image' | 'file' | 'audio' | 'video' | 'sticker' | 'media'

const FEISHU_UNSUPPORTED_TYPE_MAP: Readonly<Record<string, ImUnsupportedAttachmentKind>> = {
  image: 'image',
  file: 'file',
  audio: 'audio',
  media: 'video',
  video: 'video',
  sticker: 'sticker'
}

function extractPostBlock(block: Record<string, unknown>): {
  text: string
  embeddedAttachment: ImUnsupportedAttachmentKind | null
} {
  const lines: string[] = []
  let embeddedAttachment: ImUnsupportedAttachmentKind | null = null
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
      if (tag === 'img' || typeof rec.image_key === 'string') {
        embeddedAttachment ??= 'image'
      } else if (tag === 'media' || tag === 'video' || typeof rec.file_key === 'string') {
        embeddedAttachment ??= 'media'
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
  return { text: lines.join('\n').trim(), embeddedAttachment }
}

/** Extracts text and detects embedded image/media nodes from a Feishu `post` rich-text payload. */
export function extractFeishuPost(contentObj: Record<string, unknown>): {
  text: string
  embeddedAttachment: ImUnsupportedAttachmentKind | null
} {
  if (Array.isArray(contentObj.content)) {
    return extractPostBlock(contentObj)
  }
  let fallbackAttachment: ImUnsupportedAttachmentKind | null = null
  for (const val of Object.values(contentObj)) {
    const sub = toJsonRecord(val)
    if (sub && Array.isArray(sub.content)) {
      const extracted = extractPostBlock(sub)
      if (extracted.text) {
        return extracted
      }
      if (extracted.embeddedAttachment) {
        fallbackAttachment ??= extracted.embeddedAttachment
      }
    }
  }
  return { text: '', embeddedAttachment: fallbackAttachment }
}

export function classifyFeishuUnsupportedAttachment(
  msgType: string
): ImUnsupportedAttachmentKind | null {
  const kind = msgType.trim().toLowerCase()
  if (!kind || kind === 'text' || kind === 'system') {
    return null
  }
  return Object.hasOwn(FEISHU_UNSUPPORTED_TYPE_MAP, kind)
    ? FEISHU_UNSUPPORTED_TYPE_MAP[kind]!
    : 'media'
}

export function classifyTelegramUnsupportedAttachment(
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
