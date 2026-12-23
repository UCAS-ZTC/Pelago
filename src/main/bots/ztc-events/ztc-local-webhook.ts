// Optional loopback-only (127.0.0.1) authenticated local webhook ingress for ZTC Event Engine.
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { dirname, join } from 'node:path'
import type { ZtcLocalWebhookStatus } from '../../../shared/ztc-events/ztc-event-types'

const CONFIG_FILE = 'ztc-local-webhook.json'
const MAX_BODY_BYTES = 128 * 1024
const LOOPBACK_HOST = '127.0.0.1'
const DEFAULT_PORT = 47831
const TOPIC_PATH_RE = /^\/events\/([a-z0-9][a-z0-9._:-]{0,119})$/i

type LocalWebhookConfig = {
  enabled: boolean
  port: number
  token: string
}

class WebhookHttpError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message)
  }
}

function configPath(userDataPath: string): string {
  return join(userDataPath, CONFIG_FILE)
}

async function readExistingConfig(userDataPath: string): Promise<LocalWebhookConfig | null> {
  const path = configPath(userDataPath)
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Partial<LocalWebhookConfig>
      if (typeof obj.token === 'string' && obj.token.length >= 16) {
        return {
          enabled: obj.enabled === true,
          port:
            typeof obj.port === 'number' && Number.isInteger(obj.port) && obj.port >= 0
              ? obj.port
              : DEFAULT_PORT,
          token: obj.token
        }
      }
    }
  } catch {
    // Missing or unreadable config.
  }
  return null
}

async function readOrCreateConfig(userDataPath: string): Promise<LocalWebhookConfig> {
  const existing = await readExistingConfig(userDataPath)
  if (existing) {
    return existing
  }
  const fresh: LocalWebhookConfig = {
    enabled: false,
    port: DEFAULT_PORT,
    token: randomBytes(24).toString('hex')
  }
  await saveConfig(userDataPath, fresh)
  return fresh
}

async function saveConfig(userDataPath: string, config: LocalWebhookConfig): Promise<void> {
  const path = configPath(userDataPath)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await chmod(path, 0o600).catch(() => {})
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
    const existing = await readExistingConfig(this.deps.userDataPath())
    if (!existing) {
      return
    }
    this.config = existing
    if (existing.enabled) {
      await this.start(existing)
    }
  }

  async status(revealToken = false): Promise<ZtcLocalWebhookStatus> {
    this.config ??= await readOrCreateConfig(this.deps.userDataPath())
    const token = this.config.token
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
    const current = this.config ?? (await readOrCreateConfig(this.deps.userDataPath()))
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
    await saveConfig(this.deps.userDataPath(), next)
    this.config = next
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
            res.end(
              JSON.stringify({
                ok: false,
                error: error instanceof Error ? error.message : String(error)
              })
            )
          })
      })
      server.once('error', reject)
      server.listen(config.port, LOOPBACK_HOST, () => {
        server.off('error', reject)
        const addr = server.address()
        this.server = server
        this.listeningPort = typeof addr === 'object' && addr ? addr.port : config.port
        resolve()
      })
    })
  }

  private async handleRequest(
    req: IncomingMessage,
    token: string
  ): Promise<Record<string, unknown>> {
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
    const RESERVED_WEBHOOK_TOPICS = [
      'automation.',
      'delegation.',
      'pipeline.',
      'worker.',
      'bot.',
      'card.',
      'proposal.',
      'audit.',
      'im.',
      'a2a.'
    ]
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
    this.server = null
    this.listeningPort = null
    if (!running) {
      return Promise.resolve()
    }
    running.closeAllConnections?.()
    return new Promise((resolve) => running.close(() => resolve()))
  }

  dispose(): Promise<void> {
    return this.stop()
  }
}
