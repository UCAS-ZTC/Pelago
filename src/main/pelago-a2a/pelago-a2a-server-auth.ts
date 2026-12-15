// Constant-time SHA-256 Bearer auth (with cached digests), per-token & per-IP rate limiters, and bounded body reader.
import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import {
  PELAGO_A2A_MAX_BODY_BYTES,
  type PelagoA2aClientTokenMeta
} from '../../shared/pelago-a2a/pelago-a2a-contract'
import { hasForbiddenJsonKey } from '../../shared/ztc-events/ztc-json-path-evaluator'
import type { PelagoA2aSecretVault } from './pelago-a2a-vault'

const HOUR_MS = 60 * 60_000
const MINUTE_MS = 60_000
const BODY_READ_TIMEOUT_MS = 15_000
const MAX_IP_BUCKETS = 1_024
const BEARER_HEADER_RE = /^bearer\s+(\S+)$/i

export class PelagoA2aHttpError extends Error {
  constructor(
    readonly status: number,
    readonly rpcCode: number,
    message: string,
    readonly options?: { rpcId?: string | number | null; closeConnection?: boolean }
  ) {
    super(message)
  }
}

function sha256Buffer(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest()
}

export function extractBearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization
  if (typeof header !== 'string') {
    return null
  }
  const match = BEARER_HEADER_RE.exec(header.trim())
  const token = match?.[1] ?? ''
  return token.length > 0 && token.length <= 512 ? token : null
}

/** Caches SHA-256 digests of active server tokens in memory to avoid per-request keyring/disk I/O amplification. */
export class PelagoA2aTokenDigestCache {
  private readonly digests = new Map<string, Buffer | null>()

  async getDigest(tokenId: string, vault: PelagoA2aSecretVault): Promise<Buffer | null> {
    if (this.digests.has(tokenId)) {
      return this.digests.get(tokenId) ?? null
    }
    const stored = await vault.getServerToken(tokenId).catch(() => null)
    const digest = stored ? sha256Buffer(stored) : null
    this.digests.set(tokenId, digest)
    return digest
  }

  invalidate(tokenId?: string): void {
    if (tokenId) {
      this.digests.delete(tokenId)
    } else {
      this.digests.clear()
    }
  }
}

/**
 * Constant-time bearer verification across all enabled client tokens.
 * Evaluates every enabled token without early exit to prevent timing/enumeration oracles.
 */
export async function authenticateA2aBearerToken(
  provided: string | null,
  tokens: readonly PelagoA2aClientTokenMeta[],
  vault: PelagoA2aSecretVault,
  cache?: PelagoA2aTokenDigestCache
): Promise<PelagoA2aClientTokenMeta | null> {
  if (!provided) {
    return null
  }
  const providedDigest = sha256Buffer(provided)
  let matched: PelagoA2aClientTokenMeta | null = null
  for (const meta of tokens) {
    if (!meta.enabled) {
      continue
    }
    const storedDigest = cache
      ? await cache.getDigest(meta.tokenId, vault)
      : await vault
          .getServerToken(meta.tokenId)
          .then((s) => (s ? sha256Buffer(s) : null))
          .catch(() => null)
    if (!storedDigest) {
      continue
    }
    if (timingSafeEqual(providedDigest, storedDigest) && matched === null) {
      matched = meta
    }
  }
  return matched
}

/** Sliding 1-hour window per-token rate limiter with periodic stale-entry eviction and persistence snapshots. */
export class PelagoA2aTokenRateLimiter {
  private readonly hitsByToken = new Map<string, number[]>()
  private ops = 0

  constructor(private readonly onMutated?: (snapshot: Record<string, number[]>) => void) {}

  admit(tokenId: string, maxPerHour: number, now = Date.now()): boolean {
    const cap = Number.isFinite(maxPerHour) && maxPerHour >= 1 ? maxPerHour : 1
    const cutoff = now - HOUR_MS
    this.ops += 1
    if (this.ops % 64 === 0) {
      for (const [k, list] of this.hitsByToken) {
        const kept = list.filter((ts) => ts > cutoff)
        if (kept.length === 0) {
          this.hitsByToken.delete(k)
        } else {
          this.hitsByToken.set(k, kept)
        }
      }
    }
    const recent = (this.hitsByToken.get(tokenId) ?? []).filter((ts) => ts > cutoff)
    if (recent.length >= cap) {
      this.hitsByToken.set(tokenId, recent)
      return false
    }
    recent.push(now)
    this.hitsByToken.set(tokenId, recent)
    this.onMutated?.(this.exportSnapshot(now))
    return true
  }

