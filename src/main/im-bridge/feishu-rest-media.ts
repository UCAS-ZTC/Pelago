// Feishu/Lark media download & multipart upload helpers (message resources, images, files).
import { extname } from 'node:path'
import type { UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
import { classifyFeishuApiError, isFeishuReplyFallbackAllowed } from './feishu-api-diagnostics'
import { parseJsonRecord, toJsonRecord } from './feishu-ws-frame-reassembler'
import {
  buildMultipartFormData,
  readBoundedResponseBytes,
  withTotalTimeoutSignal
} from './im-bridge-multipart'

const EXPIRED_TOKEN_CODES = new Set([99991661, 99991663, 99991664])
const MEDIA_TIMEOUT_MS = 35_000
const MAX_JSON_RESPONSE_BYTES = 64 * 1024
const SAFE_FEISHU_ID_RE = /^[A-Za-z0-9._-]{3,160}$/

export function assertSafeFeishuPathToken(raw: string, label: string): string {
  const cleaned = raw.trim()
  if (!cleaned || cleaned === '.' || cleaned === '..' || !SAFE_FEISHU_ID_RE.test(cleaned)) {
    throw new Error(`Invalid Feishu ${label}.`)
  }
  return cleaned
}

export type FeishuMediaContext = {
  baseUrl: string
  allowPrivateNetwork: boolean
  fetchUpstream: UpstreamFetchFn
  getTenantAccessToken: (signal?: AbortSignal, failedToken?: string) => Promise<string>
  redactSecret: (text: string) => string
  requestAuthed: (
    method: 'POST' | 'PATCH',
    path: string,
    payload: Record<string, unknown>,
    signal?: AbortSignal
  ) => Promise<Record<string, unknown>>
}

export type FeishuUploadFileType = 'pdf' | 'doc' | 'xls' | 'ppt' | 'stream'

export function inferFeishuFileType(fileName: string): FeishuUploadFileType {
  const ext = extname(fileName).toLowerCase()
  if (ext === '.pdf') {
    return 'pdf'
  }
  if (ext === '.doc' || ext === '.docx') {
    return 'doc'
  }
  if (ext === '.xls' || ext === '.xlsx') {
    return 'xls'
  }
  if (ext === '.ppt' || ext === '.pptx') {
    return 'ppt'
  }
  return 'stream'
}

export async function downloadFeishuMessageResource(
  ctx: FeishuMediaContext,
  input: {
    messageId: string
    fileKey: string
    type: 'image' | 'file'
    maxBytes: number
    signal?: AbortSignal
  },
  failedToken?: string
): Promise<{ bytes: Uint8Array; contentType: string | null }> {
  const safeMsgId = assertSafeFeishuPathToken(input.messageId, 'message_id')
  const safeFileKey = assertSafeFeishuPathToken(input.fileKey, 'file_key')
  const token = await ctx.getTenantAccessToken(input.signal, failedToken)
  const path =
    `/open-apis/im/v1/messages/${encodeURIComponent(safeMsgId)}` +
    `/resources/${encodeURIComponent(safeFileKey)}?type=${input.type}`
  const bounded = withTotalTimeoutSignal(input.signal, MEDIA_TIMEOUT_MS)
  let res: Response
  let contentType: string | null
  let bytes: Uint8Array
  try {
    try {
      res = await ctx.fetchUpstream({
        url: `${ctx.baseUrl}${path}`,
        method: 'GET',
        headers: { authorization: `Bearer ${token}` },
        signal: bounded.signal,
        allowPrivateNetwork: ctx.allowPrivateNetwork,
        connectTimeoutMs: MEDIA_TIMEOUT_MS
      })
    } catch (err) {
      throw new Error(
        ctx.redactSecret(`Feishu media download error: ${err instanceof Error ? err.message : String(err)}`)
      )
    }
    contentType = res.headers.get('content-type')
    if (!res.ok) {
      const errBytes = await readBoundedResponseBytes(res, MAX_JSON_RESPONSE_BYTES, bounded.signal).catch(
        () => new Uint8Array()
      )
      const rawText = Buffer.from(errBytes).toString('utf8')
      const parsed = parseJsonRecord(rawText)
      const code = typeof parsed?.code === 'number' ? parsed.code : undefined
      if (!failedToken && code !== undefined && EXPIRED_TOKEN_CODES.has(code)) {
        return downloadFeishuMessageResource(ctx, input, token)
      }
      const msg = typeof parsed?.msg === 'string' ? parsed.msg : res.statusText || `HTTP ${res.status}`
      throw classifyFeishuApiError({
        httpStatus: res.status,
        apiCode: code,
        msg,
        rawBody: rawText,
        fallbackMessage: ctx.redactSecret(`Feishu media download failed (${code ?? res.status}): ${msg}`)
      })
    }
    try {
      bytes = await readBoundedResponseBytes(res, input.maxBytes, bounded.signal)
    } catch (err) {
      throw new Error(ctx.redactSecret(err instanceof Error ? err.message : String(err)))
    }
  } finally {
    bounded.dispose()
  }
  const hasDisposition = Boolean(res.headers.get('content-disposition'))
  if (!hasDisposition && contentType && /application\/json/i.test(contentType) && bytes.byteLength <= 16_384) {
    const rawText = Buffer.from(bytes).toString('utf8')
    const parsed = parseJsonRecord(rawText)
    const code = typeof parsed?.code === 'number' ? parsed.code : undefined
    if (!failedToken && code !== undefined && EXPIRED_TOKEN_CODES.has(code)) {
      return downloadFeishuMessageResource(ctx, input, token)
    }
    if (code !== undefined && code !== 0 && typeof parsed?.msg === 'string') {
      throw classifyFeishuApiError({
        httpStatus: res.status,
        apiCode: code,
        msg: parsed.msg,
        rawBody: rawText,
        fallbackMessage: ctx.redactSecret(`Feishu media download failed (${code}): ${parsed.msg}`)
      })
    }
  }
  return { bytes, contentType }
}

async function uploadFeishuMultipart(
  ctx: FeishuMediaContext,
  path: string,
  multipart: { contentType: string; body: Uint8Array },
  signal?: AbortSignal,
  failedToken?: string
): Promise<Record<string, unknown>> {
  const token = await ctx.getTenantAccessToken(signal, failedToken)
  const bounded = withTotalTimeoutSignal(signal, MEDIA_TIMEOUT_MS)
  let res: Response
  let rawText: string
  try {
    try {
      res = await ctx.fetchUpstream({
        url: `${ctx.baseUrl}${path}`,
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': multipart.contentType
        },
        body: multipart.body,
        signal: bounded.signal,
        allowPrivateNetwork: ctx.allowPrivateNetwork,
        connectTimeoutMs: MEDIA_TIMEOUT_MS
      })
    } catch (err) {
      throw new Error(
        ctx.redactSecret(`Feishu upload ${path} error: ${err instanceof Error ? err.message : String(err)}`)
      )
    }
    try {
      const bodyBytes = await readBoundedResponseBytes(res, MAX_JSON_RESPONSE_BYTES, bounded.signal)
      rawText = Buffer.from(bodyBytes).toString('utf8')
    } catch (err) {
      throw new Error(
        ctx.redactSecret(`Feishu upload ${path} error: ${err instanceof Error ? err.message : String(err)}`)
      )
    }
  } finally {
    bounded.dispose()
  }
  const parsed = parseJsonRecord(rawText)
  const code = typeof parsed?.code === 'number' ? parsed.code : undefined
  if (!failedToken && code !== undefined && EXPIRED_TOKEN_CODES.has(code)) {
    return uploadFeishuMultipart(ctx, path, multipart, signal, token)
  }
  if (!res.ok || (code !== undefined && code !== 0)) {
    const msg = typeof parsed?.msg === 'string' ? parsed.msg : res.statusText || `HTTP ${res.status}`
    throw classifyFeishuApiError({
      httpStatus: res.status,
      apiCode: code,
      msg,
      rawBody: rawText,
      fallbackMessage: ctx.redactSecret(`Feishu upload ${path} failed (${code ?? res.status}): ${msg}`)
    })
  }
  return toJsonRecord(parsed?.data) ?? {}
}

