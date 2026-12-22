// Telegram Bot API media helpers: getFile + safe bounded file download + multipart sendPhoto/sendDocument.
import { z } from 'zod'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
import { buildMultipartFormData, readBoundedResponseBytes, type MultipartField } from './im-bridge-multipart'
import {
  TelegramApiEnvelopeSchema,
  TelegramApiError,
  TelegramMessageSchema,
  type TelegramMessage
} from './telegram-bot-types'
import { markdownToTelegramHtml } from './telegram-html-format'

const MEDIA_TIMEOUT_MS = 35_000
const TELEGRAM_CAPTION_MAX_CHARS = 980

const TelegramFileSchema = z.looseObject({
  file_id: z.string(),
  file_unique_id: z.string().optional(),
  file_size: z.number().optional(),
  file_path: z.string().optional()
})

export type TelegramFileInfo = z.infer<typeof TelegramFileSchema>

export type TelegramMediaContext = {
  baseUrl: string
  botToken: string
  allowPrivateNetwork: boolean
  fetchUpstream: UpstreamFetchFn
  redactToken: (text: string) => string
  callMethod: <T>(
    method: string,
    schema: z.ZodType<T>,
    payload?: Record<string, unknown>,
    options?: { signal?: AbortSignal; timeoutMs?: number }
  ) => Promise<T>
}

export function validateTelegramFilePath(raw: string): string {
  const cleaned = raw.trim()
  if (
    !cleaned ||
    cleaned.startsWith('/') ||
    cleaned.startsWith('\\') ||
    cleaned.includes('://') ||
    /[\p{Cc}?#]/u.test(cleaned)
  ) {
    throw new Error('Telegram returned an unsafe file_path.')
  }
  const segments = cleaned.split('/')
  if (segments.some((seg) => !seg || seg === '.' || seg === '..' || seg.includes('\\'))) {
    throw new Error('Telegram returned a path-traversal file_path.')
  }
  return segments.map((seg) => encodeURIComponent(seg)).join('/')
}

export function getTelegramFile(
  ctx: TelegramMediaContext,
  fileId: string,
  signal?: AbortSignal
): Promise<TelegramFileInfo> {
  return ctx.callMethod('getFile', TelegramFileSchema, { file_id: fileId }, { signal })
}

export async function downloadTelegramFile(
  ctx: TelegramMediaContext,
  input: { fileId: string; maxBytes: number; signal?: AbortSignal }
): Promise<{ bytes: Uint8Array; filePath: string; contentType: string | null }> {
  const info = await getTelegramFile(ctx, input.fileId, input.signal)
  if (!info.file_path) {
    throw new Error('Telegram getFile response did not include file_path.')
  }
  if (typeof info.file_size === 'number' && info.file_size > input.maxBytes) {
    throw new Error(`Attachment exceeds size limit (${info.file_size} > ${input.maxBytes} bytes).`)
  }
  const safeEncodedPath = validateTelegramFilePath(info.file_path)
  const url = `${ctx.baseUrl}/file/bot${ctx.botToken}/${safeEncodedPath}`
  let res: Response
  let bytes: Uint8Array
  try {
    res = await ctx.fetchUpstream({
      url,
      method: 'GET',
      headers: {},
      signal: input.signal,
      allowPrivateNetwork: ctx.allowPrivateNetwork,
      connectTimeoutMs: MEDIA_TIMEOUT_MS
    })
    if (!res.ok) {
      throw new TelegramApiError(res.status, `Telegram file download failed (${res.status}).`)
    }
    bytes = await readBoundedResponseBytes(res, input.maxBytes)
  } catch (err) {
    if (err instanceof TelegramApiError) {
      throw err
    }
    const msg = ctx.redactToken(err instanceof Error ? err.message : String(err))
    throw new Error(`Telegram file download error: ${msg}`)
  }
  return { bytes, filePath: info.file_path, contentType: res.headers.get('content-type') }
}

export async function sendTelegramMediaUpload(
  ctx: TelegramMediaContext,
  input: {
    kind: 'photo' | 'document'
    chatId: string | number
    bytes: Uint8Array
    fileName: string
    contentType: string
    caption?: string
    replyToMessageId?: number
    signal?: AbortSignal
  }
): Promise<{ messageId: number }> {
  const method = input.kind === 'photo' ? 'sendPhoto' : 'sendDocument'
  const fields: MultipartField[] = [
    { name: 'chat_id', value: String(input.chatId) },
    {
      name: input.kind,
      filename: input.fileName,
      contentType: input.contentType,
      bytes: input.bytes
    }
  ]
  if (input.caption?.trim()) {
    const safeCaption = sliceAtCodeUnitLimit(input.caption.trim(), TELEGRAM_CAPTION_MAX_CHARS)
    fields.push({ name: 'caption', value: markdownToTelegramHtml(safeCaption) })
    fields.push({ name: 'parse_mode', value: 'HTML' })
  }
  if (input.replyToMessageId) {
    fields.push({
      name: 'reply_parameters',
      value: JSON.stringify({
        message_id: input.replyToMessageId,
        allow_sending_without_reply: true
      })
    })
  }
  const form = buildMultipartFormData(fields)
  const url = `${ctx.baseUrl}/bot${ctx.botToken}/${method}`
  let res: Response
  let raw: string
  try {
    res = await ctx.fetchUpstream({
      url,
      method: 'POST',
      headers: { 'content-type': form.contentType },
      body: form.body,
      signal: input.signal,
      allowPrivateNetwork: ctx.allowPrivateNetwork,
      connectTimeoutMs: MEDIA_TIMEOUT_MS
    })
    const rawBytes = await readBoundedResponseBytes(res, 64 * 1024)
    raw = Buffer.from(rawBytes).toString('utf8')
  } catch (err) {
    const msg = ctx.redactToken(err instanceof Error ? err.message : String(err))
    throw new Error(`Telegram ${method} transport error: ${msg}`)
  }
  let parsedJson: unknown
  try {
    parsedJson = JSON.parse(raw)
  } catch {
    parsedJson = null
  }
  const env = TelegramApiEnvelopeSchema.safeParse(parsedJson)
  if (!res.ok || !env.success || !env.data.ok) {
    const code = (env.success ? env.data.error_code : undefined) ?? res.status
    const desc = (env.success ? env.data.description : undefined) ?? res.statusText ?? 'Unknown'
    throw new TelegramApiError(
      code,
      `Telegram ${method} failed (${code}): ${ctx.redactToken(desc)}`,
      env.success ? env.data.parameters?.retry_after : undefined
    )
  }
  const validated = TelegramMessageSchema.safeParse(env.data.result)
  const msg: TelegramMessage | null = validated.success ? validated.data : null
  return { messageId: msg?.message_id ?? 0 }
}
