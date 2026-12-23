// Telegram Bot API media helpers: getFile + safe bounded file download + multipart sendPhoto/sendDocument.
import { z } from 'zod'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'
import type { UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
import {
  buildMultipartFormData,
  readBoundedResponseBytes,
  withTotalTimeoutSignal,
  type MultipartField
} from './im-bridge-multipart'
import {
  TelegramApiEnvelopeSchema,
  TelegramApiError,
  TelegramMessageSchema,
  type TelegramMessage
} from './telegram-bot-types'
import {
  formatTelegramCaptionHtml,
  TELEGRAM_MAX_CAPTION_CHARS
} from './telegram-html-format'

const MEDIA_TIMEOUT_MS = 35_000
const TELEGRAM_CAPTION_PARSE_ERR_RE =
  /can't parse entities|caption is too long|unsupported start tag|can't find end tag/i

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
  const bounded = withTotalTimeoutSignal(input.signal, MEDIA_TIMEOUT_MS)
  let res: Response
  let bytes: Uint8Array
  try {
    res = await ctx.fetchUpstream({
      url,
      method: 'GET',
      headers: {},
      signal: bounded.signal,
      allowPrivateNetwork: ctx.allowPrivateNetwork,
      connectTimeoutMs: MEDIA_TIMEOUT_MS
    })
    if (!res.ok) {
      void res.body?.cancel().catch(() => undefined)
      throw new TelegramApiError(res.status, `Telegram file download failed (${res.status}).`)
    }
    bytes = await readBoundedResponseBytes(res, input.maxBytes, bounded.signal)
  } catch (err) {
    if (err instanceof TelegramApiError) {
      throw err
    }
    const msg = ctx.redactToken(err instanceof Error ? err.message : String(err))
    throw new Error(`Telegram file download error: ${msg}`)
  } finally {
    bounded.dispose()
  }
  return { bytes, filePath: info.file_path, contentType: res.headers.get('content-type') }
}

async function postTelegramMediaMultipart(
  ctx: TelegramMediaContext,
  input: {
    kind: 'photo' | 'document'
    chatId: string | number
    bytes: Uint8Array
    fileName: string
    contentType: string
    caption?: string
    useHtmlCaption: boolean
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
    if (input.useHtmlCaption) {
      fields.push({ name: 'caption', value: formatTelegramCaptionHtml(input.caption) })
      fields.push({ name: 'parse_mode', value: 'HTML' })
    } else {
      fields.push({
        name: 'caption',
        value: sliceAtCodeUnitLimit(input.caption.trim(), TELEGRAM_MAX_CAPTION_CHARS)
      })
    }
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
  const bounded = withTotalTimeoutSignal(input.signal, MEDIA_TIMEOUT_MS)
  let res: Response
  let raw: string
  try {
    res = await ctx.fetchUpstream({
      url,
      method: 'POST',
      headers: { 'content-type': form.contentType },
      body: form.body,
      signal: bounded.signal,
      allowPrivateNetwork: ctx.allowPrivateNetwork,
      connectTimeoutMs: MEDIA_TIMEOUT_MS
    })
    const rawBytes = await readBoundedResponseBytes(res, 64 * 1024, bounded.signal)
    raw = Buffer.from(rawBytes).toString('utf8')
  } catch (err) {
    const msg = ctx.redactToken(err instanceof Error ? err.message : String(err))
    throw new Error(`Telegram ${method} transport error: ${msg}`)
  } finally {
    bounded.dispose()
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
  try {
    return await postTelegramMediaMultipart(ctx, { ...input, useHtmlCaption: true })
  } catch (err) {
    if (
      input.caption?.trim() &&
      err instanceof TelegramApiError &&
      err.statusCode === 400 &&
      TELEGRAM_CAPTION_PARSE_ERR_RE.test(err.message)
    ) {
      return postTelegramMediaMultipart(ctx, { ...input, useHtmlCaption: false })
    }
    throw err
  }
}
