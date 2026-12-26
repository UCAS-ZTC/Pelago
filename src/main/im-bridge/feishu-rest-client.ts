// Pure-TypeScript Feishu/Lark official REST client (tenant token cache, messages, Card JSON 2.0 PATCH).
import { resolveFeishuBaseUrl, type FeishuDomain } from '../../shared/im-bridge/im-bridge-schemas'
import {
  createGuardedUpstreamFetch,
  type UpstreamFetchFn
} from '../model-fabric/model-fabric-pinned-fetch'
import type { FeishuCard20Document } from './feishu-card-builder'
import { classifyFeishuApiError } from './feishu-api-diagnostics'
import { executeFeishuSendWithOutcome, throwClassifiedFeishuApiError, type FeishuSendOutcome } from './feishu-send-outcome'
import { extractFeishuTopicId } from './feishu-topic-isolation'
export { LarkApiRejectedError, type FeishuSendOutcome } from './feishu-send-outcome'
import {
  assertSafeFeishuPathToken,
  downloadFeishuMessageResource,
  sendFeishuMediaMessage,
  uploadFeishuFile,
  uploadFeishuImage,
  type FeishuMediaContext
} from './feishu-rest-media'
import { parseJsonRecord, toJsonRecord } from './feishu-ws-frame-reassembler'
import { redactFeishuText } from './feishu-ws-endpoint'
import { readBoundedResponseText, withTotalTimeoutSignal } from './im-bridge-multipart'

export {
  buildFeishuCard20,
  type FeishuCard20Document,
  type FeishuCardButton,
  type FeishuCardTemplate
} from './feishu-card-builder'

const TOKEN_REFRESH_MARGIN_MS = 10 * 60_000
const REST_TOTAL_TIMEOUT_MS = 20_000
const MAX_REST_JSON_BYTES = 256 * 1024
const EXPIRED_TOKEN_CODES = new Set([99991661, 99991663, 99991664])
const textEncoder = new TextEncoder()

export type FeishuRestClientOptions = {
  appId: string
  appSecret: string
  domain: FeishuDomain
  customBaseUrl?: string
  allowPrivateNetwork?: boolean
  fetchUpstream?: UpstreamFetchFn
}

type FeishuApiResult = {
  code?: number
  msg?: string
  tenant_access_token?: string
  expire?: number
  data?: Record<string, unknown>
}

function parseApiResult(raw: string): FeishuApiResult {
  const rec = parseJsonRecord(raw)
  if (!rec) { return {} }
  return {
    code: typeof rec.code === 'number' ? rec.code : undefined,
    msg: typeof rec.msg === 'string' ? rec.msg : undefined,
    tenant_access_token: typeof rec.tenant_access_token === 'string' ? rec.tenant_access_token : undefined,
    expire: typeof rec.expire === 'number' ? rec.expire : undefined,
    data: toJsonRecord(rec.data) ?? undefined
  }
}

function raceWithCallerSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) { return promise }
  if (signal.aborted) {
    return Promise.reject(signal.reason instanceof Error ? signal.reason : new Error('Request aborted.'))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason instanceof Error ? signal.reason : new Error('Request aborted.'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (val) => { signal.removeEventListener('abort', onAbort); resolve(val) },
      (err) => { signal.removeEventListener('abort', onAbort); reject(err) }
    )
  })
}

export class FeishuRestClient {
  private readonly baseUrl: string
  private readonly fetchUpstream: UpstreamFetchFn
  private readonly allowPrivateNetwork: boolean
  private cachedToken: { value: string; expiresAt: number; epoch: number } | null = null
  private inflightToken: { promise: Promise<string>; epoch: number } | null = null
  private tokenEpoch = 0

  constructor(private readonly opts: FeishuRestClientOptions) {
    this.baseUrl = resolveFeishuBaseUrl(opts.domain, opts.customBaseUrl)
    this.fetchUpstream = opts.fetchUpstream ?? createGuardedUpstreamFetch()
    this.allowPrivateNetwork = opts.allowPrivateNetwork === true
  }

  private redactSecret(text: string): string {
    const out = redactFeishuText(text, this.opts.appSecret)
    return this.cachedToken?.value ? out.split(this.cachedToken.value).join('[REDACTED]') : out
  }

  private invalidateTokenIfMatches(failedToken: string): void {
    if (this.cachedToken?.value === failedToken) { this.cachedToken = null }
  }

