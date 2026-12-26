// Pure-Node WeChat iLink opt-in experimental personal channel client (MIN_EMPTY_POLL_MS>=1000, -14 1h cooldown, DLP & SSRF guard).
import type { WeixinQrLoginState } from '../../shared/im-bridge/im-bridge-extended-schemas'
import {
  createGuardedUpstreamFetch,
  type UpstreamFetchFn
} from '../model-fabric/model-fabric-pinned-fetch'
import {
  createGuardedWeixinFetch,
  downloadWeixinCdnMedia,
  encryptWeixinDlpAttachment,
  fetchWeixinQrCode,
  pollWeixinQrStatus,
  redactWeixinError,
  sendWeixinDlpText,
  type WeixinIlinkCredentials
} from './weixin-ilink-api'
import {
  assertWeixinExperimentalConsent,
  isWeixinStaleTokenResponse,
  randomWechatUin,
  WEIXIN_ILINK_API_BASE,
  WEIXIN_ILINK_CDN_BASE,
  WEIXIN_MIN_EMPTY_POLL_MS,
  WEIXIN_STALE_TOKEN_COOLDOWN_MS
} from './weixin-ilink-crypto'

export type { WeixinIlinkCredentials } from './weixin-ilink-api'

export type WeixinInboundEvent = {
  messageId: string
  fromUserId: string
  text: string
  contextToken: string
  createTimeMs: number
}

export type WeixinIlinkClientOptions = {
  experimentalWeixinConsentAccepted: boolean
  baseUrl?: string
  cdnBaseUrl?: string
  allowPrivateNetwork?: boolean
  credentials?: WeixinIlinkCredentials | null
  pairedUserId?: string | null
  fetchFn?: typeof fetch
  fetchUpstream?: UpstreamFetchFn
  now?: () => number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  collectSecrets?: () => Promise<string[]>
  onStatus?: (state: 'connecting' | 'connected' | 'disconnected' | 'error', error?: string) => void
  onCredentials?: (creds: WeixinIlinkCredentials) => Promise<void> | void
  onInboundMessage?: (msg: WeixinInboundEvent) => Promise<void> | void
  onPairAttempt?: (input: { userId: string; rawCode: string }) => Promise<{ ok: boolean; replyText: string }>
}

type RawWeixinItem = { type?: number; text_item?: { text?: string } }
type RawWeixinMessage = {
  message_id?: string | number
  message_type?: number
  from_user_id?: string
  create_time_ms?: number
  context_token?: string
  item_list?: RawWeixinItem[]
}

