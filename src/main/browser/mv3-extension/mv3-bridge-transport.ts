// Low-level HTTP + WebSocket transport for the Pelago Browser MV3 local bridge.
// Enforces shared local-http-origin-guard (Host + chrome-extension://<id> Origin) + timingSafeEqual token.
import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import { WebSocketServer, type WebSocket } from 'ws'
import {
  checkLocalHttpOriginAndHost,
  createLocalHttpOriginGuardListener,
  parseChromeExtensionOrigin
} from '../../security/local-http-origin-guard'
import type { Mv3PelagoTabGroupSummary, Mv3RemoteScreencastFrame } from './mv3-bridge-types'

export const MV3_BRIDGE_WS_PATH = '/ws/pelago-browser-mv3'

export function constantTimeTokenMatch(expected: string, candidate: string): boolean {
  if (!expected || !candidate) {
    return false
  }
  const expectedDigest = createHash('sha256').update(expected, 'utf8').digest()
  const candidateDigest = createHash('sha256').update(candidate, 'utf8').digest()
  return timingSafeEqual(expectedDigest, candidateDigest)
}

export function extractRequestToken(req: IncomingMessage): string {
  const auth = req.headers.authorization
  if (typeof auth === 'string') {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim())
    if (match?.[1]) {
      return match[1].trim()
    }
  }
  try {
    const parsed = new URL(req.url ?? '/', 'http://127.0.0.1')
    return parsed.searchParams.get('token')?.trim() ?? ''
  } catch {
    return ''
  }
}

export type Mv3TransportCallbacks = {
  getAuthToken: () => string
  getAllowedExtensionIds: () => string[]
  getHealthPayload: () => { ok: true; connected: boolean; attachedTabs: number }
  onExtensionConnected: (ws: WebSocket, extensionId: string | null) => void
  onExtensionDisconnected: (ws: WebSocket) => void
  onHello: (version: string | null, userAgent: string | null) => void
  onStatusUpdate: (update: {
    attachedTabs: number[]
    pelagoGroups: Mv3PelagoTabGroupSummary[]
    stoppedByUser?: boolean
  }) => void
  onUserStopped: () => void
  onScreencastFrame: (frame: Mv3RemoteScreencastFrame) => void
  onRpcReply: (id: string, result: unknown, error?: { code?: string; message?: string }) => void
}

export class Mv3BridgeTransport {
  private server: Server | null = null
  private wss: WebSocketServer | null = null
  private boundPort: number | null = null

  constructor(
    private readonly requestedPort: number,
    private readonly callbacks: Mv3TransportCallbacks
  ) {}

  getPort(): number | null {
    return this.boundPort
  }

  isRunning(): boolean {
    return this.server !== null && this.boundPort !== null
  }