  async getTenantAccessToken(signal?: AbortSignal, failedToken?: string): Promise<string> {
    if (failedToken) {
      this.invalidateTokenIfMatches(failedToken)
    }
    const now = Date.now()
    if (this.cachedToken && now < this.cachedToken.expiresAt) {
      return this.cachedToken.value
    }
    if (this.inflightToken) {
      return raceWithCallerSignal(this.inflightToken.promise, signal)
    }
    this.tokenEpoch += 1
    const epoch = this.tokenEpoch
    const promise = (async () => {
      const bounded = withTotalTimeoutSignal(undefined, REST_TOTAL_TIMEOUT_MS)
      try {
        const body = textEncoder.encode(
          JSON.stringify({ app_id: this.opts.appId, app_secret: this.opts.appSecret })
        )
        const res = await this.fetchUpstream({
          url: `${this.baseUrl}/open-apis/auth/v3/tenant_access_token/internal`,
          method: 'POST',
          headers: { 'content-type': 'application/json; charset=utf-8' },
          body,
          signal: bounded.signal,
          allowPrivateNetwork: this.allowPrivateNetwork,
          connectTimeoutMs: 15_000
        })
        const rawText = await readBoundedResponseText(res, MAX_REST_JSON_BYTES, bounded.signal)
        const parsed = parseApiResult(rawText)
        if (!res.ok || parsed.code !== 0 || !parsed.tenant_access_token) {
          const msg = parsed.msg ?? `HTTP ${res.status}`
          throw classifyFeishuApiError({
            httpStatus: res.status,
            apiCode: parsed.code,
            msg,
            rawBody: rawText,
            fallbackMessage: this.redactSecret(`Feishu tenant_access_token failed: ${msg}`)
          })
        }
        const ttlMs = Math.max(60_000, (parsed.expire ?? 7200) * 1000 - TOKEN_REFRESH_MARGIN_MS)
        if (epoch >= (this.cachedToken?.epoch ?? 0)) {
          this.cachedToken = { value: parsed.tenant_access_token, expiresAt: Date.now() + ttlMs, epoch }
        }
        return parsed.tenant_access_token
      } finally {
        bounded.dispose()
        if (this.inflightToken?.epoch === epoch) {
          this.inflightToken = null
        }
      }
    })()
    this.inflightToken = { promise, epoch }
    return raceWithCallerSignal(promise, signal)
  }

