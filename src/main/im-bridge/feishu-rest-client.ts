// Pure-TypeScript Feishu/Lark official REST client (tenant token cache, messages, Card JSON 2.0 PATCH).
import { resolveFeishuBaseUrl, type FeishuDomain } from '../../shared/im-bridge/im-bridge-schemas'
import {
  createGuardedUpstreamFetch,
  type UpstreamFetchFn
} from '../model-fabric/model-fabric-pinned-fetch'
import type { FeishuCard20Document } from './feishu-card-builder'
import {
  assertSafeFeishuPathToken,
  downloadFeishuMessageResource,
  sendFeishuMediaMessage,
  uploadFeishuFile,
  uploadFeishuImage,
  type FeishuMediaContext,
  type FeishuUploadFileType
} from './feishu-rest-media'
import { parseJsonRecord, toJsonRecord } from './feishu-ws-frame-reassembler'

export {
  buildFeishuCard20,
  type FeishuCard20Document,
  type FeishuCardButton,
  type FeishuCardTemplate
} from './feishu-card-builder'

const TOKEN_REFRESH_MARGIN_MS = 10 * 60_000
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
  if (!rec) {
    return {}
  }
  return {
    code: typeof rec.code === 'number' ? rec.code : undefined,
    msg: typeof rec.msg === 'string' ? rec.msg : undefined,
    tenant_access_token:
      typeof rec.tenant_access_token === 'string' ? rec.tenant_access_token : undefined,
    expire: typeof rec.expire === 'number' ? rec.expire : undefined,
    data: toJsonRecord(rec.data) ?? undefined
  }
}

function raceWithCallerSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise
  }
  if (signal.aborted) {
    return Promise.reject(
      signal.reason instanceof Error ? signal.reason : new Error('Request aborted.')
    )
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(signal.reason instanceof Error ? signal.reason : new Error('Request aborted.'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort)
        resolve(val)
      },
      (err) => {
        signal.removeEventListener('abort', onAbort)
        reject(err)
      }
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
    return this.opts.appSecret ? text.split(this.opts.appSecret).join('[REDACTED]') : text
  }

  private invalidateTokenIfMatches(failedToken: string): void {
    if (this.cachedToken && this.cachedToken.value === failedToken) {
      this.cachedToken = null
    }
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
      try {
        const body = textEncoder.encode(
          JSON.stringify({ app_id: this.opts.appId, app_secret: this.opts.appSecret })
        )
        const res = await this.fetchUpstream({
          url: `${this.baseUrl}/open-apis/auth/v3/tenant_access_token/internal`,
          method: 'POST',
          headers: { 'content-type': 'application/json; charset=utf-8' },
          body,
          allowPrivateNetwork: this.allowPrivateNetwork,
          connectTimeoutMs: 15_000
        })
        const parsed = parseApiResult(await res.text())
        if (!res.ok || parsed.code !== 0 || !parsed.tenant_access_token) {
          const msg = parsed.msg ?? `HTTP ${res.status}`
          throw new Error(this.redactSecret(`Feishu tenant_access_token failed: ${msg}`))
        }
        const ttlMs = Math.max(60_000, (parsed.expire ?? 7200) * 1000 - TOKEN_REFRESH_MARGIN_MS)
        if (epoch >= (this.cachedToken?.epoch ?? 0)) {
          this.cachedToken = {
            value: parsed.tenant_access_token,
            expiresAt: Date.now() + ttlMs,
            epoch
          }
        }
        return parsed.tenant_access_token
      } finally {
        if (this.inflightToken?.epoch === epoch) {
          this.inflightToken = null
        }
      }
    })()
    this.inflightToken = { promise, epoch }
    return raceWithCallerSignal(promise, signal)
  }

  private async requestAuthed(
    method: 'POST' | 'PATCH',
    path: string,
    payload: Record<string, unknown>,
    signal?: AbortSignal,
    failedToken?: string
  ): Promise<Record<string, unknown>> {
    const token = await this.getTenantAccessToken(signal, failedToken)
    const res = await this.fetchUpstream({
      url: `${this.baseUrl}${path}`,
      method,
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json; charset=utf-8'
      },
      body: textEncoder.encode(JSON.stringify(payload)),
      signal,
      allowPrivateNetwork: this.allowPrivateNetwork,
      connectTimeoutMs: 15_000
    })
    const parsed = parseApiResult(await res.text())
    if (!failedToken && typeof parsed.code === 'number' && EXPIRED_TOKEN_CODES.has(parsed.code)) {
      return this.requestAuthed(method, path, payload, signal, token)
    }
    if (res.status === 429 || parsed.code === 99991400) {
      const rawReset = res.headers.get('x-ogw-ratelimit-reset')?.trim()
      const parsedReset = rawReset ? Number(rawReset) : Number.NaN
      const resetSec = Number.isFinite(parsedReset) && parsedReset > 0 ? parsedReset : 1
      throw new Error(`Feishu rate limited (retry after ${resetSec}s).`)
    }
    if (!res.ok || (typeof parsed.code === 'number' && parsed.code !== 0)) {
      throw new Error(
        this.redactSecret(
          `Feishu API ${method} ${path} failed (${parsed.code ?? res.status}): ${parsed.msg ?? res.statusText}`
        )
      )
    }
    return parsed.data ?? {}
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
    parentMessageId: string,
    msgType: 'text' | 'interactive',
    content: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<{ messageId: string }> {
    const safeId = assertSafeFeishuPathToken(parentMessageId, 'parent_message_id')
    const data = await this.requestAuthed(
      'POST',
      `/open-apis/im/v1/messages/${encodeURIComponent(safeId)}/reply`,
      { msg_type: msgType, content: JSON.stringify(content) },
      signal
    )
    return { messageId: typeof data.message_id === 'string' ? data.message_id : '' }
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

  downloadMessageResource = (input: {
    messageId: string
    fileKey: string
    type: 'image' | 'file'
    maxBytes: number
    signal?: AbortSignal
  }) => downloadFeishuMessageResource(this.mediaCtx(), input)

  uploadImage = (input: { bytes: Uint8Array; fileName: string; contentType: string; signal?: AbortSignal }) =>
    uploadFeishuImage(this.mediaCtx(), input)

  uploadFile = (input: {
    bytes: Uint8Array
    fileName: string
    contentType: string
    fileType?: FeishuUploadFileType
    signal?: AbortSignal
  }) => uploadFeishuFile(this.mediaCtx(), input)

  sendMediaMessage = (input: {
    receiveId: string
    msgType: 'image' | 'file'
    key: string
    replyToMessageId?: string
    receiveIdType?: 'chat_id' | 'open_id'
    signal?: AbortSignal
  }) => sendFeishuMediaMessage(this.mediaCtx(), input)
}
