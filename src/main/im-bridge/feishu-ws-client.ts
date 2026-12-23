// Pure-TypeScript Feishu/Lark WebSocket Long Connection client (`pbbp2` protobuf, heartbeat, wake-safe).
import type WebSocket from 'ws'
import { resolveFeishuBaseUrl } from '../../shared/im-bridge/im-bridge-schemas'
import { withReconnectJitter } from '../../shared/network/reconnect-jitter'
import {
  createGuardedUpstreamFetch,
  type UpstreamFetchFn
} from '../model-fabric/model-fabric-pinned-fetch'
import {
  buildPbbp2PingFrame,
  decodePbbp2Frame,
  PBBP2_METHOD_CONTROL,
  PBBP2_METHOD_DATA,
  pbbp2HeaderValue,
  type Pbbp2Frame
} from './feishu-pbbp2-codec'
import {
  computeFeishuReconnectDelayMs,
  DEFAULT_FEISHU_CLIENT_CONFIG,
  fetchFeishuWsEndpoint,
  mergeFeishuClientConfig,
  openFeishuWebSocket,
  redactFeishuText,
  wsRawDataToBytes,
  type FeishuClientConfig,
  type FeishuWsClientOptions
} from './feishu-ws-endpoint'
import { FeishuApiError } from './feishu-api-diagnostics'
import { FeishuDataFrameDispatcher } from './feishu-ws-frame-dispatcher'
import { parseJsonRecord, toJsonRecord } from './feishu-ws-frame-reassembler'

export type { FeishuCardActionResponse, FeishuWsCallbacks, FeishuWsClientOptions } from './feishu-ws-endpoint'

const PONG_TIMEOUT_MS = 12_000
const textDecoder = new TextDecoder('utf-8', { fatal: false })

export class FeishuWsClient {
  private readonly baseUrl: string
  private readonly fetchUpstream: UpstreamFetchFn
  private readonly allowPrivateNetwork: boolean
  private readonly useSystemProxy: boolean
  private readonly dispatcher: FeishuDataFrameDispatcher
  private cfg: FeishuClientConfig = { ...DEFAULT_FEISHU_CLIENT_CONFIG }
  private socket: WebSocket | null = null
  private connectAbort: AbortController | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private pongTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private serviceId = 0
  private lastTickAt = 0
  private reconnectAttempts = 0
  private runEpoch = 0
  private stopped = true

  constructor(private readonly opts: FeishuWsClientOptions) {
    this.baseUrl = resolveFeishuBaseUrl(opts.domain, opts.customBaseUrl)
    this.fetchUpstream = opts.fetchUpstream ?? createGuardedUpstreamFetch()
    this.allowPrivateNetwork = opts.allowPrivateNetwork === true
    this.useSystemProxy = opts.useSystemProxy !== false
    this.dispatcher = new FeishuDataFrameDispatcher(opts.callbacks)
  }

  private emitStatus(
    state: 'connecting' | 'connected' | 'disconnected' | 'error',
    error?: string
  ): void {
    try {
      this.opts.callbacks.onStatus(state, error)
    } catch {
      // Never let status listener errors break socket teardown or reconnection.
    }
  }

  start(): void {
    if (!this.stopped) {
      return
    }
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
    this.terminateActiveSocket()
    this.dispatcher.clear()
    this.emitStatus('disconnected')
  }

  /** Probes or re-bootstraps immediately after laptop wake, even if reconnects were exhausted. */
  notifyHostWake(): void {
    if (this.stopped) {
      return
    }
    if (this.socket?.readyState === 1) {
      this.sendPingWithDeadline()
      return
    }
    this.runEpoch += 1
    this.reconnectAttempts = 0
    this.clearTimers()
    this.connectAbort?.abort('host-wake')
    this.connectAbort = null
    this.terminateActiveSocket()
    void this.connectOnce(this.runEpoch)
  }

  private terminateActiveSocket(): void {
    const sock = this.socket
    this.socket = null
    if (!sock) {
      return
    }
    // Keep error/close listeners intact: `ws.terminate()` during CONNECTING emits `error` on nextTick
    // and `createEnvProxiedWebSocket` destroys its proxy agent on `close`.
    try {
      sock.terminate()
    } catch {
      // Ignore already-closed sockets on teardown.
    }
  }

  private clearTimers(): void {
    clearInterval(this.pingTimer ?? undefined)
    clearTimeout(this.pongTimer ?? undefined)
    clearTimeout(this.reconnectTimer ?? undefined)
    this.pingTimer = this.pongTimer = this.reconnectTimer = null
  }

  private redactSecret = (text: string): string => redactFeishuText(text, this.opts.appSecret)

  private applyClientConfig(raw: Record<string, unknown> | null): void {
    const prevPing = this.cfg.pingIntervalSec
    this.cfg = mergeFeishuClientConfig(this.cfg, raw)
    if (this.pingTimer && prevPing !== this.cfg.pingIntervalSec) {
      this.armHeartbeat()
    }
  }