export async function uploadFeishuImage(
  ctx: FeishuMediaContext,
  input: { bytes: Uint8Array; fileName: string; contentType: string; signal?: AbortSignal }
): Promise<{ imageKey: string }> {
  const form = buildMultipartFormData([
    { name: 'image_type', value: 'message' },
    {
      name: 'image',
      filename: input.fileName,
      contentType: input.contentType,
      bytes: input.bytes
    }
  ])
  const data = await uploadFeishuMultipart(ctx, '/open-apis/im/v1/images', form, input.signal)
  const imageKey = typeof data.image_key === 'string' ? data.image_key.trim() : ''
  if (!imageKey) {
    throw new Error('Feishu image upload returned no image_key.')
  }
  return { imageKey }
}

export async function uploadFeishuFile(
  ctx: FeishuMediaContext,
  input: {
    bytes: Uint8Array
    fileName: string
    contentType: string
    fileType?: FeishuUploadFileType
    signal?: AbortSignal
  }
): Promise<{ fileKey: string }> {
  const form = buildMultipartFormData([
    { name: 'file_type', value: input.fileType ?? inferFeishuFileType(input.fileName) },
    { name: 'file_name', value: input.fileName },
    {
      name: 'file',
      filename: input.fileName,
      contentType: input.contentType,
      bytes: input.bytes
    }
  ])
  const data = await uploadFeishuMultipart(ctx, '/open-apis/im/v1/files', form, input.signal)
  const fileKey = typeof data.file_key === 'string' ? data.file_key.trim() : ''
  if (!fileKey) {
    throw new Error('Feishu file upload returned no file_key.')
  }
  return { fileKey }
}

export async function sendFeishuMediaMessage(
  ctx: FeishuMediaContext,
  input: {
    receiveId: string
    msgType: 'image' | 'file'
    key: string
    replyToMessageId?: string
    receiveIdType?: 'chat_id' | 'open_id'
    signal?: AbortSignal
  }
): Promise<{ messageId: string }> {
  const content = input.msgType === 'image' ? { image_key: input.key } : { file_key: input.key }
  if (input.replyToMessageId) {
    try {
      const safeReplyId = assertSafeFeishuPathToken(input.replyToMessageId, 'reply_message_id')
      const replied = await ctx.requestAuthed(
        'POST',
        `/open-apis/im/v1/messages/${encodeURIComponent(safeReplyId)}/reply`,
        { msg_type: input.msgType, content: JSON.stringify(content) },
        input.signal
      )
      return { messageId: typeof replied.message_id === 'string' ? replied.message_id : '' }
    } catch (err) {
      if (!isFeishuReplyFallbackAllowed(err)) {
        throw err
      }
      // Fallback to direct chat delivery only when parent reply target is unavailable.
    }
  }
  const data = await ctx.requestAuthed(
    'POST',
    `/open-apis/im/v1/messages?receive_id_type=${input.receiveIdType ?? 'chat_id'}`,
    { receive_id: input.receiveId, msg_type: input.msgType, content: JSON.stringify(content) },
    input.signal
  )
  return { messageId: typeof data.message_id === 'string' ? data.message_id : '' }
}
