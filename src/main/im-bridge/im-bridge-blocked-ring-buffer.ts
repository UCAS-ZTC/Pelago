// Fixed-capacity ring buffer capturing recently blocked/unpaired IM senders for one-click Settings approval.
import { redactSecretLike } from '../../shared/crash-reporting/crash-report-redaction'
import type { BlockedSenderEntry } from '../../shared/im-bridge/im-bridge-extended-schemas'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'

const CONTROL_CHARS_RE = /\p{Cc}+/gu
const MAX_PREVIEW_CHARS = 120
const DEFAULT_CAPACITY = 10

function sanitizePreview(raw: string): string {
  const clean = redactSecretLike(raw).replace(CONTROL_CHARS_RE, ' ').replace(/\s+/g, ' ').trim()
  return sliceAtCodeUnitLimit(clean, MAX_PREVIEW_CHARS)
}

function sanitizeField(raw: string | undefined, maxLen = 128): string | undefined {
  if (!raw) {
    return undefined
  }
  const clean = raw.replace(CONTROL_CHARS_RE, ' ').replace(/\s+/g, ' ').trim()
  return clean ? sliceAtCodeUnitLimit(clean, maxLen) : undefined
}

export class BlockedRingBuffer {
  private readonly capacity: number
  private entries: BlockedSenderEntry[] = []

  constructor(capacity = DEFAULT_CAPACITY) {
    this.capacity = Math.max(1, Math.floor(capacity))
  }

  /** Records a blocked sender or group; deduplicates by (channel, kind, id) and keeps newest first. */
  record(input: {
    id: string
    kind: 'user' | 'group'
    channel: string
    displayName?: string
    chatId?: string
    preview: string
    at?: number
  }): BlockedSenderEntry | null {
    const id = sanitizeField(input.id)
    const channel = sanitizeField(input.channel, 32)
    if (!id || !channel) {
      return null
    }
    const displayName = sanitizeField(input.displayName)
    const chatId = sanitizeField(input.chatId)
    const entry: BlockedSenderEntry = {
      id,
      kind: input.kind,
      channel,
      ...(displayName ? { displayName } : {}),
      ...(chatId ? { chatId } : {}),
      preview: sanitizePreview(input.preview),
      at: typeof input.at === 'number' && Number.isFinite(input.at) ? input.at : Date.now()
    }
    this.entries = [
      entry,
      ...this.entries.filter(
        (existing) =>
          !(
            existing.channel === entry.channel &&
            existing.kind === entry.kind &&
            existing.id === entry.id
          )
      )
    ].slice(0, this.capacity)
    return entry
  }

  list(channel?: string): BlockedSenderEntry[] {
    const filtered = channel
      ? this.entries.filter((e) => e.channel === channel)
      : this.entries
    return filtered.map((e) => ({ ...e }))
  }

  remove(channel: string, kind: 'user' | 'group', id: string): boolean {
    const before = this.entries.length
    this.entries = this.entries.filter(
      (e) => !(e.channel === channel && e.kind === kind && e.id === id)
    )
    return this.entries.length < before
  }

  clear(channel?: string): void {
    if (!channel) {
      this.entries = []
      return
    }
    this.entries = this.entries.filter((e) => e.channel !== channel)
  }

  get size(): number {
    return this.entries.length
  }
}
