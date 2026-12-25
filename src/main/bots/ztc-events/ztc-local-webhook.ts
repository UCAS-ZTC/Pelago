// Optional loopback-only (127.0.0.1) authenticated local webhook ingress for ZTC Event Engine (R2-06 / R2-25).
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { ZtcLocalWebhookStatus } from '../../../shared/ztc-events/ztc-event-types'
import { hasForbiddenJsonKey } from '../../../shared/ztc-events/ztc-json-path-evaluator'
import {
  registerInternalLoopbackControlPort,
  unregisterInternalLoopbackControlPort
} from '../../pelago-direct/internal-loopback-ports'
import {
  readExistingLocalWebhookConfig,
  readOrCreateLocalWebhookConfig,
  saveLocalWebhookConfig,
  trackActiveWebhookToken,
  untrackActiveWebhookToken,
  type LocalWebhookConfig
} from './ztc-local-webhook-storage'

export { collectZtcLocalWebhookSecrets } from './ztc-local-webhook-storage'

const SAFE_HOST_HEADER_RE = /^(?:\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(?::\d{1,5})?$/
const MAX_BODY_BYTES = 128 * 1024
const LOOPBACK_HOST = '127.0.0.1'
const TOPIC_PATH_RE = /^\/events\/([a-z0-9][a-z0-9._:-]{0,119})$/i
const RESERVED_WEBHOOK_TOPICS = [
  'automation.', 'delegation.', 'pipeline.', 'worker.', 'bot.',
  'card.', 'proposal.', 'audit.', 'im.', 'a2a.'
] as const

class WebhookHttpError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

function assertValidWebhookHostHeader(req: IncomingMessage, listeningPort: number | null): void {
  const rawHost = req.headers.host
  if (typeof rawHost !== 'string') {
    throw new WebhookHttpError(421, 'Misdirected Request: missing Host header')
  }
  const trimmed = rawHost.trim()
  if (!trimmed || trimmed.length > 255 || !SAFE_HOST_HEADER_RE.test(trimmed)) {
    throw new WebhookHttpError(421, 'Misdirected Request: invalid Host header')
  }
  let parsed: URL
  try {
    parsed = new URL(`http://${trimmed}`)
  } catch {
    throw new WebhookHttpError(421, 'Misdirected Request: invalid Host header')
  }
  const bare = parsed.hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase()
  const reqPort = parsed.port ? Number.parseInt(parsed.port, 10) : 80
  const isLoopback = bare === '127.0.0.1' || bare === 'localhost' || bare === '::1'
  const portMatches = listeningPort === null || reqPort === listeningPort
  if (!isLoopback || !portMatches) {
    throw new WebhookHttpError(421, 'Misdirected Request: Host header not allowed for local webhook')
  }
}

function constantTimeTokenMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > MAX_BODY_BYTES) {
      req.destroy()
      throw new WebhookHttpError(413, 'Request body too large')
    }
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) {
    return {}
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new WebhookHttpError(400, 'Invalid JSON body')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new WebhookHttpError(400, 'Body must be a JSON object')
  }
  if (hasForbiddenJsonKey(parsed)) {
    throw new WebhookHttpError(400, 'Request body contains forbidden JSON key')
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: verified non-null plain object.
  return parsed as Record<string, unknown>
}

export class ZtcLocalWebhookServer {
  private server: Server | null = null
  private config: LocalWebhookConfig | null = null
  private listeningPort: number | null = null

  constructor(
    private readonly deps: {
      userDataPath: () => string
      onEvent: (input: {
        type: string
        subject?: string
        payload: Record<string, unknown>
        result: Record<string, unknown>
      }) => Promise<unknown>
    }
  ) {}

  /** Auto-starts the loopback webhook listener on boot only if persisted config has enabled=true. */
  async startIfEnabled(): Promise<void> {
    if (this.server) {
      return
    }
    const dir = this.deps.userDataPath()
    const existing = await readExistingLocalWebhookConfig(dir)
    if (!existing) {
      return
    }
    this.config = existing
    trackActiveWebhookToken(this, existing.token, dir)
    if (existing.enabled) {
      await this.start(existing)
    }
  }

  async status(revealToken = false): Promise<ZtcLocalWebhookStatus> {
    const dir = this.deps.userDataPath()
    this.config ??= await readOrCreateLocalWebhookConfig(dir)
    const token = this.config.token
    trackActiveWebhookToken(this, token, dir)
    return {
      enabled: this.config.enabled,
      listening: this.server !== null && this.listeningPort !== null,
      host: LOOPBACK_HOST,
      port: this.listeningPort ?? this.config.port,
      url:
        this.listeningPort !== null
          ? `http://${LOOPBACK_HOST}:${this.listeningPort}/events/<topic>`
          : null,
      tokenPreview: `${token.slice(0, 6)}…${token.slice(-4)}`,
      ...(revealToken ? { token } : {})
    }
  }

