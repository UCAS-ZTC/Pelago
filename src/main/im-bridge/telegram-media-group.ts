// Telegram Media Group (album) inbound aggregator merging multi-photo/file updates into one turn.
import { parseTelegramInboundMessage, type ImInboundMessage } from './im-bridge-inbound-types'
import type { TelegramMessage } from './telegram-bot-types'

const DEFAULT_ALBUM_DEBOUNCE_MS = 600
const MAX_ALBUM_ITEMS = 10

type PendingAlbum = {
  messages: TelegramMessage[]
  timer: ReturnType<typeof setTimeout>
}

export class TelegramMediaGroupAggregator {
  private readonly debounceMs: number
  private readonly pending = new Map<string, PendingAlbum>()
  private readonly onEmit: (msg: ImInboundMessage) => Promise<void> | void

  constructor(
    onEmit: (msg: ImInboundMessage) => Promise<void> | void,
    options?: { debounceMs?: number }
  ) {
    this.onEmit = onEmit
    this.debounceMs = Math.max(20, options?.debounceMs ?? DEFAULT_ALBUM_DEBOUNCE_MS)
  }

  /** Accepts a raw Telegram message; buffers media_group_id items and emits single messages immediately. */
  async push(raw: TelegramMessage): Promise<void> {
    const groupId = raw.media_group_id?.trim()
    if (!groupId) {
      const parsed = parseTelegramInboundMessage(raw)
      if (parsed) {
        await this.onEmit(parsed)
      }
      return
    }
    const key = `${raw.chat.id}:${groupId}`
    const existing = this.pending.get(key)
    if (existing) {
      clearTimeout(existing.timer)
      existing.messages.push(raw)
      if (existing.messages.length >= MAX_ALBUM_ITEMS) {
        this.pending.delete(key)
        await this.emitCombined(existing.messages)
        return
      }
      existing.timer = setTimeout(() => {
        void this.flushKey(key)
      }, this.debounceMs)
      existing.timer.unref?.()
      return
    }
    const timer = setTimeout(() => {
      void this.flushKey(key)
    }, this.debounceMs)
    timer.unref?.()
    this.pending.set(key, { messages: [raw], timer })
  }

  async flushAll(): Promise<void> {
    const keys = [...this.pending.keys()]
    for (const key of keys) {
      await this.flushKey(key)
    }
  }

  dispose(): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer)
    }
    this.pending.clear()
  }

  private async flushKey(key: string): Promise<void> {
    const entry = this.pending.get(key)
    if (!entry) {
      return
    }
    clearTimeout(entry.timer)
    this.pending.delete(key)
    await this.emitCombined(entry.messages)
  }

  private async emitCombined(rawList: readonly TelegramMessage[]): Promise<void> {
    const sorted = [...rawList].sort((a, b) => a.message_id - b.message_id)
    const parsedItems = sorted
      .map((item) => parseTelegramInboundMessage(item))
      .filter((item): item is ImInboundMessage => item !== null)
    if (parsedItems.length === 0) {
      return
    }
    const first = parsedItems[0]!
    const texts = parsedItems.map((m) => m.text.trim()).filter(Boolean)
    const attachments = parsedItems.flatMap((m) => m.attachments ?? [])
    const combined: ImInboundMessage = {
      ...first,
      text: texts.join('\n'),
      ...(attachments.length > 0 ? { attachments } : {})
    }
    await this.onEmit(combined)
  }
}
