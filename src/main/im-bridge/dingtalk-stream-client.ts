// Pure-TS DingTalk Stream Mode WebSocket client (30s Ping/Pong keepalive, Card/Markdown replies & outbound DLP).
import WebSocket from 'ws'
import { redactSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import { withReconnectJitter } from '../../shared/network/reconnect-jitter'
import {
  createGuardedUpstreamFetch,
  type UpstreamFetchFn
} from '../model-fabric/model-fabric-pinned-fetch'
import {
  assertDingTalkAttachmentAllowed,
  sendDingTalkActionCardReply,
  sendDingTalkMarkdownReply,
  type DingTalkActionCardButton,
  type DingTalkReplyContext
} from './dingtalk-stream-reply'
import { readBoundedResponseText, withTotalTimeoutSignal } from './im-bridge-multipart'

export { assertSafeDingTalkWebhookUrl, type DingTalkActionCardButton } from './dingtalk-stream-reply'

export const DINGTALK_API_BASE = 'https://api.dingtalk.com'
export const DINGTALK_PING_INTERVAL_MS = 30_000
export const DINGTALK_PONG_TIMEOUT_MS = 10_000
const STREAM_OPEN_TIMEOUT_MS = 20_000
const textEncoder = new TextEncoder()

export type DingTalkInboundMessage = {
  messageId: string
  conversationId: string
  conversationType: '1' | '2'
  isPrivateChat: boolean
  senderStaffId: string
  senderNick?: string
  text: string
  sessionWebhook: string
  createAt: number
}

export type DingTalkStreamCallbacks = {
  onStatus: (state: 'connecting' | 'connected' | 'disconnected' | 'error', error?: string) => void
  onMessage: (msg: DingTalkInboundMessage) => Promise<void> | void
}

export type DingTalkStreamClientOptions = {
  clientId: string
  clientSecret: string
  apiBaseUrl?: string
  allowPrivateNetwork?: boolean
  pingIntervalMs?: number
  pongTimeoutMs?: number
  fetchUpstream?: UpstreamFetchFn
  createWebSocket?: (url: string) => WebSocket
  collectSecrets?: () => Promise<string[]>
  callbacks: DingTalkStreamCallbacks
}

type StreamFrame = {
  type?: string
  headers?: Record<string, string>
  data?: string
}

export class DingTalkStreamClient {
  private readonly apiBase: string
  private readonly fetchUpstream: UpstreamFetchFn
  private readonly allowPrivateNetwork: boolean
  private readonly pingIntervalMs: number
  private readonly pongTimeoutMs: number
  private socket: WebSocket | null = null
  private connectAbort: AbortController | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private pongTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectAttempts = 0
  private runEpoch = 0
  private stopped = true

  constructor(private readonly opts: DingTalkStreamClientOptions) {
    this.apiBase = (opts.apiBaseUrl ?? DINGTALK_API_BASE).replace(/\/+$/, '')
    this.fetchUpstream = opts.fetchUpstream ?? createGuardedUpstreamFetch()
    this.allowPrivateNetwork = opts.allowPrivateNetwork === true
    this.pingIntervalMs = Math.max(1_000, opts.pingIntervalMs ?? DINGTALK_PING_INTERVAL_MS)
    this.pongTimeoutMs = Math.max(1_000, opts.pongTimeoutMs ?? DINGTALK_PONG_TIMEOUT_MS)
  }

  private redact(text: string): string {
    const clean = this.opts.clientSecret
      ? text.split(this.opts.clientSecret).join('[REDACTED]')
      : text
    return redactSecretLike(clean)
  }

  private emitStatus(
    state: 'connecting' | 'connected' | 'disconnected' | 'error',
    error?: string
  ): void {
    try {
      this.opts.callbacks.onStatus(state, error ? this.redact(error) : undefined)
    } catch {
      // Ignore callback errors during teardown.
    }
  }

  start(): void {
    if (!this.stopped) { return }
    this.stopped = false
    this.runEpoch += 1
    this.reconnectAttempts = 0
    void this.connectOnce(this.runEpoch)
  }

  stop(): void {
    this.stopped = true
    this.runEpoch += 1
    this.clearTimers()
    this.connectAbort?.abort()
    this.connectAbort = null
    this.terminateSocket()
    this.emitStatus('disconnected')
  }

  notifyHostWake(): void {
    if (this.stopped) { return }
    if (this.socket?.readyState === 1) {
      this.sendKeepalivePing()
      return
    }
    this.runEpoch += 1
    this.reconnectAttempts = 0
    this.clearTimers()
    this.connectAbort?.abort('host-wake')
    this.connectAbort = null
    this.terminateSocket()
    void this.connectOnce(this.runEpoch)
  }

  private clearTimers(): void {
    clearInterval(this.pingTimer ?? undefined)
    clearTimeout(this.pongTimer ?? undefined)
    clearTimeout(this.reconnectTimer ?? undefined)
    this.pingTimer = this.pongTimer = this.reconnectTimer = null
  }

  private terminateSocket(): void {
    const ws = this.socket
    this.socket = null
    try { ws?.terminate() } catch { /* ignore */ }
  }

  private async openConnectionTicket(signal: AbortSignal): Promise<{ endpoint: string; ticket: string }> {
    const bounded = withTotalTimeoutSignal(signal, STREAM_OPEN_TIMEOUT_MS)
    try {
      const res = await this.fetchUpstream({
        url: `${this.apiBase}/v1.0/gateway/connections/open`,
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: textEncoder.encode(
          JSON.stringify({
            clientId: this.opts.clientId,
            clientSecret: this.opts.clientSecret,
            subscriptions: [{ type: 'CALLBACK', topic: '/v1.0/im/bot/messages/get' }],
            ua: 'pelago-im-bridge/1.0'
          })
        ),
        signal: bounded.signal,
        allowPrivateNetwork: this.allowPrivateNetwork,
        connectTimeoutMs: 15_000
      })
      const raw = await readBoundedResponseText(res, 64 * 1024, bounded.signal)
      const parsed = JSON.parse(raw) as { endpoint?: string; ticket?: string; message?: string }
      if (!res.ok || !parsed.endpoint || !parsed.ticket) {
        throw new Error(parsed.message || `DingTalk gateway open failed (HTTP ${res.status})`)
      }
      return { endpoint: parsed.endpoint, ticket: parsed.ticket }
    } finally {
      bounded.dispose()
    }
  }

  private async connectOnce(epoch: number): Promise<void> {
    if (this.stopped || this.runEpoch !== epoch) { return }
    this.clearTimers()
    this.terminateSocket()
    this.emitStatus('connecting')
    const ctrl = new AbortController()
    this.connectAbort = ctrl
    try {
      const { endpoint, ticket } = await this.openConnectionTicket(ctrl.signal)
      if (this.stopped || this.runEpoch !== epoch || ctrl.signal.aborted) { return }
      this.connectAbort = null
      const wsUrl = `${endpoint}?ticket=${encodeURIComponent(ticket)}`
      const ws = this.opts.createWebSocket ? this.opts.createWebSocket(wsUrl) : new WebSocket(wsUrl)
      this.socket = ws
      ws.on('open', () => {
        if (this.socket === ws && !this.stopped && this.runEpoch === epoch) {
          this.reconnectAttempts = 0
          this.emitStatus('connected')
          this.armKeepalive()
        }
      })
      ws.on('pong', () => {
        clearTimeout(this.pongTimer ?? undefined)
        this.pongTimer = null
      })
      ws.on('message', (raw) => {
        if (this.socket === ws && !this.stopped && this.runEpoch === epoch) {
          void this.handleFrame(ws, String(raw)).catch(() => undefined)
        }
      })
      ws.on('error', (err) => {
        if (this.socket === ws && !this.stopped && this.runEpoch === epoch) {
          this.emitStatus('error', err.message)
        }
      })
      ws.on('close', () => {
        if (this.socket !== ws) { return }
        this.socket = null
        this.clearTimers()
        if (!this.stopped && this.runEpoch === epoch) {
          this.emitStatus('disconnected')
          this.scheduleReconnect(epoch)
        }
      })
    } catch (err) {
      if (this.connectAbort === ctrl) { this.connectAbort = null }
      if (this.stopped || this.runEpoch !== epoch || ctrl.signal.aborted) { return }
      this.emitStatus('error', err instanceof Error ? err.message : String(err))
      this.scheduleReconnect(epoch)
    }
  }

  private armKeepalive(): void {
    clearInterval(this.pingTimer ?? undefined)
    this.pingTimer = setInterval(() => {
      if (!this.stopped && this.socket?.readyState === 1) { this.sendKeepalivePing() }
    }, this.pingIntervalMs)
    this.pingTimer.unref?.()
  }

  private sendKeepalivePing(): void {
    const ws = this.socket
    if (!ws || ws.readyState !== 1 || this.pongTimer) { return }
    try { ws.ping() } catch { ws.terminate(); return }
    this.pongTimer = setTimeout(() => {
      this.pongTimer = null
      if (this.socket === ws && !this.stopped) { ws.terminate() }
    }, this.pongTimeoutMs)
    this.pongTimer.unref?.()
  }

  private scheduleReconnect(epoch: number): void {
    if (this.stopped || this.runEpoch !== epoch) { return }
    this.reconnectAttempts += 1
    const baseMs = Math.min(60_000, 1_500 * 2 ** Math.min(this.reconnectAttempts - 1, 5))
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      void this.connectOnce(epoch)
    }, withReconnectJitter(baseMs))
    this.reconnectTimer.unref?.()
  }

  private async handleFrame(ws: WebSocket, raw: string): Promise<void> {
    let frame: StreamFrame
    try { frame = JSON.parse(raw) as StreamFrame } catch { return }
    const messageId = frame.headers?.messageId ?? ''
    if (frame.type === 'SYSTEM' && frame.headers?.topic === 'ping') {
      ws.send(JSON.stringify({ code: 200, headers: { contentType: 'application/json', messageId }, message: 'OK', data: frame.data ?? '' }))
      return
    }
    if (frame.type === 'CALLBACK' && frame.headers?.topic === '/v1.0/im/bot/messages/get') {
      ws.send(JSON.stringify({ code: 200, headers: { contentType: 'application/json', messageId }, message: 'OK', data: JSON.stringify({ response: null }) }))
      if (!frame.data) { return }
      const payload = JSON.parse(frame.data) as Record<string, unknown>
      const textObj = payload.text as { content?: string } | undefined
      const msg: DingTalkInboundMessage = {
        messageId: String(payload.msgId ?? messageId),
        conversationId: String(payload.conversationId ?? ''),
        conversationType: payload.conversationType === '2' ? '2' : '1',
        isPrivateChat: payload.conversationType !== '2',
        senderStaffId: String(payload.senderStaffId ?? payload.senderId ?? ''),
        ...(typeof payload.senderNick === 'string' ? { senderNick: payload.senderNick } : {}),
        text: (textObj?.content ?? '').trim(),
        sessionWebhook: String(payload.sessionWebhook ?? ''),
        createAt: typeof payload.createAt === 'number' ? payload.createAt : Date.now()
      }
      if (msg.conversationId && msg.senderStaffId && msg.text) {
        await this.opts.callbacks.onMessage(msg)
      }
    }
  }

  private replyCtx(): DingTalkReplyContext {
    return {
      fetchUpstream: this.fetchUpstream,
      allowPrivateNetwork: this.allowPrivateNetwork,
      clientSecret: this.opts.clientSecret,
      collectSecrets: this.opts.collectSecrets
    }
  }

  sendMarkdownReply = (input: {
    sessionWebhook: string; title: string; markdown: string; secrets?: readonly string[]; signal?: AbortSignal
  }): Promise<void> => sendDingTalkMarkdownReply(this.replyCtx(), input)

  sendActionCardReply = (input: {
    sessionWebhook: string; title: string; markdown: string; buttons: readonly DingTalkActionCardButton[]
    secrets?: readonly string[]; signal?: AbortSignal
  }): Promise<void> => sendDingTalkActionCardReply(this.replyCtx(), input)

  assertAttachmentAllowed = (bytes: Uint8Array, fileName: string, secrets?: readonly string[]): Promise<void> =>
    assertDingTalkAttachmentAllowed(this.replyCtx(), bytes, fileName, secrets)
}