  async configure(opts: {
    enabled: boolean
    port?: number
    rotateToken?: boolean
  }): Promise<ZtcLocalWebhookStatus> {
    const dir = this.deps.userDataPath()
    const current = this.config ?? (await readOrCreateLocalWebhookConfig(dir))
    const wasRunning = this.server !== null
    const next: LocalWebhookConfig = {
      enabled: opts.enabled,
      port: opts.port !== undefined ? opts.port : current.port,
      token: opts.rotateToken ? randomBytes(24).toString('hex') : current.token
    }
    await this.stop()
    if (next.enabled) {
      try {
        await this.start(next)
      } catch (error) {
        if (wasRunning && current.enabled) {
          await this.start(current).catch(() => {})
        }
        throw error
      }
    }
    await saveLocalWebhookConfig(dir, next)
    this.config = next
    trackActiveWebhookToken(this, next.token, dir)
    return this.status(true)
  }

  private start(config: LocalWebhookConfig): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = createServer((req, res) => {
        void this.handleRequest(req, config.token)
          .then((body) => {
            res.writeHead(200, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify(body))
          })
          .catch((error: unknown) => {
            if (res.destroyed || res.writableEnded) {
              return
            }
            const code = error instanceof WebhookHttpError ? error.status : 400
            res.writeHead(code, { 'Content-Type': 'application/json' })
            res.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : String(error) }))
          })
      })
      server.headersTimeout = 10_000
      server.requestTimeout = 15_000
      server.keepAliveTimeout = 5_000
      server.maxConnections = 32
      server.once('error', reject)
      server.listen(config.port, LOOPBACK_HOST, () => {
        server.off('error', reject)
        const addr = server.address()
        this.server = server
        this.listeningPort = typeof addr === 'object' && addr ? addr.port : config.port
        const boundPort = this.listeningPort
        if (boundPort > 0) {
          registerInternalLoopbackControlPort(boundPort)
          server.once('close', () => unregisterInternalLoopbackControlPort(boundPort))
        }
        resolve()
      })
    })
  }

  private async handleRequest(
    req: IncomingMessage,
    token: string
  ): Promise<Record<string, unknown>> {
    assertValidWebhookHostHeader(req, this.listeningPort)
    if (req.method !== 'POST') {
      throw new WebhookHttpError(405, 'Only POST is supported')
    }
    const auth = req.headers.authorization ?? ''
    const provided = auth.startsWith('Bearer ') ? auth.slice(7).trim() : ''
    if (!provided || !constantTimeTokenMatch(provided, token)) {
      throw new WebhookHttpError(401, 'Unauthorized')
    }
    const url = new URL(req.url ?? '/', `http://${LOOPBACK_HOST}`)
    const match = TOPIC_PATH_RE.exec(url.pathname)
    if (!match?.[1]) {
      throw new WebhookHttpError(400, 'Expected POST /events/<topic>')
    }
    const topic = match[1]
    const lowerTopic = topic.toLowerCase()
    const isInvalidLocalNamespace =
      lowerTopic.startsWith('local.') &&
      !(
        topic === 'local.webhook' ||
        (topic.startsWith('local.webhook.') &&
          topic.length > 'local.webhook.'.length &&
          !topic.endsWith('.') &&
          !topic.includes('..'))
      )
    if (
      topic.endsWith('.') ||
      topic.includes('..') ||
      isInvalidLocalNamespace ||
      RESERVED_WEBHOOK_TOPICS.some((prefix) => lowerTopic.startsWith(prefix))
    ) {
      throw new WebhookHttpError(
        400,
        `Reserved or invalid event type "${topic}" cannot be triggered via local webhook. Use "local.webhook" or "local.webhook.<topic>".`
      )
    }
    const body = await readJsonBody(req)
    const payload =
      body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
        ? (body.payload as Record<string, unknown>)
        : body
    const result =
      body.result && typeof body.result === 'object' && !Array.isArray(body.result)
        ? (body.result as Record<string, unknown>)
        : payload
    const subject = typeof body.subject === 'string' ? body.subject : undefined
    const outcome = await this.deps.onEvent({ type: topic, subject, payload, result })
    return { ok: true, topic, outcome }
  }

  stop(): Promise<void> {
    const running = this.server
    const prevPort = this.listeningPort
    this.server = null
    this.listeningPort = null
    if (prevPort !== null && prevPort > 0) {
      unregisterInternalLoopbackControlPort(prevPort)
    }
    if (!running) {
      return Promise.resolve()
    }
    running.closeAllConnections?.()
    return new Promise((resolve) => running.close(() => resolve()))
  }

  dispose(): Promise<void> {
    untrackActiveWebhookToken(this, this.deps.userDataPath())
    return this.stop()
  }
}
