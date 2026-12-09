// Fragment reassembler & zero-cast JSON helpers for Feishu `pbbp2` DATA frames.
import { BoundedMap } from '../../shared/collections/bounded-map'
import { pbbp2HeaderValue, type Pbbp2Frame } from './feishu-pbbp2-codec'

const FRAGMENT_TTL_MS = 60_000
const MAX_FRAGMENT_BUCKETS = 256
const MAX_FRAGMENTS_PER_MSG = 64
const MAX_REASSEMBLER_BYTES = 16 * 1024 * 1024
const UNSIGNED_INT_RE = /^\d+$/

export function toJsonRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) {
    out[k] = v
  }
  return out
}

export function parseJsonRecord(raw: string): Record<string, unknown> | null {
  try {
    return toJsonRecord(JSON.parse(raw))
  } catch {
    return null
  }
}

type FragmentBucket = {
  sum: number
  received: number
  bytes: number
  chunks: (Uint8Array | undefined)[]
  createdAt: number
}

function parseStrictUint(raw: string | undefined, fallback: number): number {
  if (!raw || !UNSIGNED_INT_RE.test(raw)) {
    return fallback
  }
  const parsed = Number.parseInt(raw, 10)
  return Number.isSafeInteger(parsed) ? parsed : fallback
}

export class FeishuFrameReassembler {
  private readonly fragments = new BoundedMap<string, FragmentBucket>({
    maxEntries: MAX_FRAGMENT_BUCKETS,
    onEvict: (bucket) => {
      this.totalBytes = Math.max(0, this.totalBytes - bucket.bytes)
    }
  })
  private totalBytes = 0

  clear(): void {
    this.fragments.clear()
    this.totalBytes = 0
  }

  private evictExpired(now: number): void {
    for (const [k, v] of this.fragments.entries()) {
      if (now - v.createdAt > FRAGMENT_TTL_MS) {
        this.totalBytes = Math.max(0, this.totalBytes - v.bytes)
        this.fragments.delete(k)
      }
    }
  }

  /** Returns full reassembled payload bytes once all slices arrive, or `null` if incomplete. */
  push(frame: Pbbp2Frame): Uint8Array | null {
    const payload = frame.payload ?? new Uint8Array(0)
    const sum = parseStrictUint(pbbp2HeaderValue(frame, 'sum'), 1)
    if (sum <= 1) {
      return payload
    }
    if (sum > MAX_FRAGMENTS_PER_MSG) {
      return null
    }
    const seq = parseStrictUint(pbbp2HeaderValue(frame, 'seq'), -1)
    const msgId = pbbp2HeaderValue(frame, 'message_id') ?? ''
    if (!msgId || seq < 0 || seq >= sum) {
      return null
    }
    const now = Date.now()
    this.evictExpired(now)
    let bucket = this.fragments.get(msgId)
    if (bucket && bucket.sum !== sum) {
      this.totalBytes = Math.max(0, this.totalBytes - bucket.bytes)
      this.fragments.delete(msgId)
      bucket = undefined
    }
    if (!bucket) {
      bucket = {
        sum,
        received: 0,
        bytes: 0,
        chunks: Array.from<Uint8Array | undefined>({ length: sum }),
        createdAt: now
      }
      this.fragments.set(msgId, bucket)
    }
    if (!bucket.chunks[seq]) {
      if (this.totalBytes + payload.byteLength > MAX_REASSEMBLER_BYTES) {
        return null
      }
      bucket.chunks[seq] = payload
      bucket.received += 1
      bucket.bytes += payload.byteLength
      this.totalBytes += payload.byteLength
    }
    if (bucket.received < sum) {
      return null
    }
    this.totalBytes = Math.max(0, this.totalBytes - bucket.bytes)
    this.fragments.delete(msgId)
    const parts: Uint8Array[] = []
    for (const chunk of bucket.chunks) {
      if (!chunk) {
        return null
      }
      parts.push(chunk)
    }
    return Buffer.concat(parts)
  }
}