const BASE_INFO = { channel_version: '0.1.0' }
const MSG_TYPE_USER = 1
const ITEM_TYPE_TEXT = 1
const MAX_SEEN_IDS = 1024

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) { resolve(); return }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, ms)
    timer.unref?.()
    const onAbort = () => { clearTimeout(timer); resolve() }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export class WeixinIlinkClient {
  private readonly fetchFn: typeof fetch
  private readonly now: () => number
  private readonly sleep: (ms: number, signal?: AbortSignal) => Promise<void>
  private readonly apiBase: string
  private readonly cdnBase: string
  private readonly seenIds = new Set<string>()
  private readonly contextTokens = new Map<string, string>()
  private consentAccepted: boolean
  private credentials: WeixinIlinkCredentials | null
  private pairedUserId: string | null
  private cursor = ''
  private qrToken: string | null = null
  private qrUrl: string | null = null
  private cooldownUntil = 0
  private running = false
  private abortCtrl: AbortController | null = null

  constructor(private readonly opts: WeixinIlinkClientOptions) {
    this.consentAccepted = opts.experimentalWeixinConsentAccepted === true
    this.apiBase = (opts.baseUrl ?? WEIXIN_ILINK_API_BASE).replace(/\/+$/, '')
    this.cdnBase = (opts.cdnBaseUrl ?? WEIXIN_ILINK_CDN_BASE).replace(/\/+$/, '')
    this.credentials = opts.credentials ?? null
    this.pairedUserId = opts.pairedUserId ?? null
    this.fetchFn =
      opts.fetchFn ??
      createGuardedWeixinFetch(opts.fetchUpstream ?? createGuardedUpstreamFetch(), opts.allowPrivateNetwork === true)
    this.now = opts.now ?? Date.now
    this.sleep = opts.sleep ?? defaultSleep
  }

  getCooldownUntil(): number { return this.cooldownUntil }
  isInStaleTokenCooldown(): boolean { return this.cooldownUntil > this.now() }
  setPairedUserId(userId: string | null): void { this.pairedUserId = userId }

  setConsentAccepted(accepted: boolean): void {
    this.consentAccepted = accepted
    if (!accepted) { this.stop() }
  }

  private async resolveSecrets(extra?: readonly string[]): Promise<string[]> {
    const list = extra ? [...extra] : []
    if (this.credentials?.botToken) { list.push(this.credentials.botToken) }
    if (this.opts.collectSecrets) {
      list.push(...(await this.opts.collectSecrets().catch(() => [])))
    }
    return [...new Set(list)]
  }

  async startQrLogin(): Promise<WeixinQrLoginState> {
    assertWeixinExperimentalConsent(this.consentAccepted)
    const { qrToken, qrUrl } = await fetchWeixinQrCode(this.fetchFn, this.apiBase)
    this.qrToken = qrToken
    this.qrUrl = qrUrl
    return { status: 'wait', qrUrl }
  }

  async pollQrLoginStatus(): Promise<WeixinQrLoginState> {
    assertWeixinExperimentalConsent(this.consentAccepted)
    if (!this.qrToken) { throw new Error('No active WeChat iLink QR login session.') }
    const res = await pollWeixinQrStatus(this.fetchFn, this.apiBase, this.qrToken, this.qrUrl)
    if (res.credentials) {
      this.credentials = res.credentials
      if (!this.pairedUserId && res.credentials.userId) { this.pairedUserId = res.credentials.userId }
      this.cooldownUntil = 0
      this.qrToken = null
      await this.opts.onCredentials?.(res.credentials)
    } else if (res.state.status === 'expired') {
      this.qrToken = null
    }
    return res.state
  }

  start(): void {
    assertWeixinExperimentalConsent(this.consentAccepted)
    if (this.running || !this.credentials) { return }
    this.running = true
    this.abortCtrl = new AbortController()
    this.opts.onStatus?.('connecting')
    void this.runPollLoop(this.abortCtrl.signal)
  }

  stop(): void {
    this.running = false
    this.abortCtrl?.abort()
    this.abortCtrl = null
    this.opts.onStatus?.('disconnected')
  }

  async pollOnce(signal?: AbortSignal): Promise<{
    outcome: 'ok' | 'empty' | 'stale_cooldown' | 'error'
    waitMs: number
    processed: number
  }> {
    assertWeixinExperimentalConsent(this.consentAccepted)
    if (!this.credentials) { return { outcome: 'error', waitMs: 5_000, processed: 0 } }
    if (this.isInStaleTokenCooldown()) {
      return { outcome: 'stale_cooldown', waitMs: Math.max(0, this.cooldownUntil - this.now()), processed: 0 }
    }
    const startedAt = this.now()
    const res = await this.fetchFn(`${this.credentials.baseUrl}/ilink/bot/getupdates`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.credentials.botToken}`,
        AuthorizationType: 'ilink_bot_token',
        'X-WECHAT-UIN': randomWechatUin(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ get_updates_buf: this.cursor, base_info: BASE_INFO }),
      signal
    })
    if (!res.ok) {
      throw new Error(redactWeixinError(`WeChat iLink getupdates failed: HTTP ${res.status}`, this.credentials.botToken))
    }
    const body = (await res.json()) as { ret?: number; errcode?: number; get_updates_buf?: string; msgs?: RawWeixinMessage[] }
    if (isWeixinStaleTokenResponse(body)) {
      this.cooldownUntil = this.now() + WEIXIN_STALE_TOKEN_COOLDOWN_MS
      this.opts.onStatus?.('error', 'WeChat iLink token expired (errcode -14); paused for 1 hour. Re-scan QR to resume.')
      return { outcome: 'stale_cooldown', waitMs: WEIXIN_STALE_TOKEN_COOLDOWN_MS, processed: 0 }
    }
    if ((body.errcode ?? 0) !== 0) { return { outcome: 'error', waitMs: 5_000, processed: 0 } }
    if (body.get_updates_buf) { this.cursor = body.get_updates_buf }
    this.opts.onStatus?.('connected')
    const msgs = body.msgs ?? []
    if (msgs.length === 0) {
      const elapsed = Math.max(0, this.now() - startedAt)
      return { outcome: 'empty', waitMs: elapsed < WEIXIN_MIN_EMPTY_POLL_MS ? WEIXIN_MIN_EMPTY_POLL_MS - elapsed : 0, processed: 0 }
    }
    let processed = 0
    for (const raw of msgs) {
      if (await this.processRawMessage(raw)) { processed += 1 }
    }
    return { outcome: 'ok', waitMs: 0, processed }
  }

  private async processRawMessage(raw: RawWeixinMessage): Promise<boolean> {
    if (raw.message_type !== MSG_TYPE_USER || !raw.from_user_id) { return false }
    const msgId = String(raw.message_id ?? '')
    const dedupKey = `${raw.from_user_id}:${msgId}`
    if (msgId && this.seenIds.has(dedupKey)) { return false }
    if (msgId) {
      this.seenIds.add(dedupKey)
      if (this.seenIds.size > MAX_SEEN_IDS) {
        const oldest = this.seenIds.values().next().value
        if (oldest) { this.seenIds.delete(oldest) }
      }
    }
    if (raw.context_token) { this.contextTokens.set(raw.from_user_id, raw.context_token) }
    const text = (raw.item_list ?? [])
      .filter((item) => item.type === ITEM_TYPE_TEXT && item.text_item?.text)
      .map((item) => item.text_item!.text!.trim())
      .join('\n')
      .trim()
    if (!text) { return false }
    if (this.pairedUserId && raw.from_user_id !== this.pairedUserId) { return false }
    const pairMatch = /^\/pair\s+(\d{6})$/i.exec(text)
    if (pairMatch && this.opts.onPairAttempt) {
      const pairRes = await this.opts.onPairAttempt({ userId: raw.from_user_id, rawCode: pairMatch[1]! })
      if (pairRes.ok && !this.pairedUserId) { this.pairedUserId = raw.from_user_id }
      await this.sendTextMessage(raw.from_user_id, pairRes.replyText).catch(() => undefined)
      return true
    }
    await this.opts.onInboundMessage?.({
      messageId: msgId,
      fromUserId: raw.from_user_id,
      text,
      contextToken: raw.context_token || this.contextTokens.get(raw.from_user_id) || '',
      createTimeMs: raw.create_time_ms ?? this.now()
    })
    return true
  }

  private async runPollLoop(signal: AbortSignal): Promise<void> {
    while (this.running && !signal.aborted) {
      try {
        const res = await this.pollOnce(signal)
        if (res.waitMs > 0) { await this.sleep(Math.min(res.waitMs, WEIXIN_STALE_TOKEN_COOLDOWN_MS), signal) }
      } catch (err) {
        if (signal.aborted) { break }
        this.opts.onStatus?.('error', redactWeixinError(err instanceof Error ? err.message : String(err), this.credentials?.botToken))
        await this.sleep(2_000, signal)
      }
    }
    this.running = false
  }

  downloadCdnMedia(input: { encryptQueryParam?: string; fullUrl?: string; aesKeyRaw?: string }): Promise<Buffer> {
    assertWeixinExperimentalConsent(this.consentAccepted)
    return downloadWeixinCdnMedia(this.fetchFn, this.cdnBase, input)
  }

  async sendTextMessage(toUserId: string, text: string, secrets?: readonly string[]): Promise<{ clientId: string }> {
    assertWeixinExperimentalConsent(this.consentAccepted)
    if (!this.credentials) { throw new Error('WeChat iLink is not logged in.') }
    return sendWeixinDlpText({
      fetchFn: this.fetchFn,
      credentials: this.credentials,
      toUserId,
      text,
      contextToken: this.contextTokens.get(toUserId) ?? '',
      secrets: await this.resolveSecrets(secrets)
    })
  }

  async prepareEncryptedOutboundAttachment(input: {
    bytes: Uint8Array; fileName: string; secrets?: readonly string[]
  }): Promise<{ encryptedBytes: Buffer; aesKeyHex: string }> {
    assertWeixinExperimentalConsent(this.consentAccepted)
    return encryptWeixinDlpAttachment({ ...input, secrets: await this.resolveSecrets(input.secrets) })
  }
}