  private async connectOnce(epoch: number): Promise<void> {
    if (this.stopped || this.runEpoch !== epoch) {
      return
    }
    this.clearTimers()
    this.terminateActiveSocket()
    this.emitStatus('connecting')
    if (this.stopped || this.runEpoch !== epoch) {
      return
    }
    const ctrl = new AbortController()
    this.connectAbort = ctrl
    try {
      const endpoint = await fetchFeishuWsEndpoint({
        baseUrl: this.baseUrl,
        customBaseUrl: this.opts.customBaseUrl,
        appId: this.opts.appId,
        appSecret: this.opts.appSecret,
        allowPrivateNetwork: this.allowPrivateNetwork,
        useSystemProxy: this.useSystemProxy,
        locale: this.opts.locale,
        fetchUpstream: this.fetchUpstream,
        signal: ctrl.signal,
        redactSecret: (t) => this.redactSecret(t)
      })
      if (this.stopped || this.runEpoch !== epoch || ctrl.signal.aborted || this.connectAbort !== ctrl) {
        return
      }
      this.connectAbort = null
      this.applyClientConfig(endpoint.clientConfig)
      this.serviceId = endpoint.serviceId
      const ws = openFeishuWebSocket(
        endpoint.url,
        this.opts.createWebSocket,
        endpoint.pinnedAddress,
        endpoint.proxyEnv
      )
      this.socket = ws
      let wsHadError = false
      ws.on('open', () => {
        if (this.socket === ws && !this.stopped && this.runEpoch === epoch) {
          this.reconnectAttempts = 0
          this.emitStatus('connected')
          this.armHeartbeat()
        }
      })
      ws.on('message', (raw) => {
        if (this.socket === ws && !this.stopped && this.runEpoch === epoch) {
          void this.handleBinaryFrame(ws, wsRawDataToBytes(raw)).catch(() => undefined)
        }
      })
      ws.on('error', (err) => {
        if (this.socket === ws && !this.stopped && this.runEpoch === epoch) {
          wsHadError = true
          this.emitStatus('error', this.redactSecret(err.message))
        }
      })
      ws.on('close', (code, reasonBuf) => {
        if (this.socket !== ws) {
          return
        }
        this.socket = null
        this.clearTimers()
        this.dispatcher.clear()
        if (!this.stopped && this.runEpoch === epoch) {
          if (!wsHadError) {
            const reason = reasonBuf ? this.redactSecret(reasonBuf.toString('utf8').trim()) : ''
            if (typeof code === 'number' && code !== 1000 && code !== 1001) {
              this.emitStatus('error', `Feishu WebSocket closed (${code}${reason ? `: ${reason}` : ''}).`)
            } else {
              this.emitStatus('disconnected')
            }
          }
          this.scheduleReconnect(epoch)
        }
      })
    } catch (err) {
      if (this.connectAbort === ctrl) {
        this.connectAbort = null
      }
      if (this.stopped || this.runEpoch !== epoch || ctrl.signal.aborted) {
        return
      }
      this.emitStatus('error', this.redactSecret(err instanceof Error ? err.message : String(err)))
      if (err instanceof FeishuApiError && err.category === 'auth') {
        this.stopped = true
        return
      }
      const retrySec = err instanceof FeishuApiError ? err.retryAfterSec : undefined
      this.scheduleReconnect(epoch, retrySec ? Math.min(300, Math.max(1, retrySec)) * 1000 : undefined)
    }
  }

  private armHeartbeat(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer)
    }
    const intervalMs = this.cfg.pingIntervalSec * 1000
    const checkMs = Math.min(intervalMs, 30_000)
    this.lastTickAt = Date.now()
    let lastPingAt = Date.now()
    this.pingTimer = setInterval(() => {
      if (this.stopped || !this.socket || this.socket.readyState !== 1) {
        return
      }
      const now = Date.now()
      const drifted = now - this.lastTickAt > Math.max(checkMs * 1.5, 45_000)
      this.lastTickAt = now
      if (drifted || now - lastPingAt >= intervalMs) {
        lastPingAt = now
        this.sendPingWithDeadline()
      }
    }, checkMs)
    this.pingTimer.unref?.()
  }

  private sendPingWithDeadline(): void {
    const ws = this.socket
    if (!ws || ws.readyState !== 1 || this.pongTimer) {
      return
    }
    try {
      ws.send(buildPbbp2PingFrame(this.serviceId))
    } catch {
      ws.terminate()
      return
    }
    const pongMs = Math.min(PONG_TIMEOUT_MS, Math.max(3_000, this.cfg.pingIntervalSec * 1000 - 1_000))
    this.pongTimer = setTimeout(() => {
      if (this.socket === ws && !this.stopped) {
        ws.terminate()
      }
    }, pongMs)
    this.pongTimer.unref?.()
  }

  private scheduleReconnect(epoch: number, overrideDelayMs?: number): void {
    if (this.stopped || this.runEpoch !== epoch) { return }
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null }
    if (this.cfg.reconnectCount >= 0 && this.reconnectAttempts >= this.cfg.reconnectCount) {
      this.emitStatus('error', 'Feishu max reconnect attempts reached.')
      return
    }
    this.reconnectAttempts += 1
    const delayMs =
      overrideDelayMs ??
      computeFeishuReconnectDelayMs(this.cfg, this.reconnectAttempts, withReconnectJitter)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      void this.connectOnce(epoch)
    }, delayMs)
    this.reconnectTimer.unref?.()
  }

  private async handleBinaryFrame(ws: WebSocket, raw: Uint8Array): Promise<void> {
    let frame: Pbbp2Frame
    try {
      frame = decodePbbp2Frame(raw)
    } catch {
      return
    }
    if (frame.method === PBBP2_METHOD_CONTROL) {
      if (pbbp2HeaderValue(frame, 'type') === 'pong') {
        if (this.pongTimer) {
          clearTimeout(this.pongTimer)
          this.pongTimer = null
        }
        if (frame.payload && frame.payload.byteLength > 0) {
          const parsed = parseJsonRecord(textDecoder.decode(frame.payload))
          this.applyClientConfig(toJsonRecord(parsed?.ClientConfig) ?? parsed)
        }
      }
      return
    }
    if (frame.method === PBBP2_METHOD_DATA) {
      await this.dispatcher.handleDataFrame(ws, frame)
    }
  }
}
