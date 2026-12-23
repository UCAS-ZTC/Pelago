// Outbound/inbound media transport dispatchers for Feishu & Telegram IM Bridge clients.
import { basename } from 'node:path'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import type { ActiveImClients } from './im-bridge-channel-delivery'
import type { ImInboundAttachment } from './im-bridge-inbound-media'
import { TelegramApiError } from './telegram-bot-types'

export async function downloadImInboundAttachment(
  clients: ActiveImClients,
  input: {
    channel: ImBridgeChannelId
    messageId: string
    attachment: ImInboundAttachment
    maxBytes: number
    signal?: AbortSignal
  }
): Promise<{ bytes: Uint8Array; contentType: string | null; resolvedFileName?: string }> {
  if (input.channel === 'feishu') {
    const rest = clients.feishuRest
    if (!rest) {
      throw new Error('Feishu REST client is not connected.')
    }
    const key = input.attachment.feishuKey
    const type = input.attachment.feishuResourceType ?? (input.attachment.kind === 'image' ? 'image' : 'file')
    if (!key) {
      throw new Error('Missing Feishu attachment resource key.')
    }
    const res = await rest.downloadMessageResource({
      messageId: input.messageId,
      fileKey: key,
      type,
      maxBytes: input.maxBytes,
      signal: input.signal
    })
    return { bytes: res.bytes, contentType: res.contentType }
  }
  const tg = clients.telegram
  if (!tg) {
    throw new Error('Telegram bot client is not connected.')
  }
  const fileId = input.attachment.telegramFileId
  if (!fileId) {
    throw new Error('Missing Telegram attachment file_id.')
  }
  const res = await tg.downloadFile({
    fileId,
    maxBytes: input.maxBytes,
    signal: input.signal
  })
  const fallbackName =
    input.attachment.fileName && !/^telegram-(?:photo|document|voice|audio)\./i.test(input.attachment.fileName)
      ? input.attachment.fileName
      : basename(res.filePath) || input.attachment.fileName
  return { bytes: res.bytes, contentType: res.contentType, resolvedFileName: fallbackName }
}

export async function deliverImMediaAttachment(
  clients: ActiveImClients,
  input: {
    channel: ImBridgeChannelId
    dmChatId: string
    replyToMessageId?: string
    kind: 'image' | 'file'
    bytes: Uint8Array
    fileName: string
    mediaType: string
    caption?: string
    signal?: AbortSignal
  }
): Promise<string | null> {
  if (input.channel === 'feishu') {
    const rest = clients.feishuRest
    if (!rest) {
      return null
    }
    let key: string
    if (input.kind === 'image') {
      const up = await rest.uploadImage({
        bytes: input.bytes,
        fileName: input.fileName,
        contentType: input.mediaType,
        signal: input.signal
      })
      key = up.imageKey
    } else {
      const up = await rest.uploadFile({
        bytes: input.bytes,
        fileName: input.fileName,
        contentType: input.mediaType,
        signal: input.signal
      })
      key = up.fileKey
    }
    const sent = await rest.sendMediaMessage({
      receiveId: input.dmChatId,
      msgType: input.kind,
      key,
      replyToMessageId: input.replyToMessageId,
      signal: input.signal
    })
    if (input.caption?.trim()) {
      await rest
        .sendTextMessage(input.dmChatId, input.caption.trim(), 'chat_id', input.signal)
        .catch(() => undefined)
    }
    clients.markOutbound('feishu')
    return sent.messageId || null
  }
  const tg = clients.telegram
  if (!tg) {
    return null
  }
  const replyNum =
    input.replyToMessageId && /^\d+$/.test(input.replyToMessageId)
      ? Number.parseInt(input.replyToMessageId, 10)
      : undefined
  const preferPhoto =
    input.kind === 'image' && input.mediaType !== 'image/gif' && input.mediaType !== 'image/webp'
  const basePayload = {
    chatId: input.dmChatId,
    bytes: input.bytes,
    fileName: input.fileName,
    contentType: input.mediaType,
    caption: input.caption,
    ...(replyNum ? { replyToMessageId: replyNum } : {}),
    signal: input.signal
  }
  let sent: { messageId: number }
  if (preferPhoto) {
    try {
      sent = await tg.sendMedia({ ...basePayload, kind: 'photo' })
    } catch (err) {
      if (
        err instanceof TelegramApiError &&
        err.statusCode === 400 &&
        /PHOTO_INVALID_DIMENSIONS|PHOTO_EXT_INVALID|IMAGE_PROCESS_FAILED|PHOTO_SAVE_FILE_INVALID|PHOTO_TOO_BIG/i.test(
          err.message
        )
      ) {
        sent = await tg.sendMedia({ ...basePayload, kind: 'document' })
      } else {
        throw err
      }
    }
  } else {
    sent = await tg.sendMedia({ ...basePayload, kind: 'document' })
  }
  clients.markOutbound('telegram')
  return sent.messageId ? String(sent.messageId) : null
}