  private async requestAuthed(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    payload?: Record<string, unknown>,
    signal?: AbortSignal,
    failedToken?: string
  ): Promise<Record<string, unknown>> {
    const token = await this.getTenantAccessToken(signal, failedToken)
    const bounded = withTotalTimeoutSignal(signal, REST_TOTAL_TIMEOUT_MS)
    let res: Response
    let rawText: string
    try {
      res = await this.fetchUpstream({
        url: `${this.baseUrl}${path}`,
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(method !== 'GET' ? { 'content-type': 'application/json; charset=utf-8' } : {})
        },
        ...(method !== 'GET' && payload ? { body: textEncoder.encode(JSON.stringify(payload)) } : {}),
        signal: bounded.signal,
        allowPrivateNetwork: this.allowPrivateNetwork,
        connectTimeoutMs: 15_000
      })
      rawText = await readBoundedResponseText(res, MAX_REST_JSON_BYTES, bounded.signal)
    } finally {
      bounded.dispose()
    }
    const parsed = parseApiResult(rawText)
    if (!failedToken && typeof parsed.code === 'number' && EXPIRED_TOKEN_CODES.has(parsed.code)) {
      return this.requestAuthed(method, path, payload, signal, token)
    }
    if (res.status === 429 || parsed.code === 99991400) {
      const parsedReset = Number(res.headers.get('x-ogw-ratelimit-reset')?.trim() ?? '')
      const resetSec = Number.isFinite(parsedReset) && parsedReset > 0 ? parsedReset : 1
      throw classifyFeishuApiError({
        httpStatus: res.status,
        apiCode: parsed.code,
        msg: parsed.msg,
        rawBody: rawText,
        retryAfterSec: resetSec,
        fallbackMessage: `Feishu rate limited (retry after ${resetSec}s).`
      })
    }
    if (!res.ok || (typeof parsed.code === 'number' && parsed.code !== 0)) {
      throwClassifiedFeishuApiError({
        httpStatus: res.status, apiCode: parsed.code, msg: parsed.msg, rawBody: rawText,
        fallbackMessage: this.redactSecret(`Feishu API ${method} ${path} failed (${parsed.code ?? res.status}): ${parsed.msg ?? res.statusText}`),
        classify: classifyFeishuApiError
      })
    }
    return parsed.data ?? (parseJsonRecord(rawText) ?? {})
  }

  getBotInfo(signal?: AbortSignal): Promise<Record<string, unknown>> {
    return this.requestAuthed('GET', '/open-apis/bot/v3/info', undefined, signal)
  }

  probeImChatList(signal?: AbortSignal): Promise<Record<string, unknown>> {
    return this.requestAuthed('GET', '/open-apis/im/v1/chats?page_size=1', undefined, signal)
  }

  async sendTextMessage(
    receiveId: string,
    text: string,
    receiveIdType: 'chat_id' | 'open_id' = 'chat_id',
    signal?: AbortSignal
  ): Promise<{ messageId: string }> {
    const data = await this.requestAuthed(
      'POST',
      `/open-apis/im/v1/messages?receive_id_type=${receiveIdType}`,
      { receive_id: receiveId, msg_type: 'text', content: JSON.stringify({ text }) },
      signal
    )
    return { messageId: typeof data.message_id === 'string' ? data.message_id : '' }
  }

  async sendInteractiveCard(
    receiveId: string,
    card: FeishuCard20Document,
    receiveIdType: 'chat_id' | 'open_id' = 'chat_id',
    signal?: AbortSignal
  ): Promise<{ messageId: string }> {
    const data = await this.requestAuthed(
      'POST',
      `/open-apis/im/v1/messages?receive_id_type=${receiveIdType}`,
      { receive_id: receiveId, msg_type: 'interactive', content: JSON.stringify(card) },
      signal
    )
    return { messageId: typeof data.message_id === 'string' ? data.message_id : '' }
  }

  async replyMessage(
    parentMessageId: string, msgType: 'text' | 'interactive', content: Record<string, unknown>,
    signal?: AbortSignal, options?: { replyInThread?: boolean }
  ): Promise<{ messageId: string; threadId?: string }> {
    const safeId = assertSafeFeishuPathToken(parentMessageId, 'parent_message_id')
    const data = await this.requestAuthed(
      'POST', `/open-apis/im/v1/messages/${encodeURIComponent(safeId)}/reply`,
      { msg_type: msgType, content: JSON.stringify(content), ...(options?.replyInThread ? { reply_in_thread: true } : {}) },
      signal
    )
    const threadId = extractFeishuTopicId(data)
    return { messageId: typeof data.message_id === 'string' ? data.message_id : '', ...(threadId ? { threadId } : {}) }
  }

  sendMessageWithOutcome(input: {
    receiveId: string; text: string; receiveIdType?: 'chat_id' | 'open_id'
    replyToMessageId?: string; replyInThread?: boolean; signal?: AbortSignal
  }): Promise<FeishuSendOutcome> {
    return executeFeishuSendWithOutcome(() =>
      input.replyToMessageId
        ? this.replyMessage(input.replyToMessageId, 'text', { text: input.text }, input.signal, { replyInThread: input.replyInThread })
        : this.sendTextMessage(input.receiveId, input.text, input.receiveIdType ?? 'chat_id', input.signal)
    )
  }

  /** Patches an existing Feishu Interactive Card in-place (e.g. disabling buttons after desktop approval). */
  async patchInteractiveCard(
    messageId: string,
    card: FeishuCard20Document | Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<void> {
    const safeId = assertSafeFeishuPathToken(messageId, 'message_id')
    await this.requestAuthed(
      'PATCH',
      `/open-apis/im/v1/messages/${encodeURIComponent(safeId)}`,
      { content: JSON.stringify(card) },
      signal
    )
  }

  private mediaCtx(): FeishuMediaContext {
    return {
      baseUrl: this.baseUrl,
      allowPrivateNetwork: this.allowPrivateNetwork,
      fetchUpstream: this.fetchUpstream,
      getTenantAccessToken: (s, f) => this.getTenantAccessToken(s, f),
      redactSecret: (t) => this.redactSecret(t),
      requestAuthed: (m, p, body, sig) => this.requestAuthed(m, p, body, sig)
    }
  }

  downloadMessageResource = (input: Parameters<typeof downloadFeishuMessageResource>[1]) =>
    downloadFeishuMessageResource(this.mediaCtx(), input)
  uploadImage = (input: Parameters<typeof uploadFeishuImage>[1]) =>
    uploadFeishuImage(this.mediaCtx(), input)
  uploadFile = (input: Parameters<typeof uploadFeishuFile>[1]) =>
    uploadFeishuFile(this.mediaCtx(), input)
  sendMediaMessage = (input: Parameters<typeof sendFeishuMediaMessage>[1]) =>
    sendFeishuMediaMessage(this.mediaCtx(), input)
}