  async start(): Promise<number> {
    if (this.server && this.boundPort !== null) {
      return this.boundPort
    }
    const guardOptions = () => ({
      mode: 'chrome-extension' as const,
      expectedPort: this.boundPort ?? (this.requestedPort > 0 ? this.requestedPort : null),
      allowedExtensionIds: this.callbacks.getAllowedExtensionIds()
    })

    const server = http.createServer(
      createLocalHttpOriginGuardListener(guardOptions, (req, res) => {
        this.handleHttpRequest(req, res)
      })
    )
    const wss = new WebSocketServer({
      server,
      path: MV3_BRIDGE_WS_PATH,
      verifyClient: ({ req }, done) => {
        const verdict = checkLocalHttpOriginAndHost(req, { ...guardOptions(), isUpgrade: true })
        if (!verdict.ok) {
          done(false, verdict.statusCode, 'Forbidden')
          return
        }
        if (!constantTimeTokenMatch(this.callbacks.getAuthToken(), extractRequestToken(req))) {
          done(false, 401, 'Unauthorized')
          return
        }
        done(true)
      }
    })
    wss.on('connection', (ws, req) => this.handleWsConnection(ws, req))
    // WebSocketServer re-emits `server` errors (including EADDRINUSE during listen); attach an error
    // listener before listen() so port conflicts never trigger an uncaught exception in main process.
    wss.on('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' && this.boundPort === null) {
        return
      }
      console.warn('[mv3-bridge] WebSocket server error:', err.message)
    })

    try {
      await this.listenWithFallback(server)
    } catch (err) {
      wss.close()
      server.close()
      throw err
    }
    server.on('error', (err: NodeJS.ErrnoException) => {
      console.warn('[mv3-bridge] HTTP server error:', err.message)
    })
    this.server = server
    this.wss = wss
    return this.boundPort!
  }

  async stop(): Promise<void> {
    if (this.wss) {
      await new Promise<void>((resolve) => this.wss!.close(() => resolve()))
      this.wss = null
    }
    if (this.server) {
      await new Promise<void>((resolve) => this.server!.close(() => resolve()))
      this.server = null
    }
    this.boundPort = null
  }

  private listenWithFallback(server: Server): Promise<void> {
    const bindOn = (port: number): Promise<void> =>
      new Promise((resolve, reject) => {
        const onError = (err: NodeJS.ErrnoException) => {
          server.off('listening', onListening)
          reject(err)
        }
        const onListening = () => {
          server.off('error', onError)
          const addr = server.address()
          this.boundPort = typeof addr === 'object' && addr ? addr.port : port
          resolve()
        }
        server.once('error', onError)
        server.once('listening', onListening)
        server.listen(port, '127.0.0.1')
      })

    return bindOn(this.requestedPort).catch((err: NodeJS.ErrnoException) => {
      if (this.requestedPort !== 0 && err.code === 'EADDRINUSE') {
        console.warn(
          `[mv3-bridge] port ${this.requestedPort} is already in use; falling back to an ephemeral port.`
        )
        return bindOn(0)
      }
      throw err
    })
  }

  private handleHttpRequest(req: IncomingMessage, res: ServerResponse): void {
    if (!constantTimeTokenMatch(this.callbacks.getAuthToken(), extractRequestToken(req))) {
      res.writeHead(401, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: false, error: 'Unauthorized' }))
      return
    }
    const urlPath = (req.url ?? '/').split('?')[0]
    if (req.method === 'GET' && urlPath === '/health') {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify(this.callbacks.getHealthPayload()))
      return
    }
    res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: false, error: 'Not found' }))
  }

  private handleWsConnection(ws: WebSocket, req: IncomingMessage): void {
    const originHeader = Array.isArray(req.headers.origin)
      ? (req.headers.origin[0] ?? '')
      : (req.headers.origin ?? '')
    this.callbacks.onExtensionConnected(ws, parseChromeExtensionOrigin(originHeader))

    ws.on('message', (raw) => {
      let msg: Record<string, unknown>
      try {
        msg = JSON.parse(raw.toString('utf8')) as Record<string, unknown>
      } catch {
        return
      }
      this.dispatchSocketMessage(ws, msg)
    })

    ws.on('close', () => {
      this.callbacks.onExtensionDisconnected(ws)
    })
  }

  private dispatchSocketMessage(ws: WebSocket, msg: Record<string, unknown>): void {
    if (msg.type === 'ping') {
      ws.send(JSON.stringify({ type: 'pong' }))
      return
    }
    if (msg.type === 'hello') {
      this.callbacks.onHello(
        typeof msg.version === 'string' ? msg.version : null,
        typeof msg.userAgent === 'string' ? msg.userAgent : null
      )
      return
    }
    if (msg.type === 'status') {
      this.callbacks.onStatusUpdate({
        attachedTabs: Array.isArray(msg.attachedTabs)
          ? msg.attachedTabs.filter((n): n is number => typeof n === 'number')
          : [],
        pelagoGroups: Array.isArray(msg.pelagoGroups)
          ? (msg.pelagoGroups as Mv3PelagoTabGroupSummary[])
          : [],
        ...(typeof msg.stoppedByUser === 'boolean' ? { stoppedByUser: msg.stoppedByUser } : {})
      })
      return
    }
    if (msg.type === 'user_stopped') {
      this.callbacks.onUserStopped()
      return
    }
    if (msg.type === 'screencast_frame' && typeof msg.tabId === 'number' && typeof msg.data === 'string') {
      this.callbacks.onScreencastFrame({
        tabId: msg.tabId,
        data: msg.data,
        metadata:
          msg.metadata && typeof msg.metadata === 'object'
            ? (msg.metadata as Record<string, unknown>)
            : {}
      })
      return
    }
    if (typeof msg.id === 'string') {
      const errObj =
        msg.error && typeof msg.error === 'object'
          ? (msg.error as { code?: string; message?: string })
          : undefined
      this.callbacks.onRpcReply(msg.id, msg.result, errObj)
    }
  }
}