  exportSnapshot(now = Date.now()): Record<string, number[]> {
    const cutoff = now - HOUR_MS
    const out: Record<string, number[]> = {}
    for (const [tokenId, list] of this.hitsByToken) {
      const kept = list.filter((ts) => ts > cutoff)
      if (kept.length > 0) {
        out[tokenId] = kept
      }
    }
    return out
  }

  hydrate(snapshot: Record<string, number[]>, now = Date.now()): void {
    const cutoff = now - HOUR_MS
    for (const [tokenId, list] of Object.entries(snapshot)) {
      const merged = [...(this.hitsByToken.get(tokenId) ?? []), ...list]
        .filter((ts) => Number.isFinite(ts) && ts > cutoff)
        .sort((a, b) => a - b)
      if (merged.length > 0) {
        this.hitsByToken.set(tokenId, merged)
      }
    }
  }

  prune(tokenId?: string): void {
    if (tokenId) {
      this.hitsByToken.delete(tokenId)
    } else {
      this.hitsByToken.clear()
    }
    this.onMutated?.(this.exportSnapshot())
  }
}

/** Bounded LRU-capped per-IP sliding 1-minute limiter for unauthenticated/auth traffic. */
export class PelagoA2aIpRateLimiter {
  private readonly hitsByIp = new Map<string, number[]>()

  admit(ip: string, maxPerMinute = 120, now = Date.now()): boolean {
    const key = ip || 'unknown'
    const cutoff = now - MINUTE_MS
    const recent = (this.hitsByIp.get(key) ?? []).filter((ts) => ts > cutoff)
    this.hitsByIp.delete(key)
    if (recent.length >= maxPerMinute) {
      this.hitsByIp.set(key, recent)
      return false
    }
    recent.push(now)
    this.hitsByIp.set(key, recent)
    if (this.hitsByIp.size > MAX_IP_BUCKETS) {
      const oldest = this.hitsByIp.keys().next().value
      if (oldest !== undefined) {
        this.hitsByIp.delete(oldest)
      }
    }
    return true
  }

  clear(): void {
    this.hitsByIp.clear()
  }
}

export async function readBoundedA2aJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let total = 0
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    req.destroy(new Error('Request body timed out.'))
  }, BODY_READ_TIMEOUT_MS)
  timer.unref?.()

  try {
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buf.length
      if (total > PELAGO_A2A_MAX_BODY_BYTES) {
        // Pause (do not destroy) so the server can write HTTP 413 before closing the socket.
        req.pause()
        throw new PelagoA2aHttpError(413, -32600, 'Request body exceeds 256 KiB limit.', {
          closeConnection: true
        })
      }
      chunks.push(buf)
    }
  } catch (error) {
    if (error instanceof PelagoA2aHttpError) {
      throw error
    }
    if (timedOut) {
      throw new PelagoA2aHttpError(408, -32600, 'Request body read timed out.', {
        closeConnection: true
      })
    }
    throw new PelagoA2aHttpError(400, -32700, 'Failed to read JSON-RPC request body.')
  } finally {
    clearTimeout(timer)
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) {
    throw new PelagoA2aHttpError(400, -32700, 'Empty JSON-RPC body.')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new PelagoA2aHttpError(400, -32700, 'Invalid JSON body.')
  }
  if (hasForbiddenJsonKey(parsed)) {
    throw new PelagoA2aHttpError(400, -32600, 'Request contains forbidden prototype keys.')
  }
  return parsed
}

export function formatA2aJsonRpcResult(id: string | number | null, result: unknown): string {
  return JSON.stringify({ jsonrpc: '2.0', id, result })
}

export function formatA2aJsonRpcError(
  id: string | number | null,
  code: number,
  message: string
): string {
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } })
}

export function formatA2aSseFrame(payload: string): string {
  return `data: ${payload}\n\n`
}
