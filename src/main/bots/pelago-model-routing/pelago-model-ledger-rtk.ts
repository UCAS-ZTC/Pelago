// SQLite persistence helpers for post-policy RTK output compression savings in `pelago-model-ledger.sqlite`.
import type {
  PelagoOutputCompressionEventInput,
  PelagoOutputCompressionSavingsSummary
} from '../../../shared/ztc-bots/pelago-model-finops-types'
import type SyncDatabase from '../../sqlite/sync-database'
import { safeNonNegInt } from './pelago-model-finops-aggregation'

const DAY_MS = 24 * 60 * 60 * 1000

export function insertOutputCompressionEventRow(
  db: SyncDatabase,
  event: PelagoOutputCompressionEventInput,
  now: number
): boolean {
  if (!event.id || !event.sessionId || !event.commandFamily) {
    return false
  }
  const raw = safeNonNegInt(event.rawTokens)
  const compressed = safeNonNegInt(event.compressedTokens)
  const saved = Math.max(0, Math.min(raw, safeNonNegInt(event.savedTokens)))
  if (saved <= 0) {
    return false
  }
  const info = db
    .prepare(
      `INSERT OR IGNORE INTO pelago_output_compression_savings
       (id, session_id, bot_id, command_family, raw_tokens, compressed_tokens, saved_tokens, usage_scope, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      event.id.slice(0, 200),
      event.sessionId.slice(0, 160),
      event.botId ? event.botId.slice(0, 128) : null,
      event.commandFamily.slice(0, 48),
      raw,
      compressed,
      saved,
      event.usageScope ?? 'engineering',
      now
    )
  return info.changes > 0
}

export function queryOutputCompressionSummary(
  db: SyncDatabase,
  windowDays = 7,
  now = Date.now()
): PelagoOutputCompressionSavingsSummary {
  const days = Math.max(1, Math.min(90, Math.floor(Number.isFinite(windowDays) ? windowDays : 7)))
  const rows = db
    .prepare(
      `SELECT command_family, COUNT(*) AS events,
              COALESCE(SUM(raw_tokens), 0) AS raw_tokens,
              COALESCE(SUM(compressed_tokens), 0) AS compressed_tokens,
              COALESCE(SUM(saved_tokens), 0) AS saved_tokens
       FROM pelago_output_compression_savings
       WHERE created_at >= ?
       GROUP BY command_family
       ORDER BY saved_tokens DESC`
    )
    .all(now - days * DAY_MS) as {
    command_family: string
    events: number
    raw_tokens: number
    compressed_tokens: number
    saved_tokens: number
  }[]
  let events = 0
  let rawTokens = 0
  let compressedTokens = 0
  let savedTokens = 0
  const byFamily = rows.map((r) => {
    events += r.events
    rawTokens += r.raw_tokens
    compressedTokens += r.compressed_tokens
    savedTokens += r.saved_tokens
    return {
      commandFamily: r.command_family,
      events: r.events,
      rawTokens: r.raw_tokens,
      compressedTokens: r.compressed_tokens,
      savedTokens: r.saved_tokens,
      savingsPercent: r.raw_tokens > 0 ? Math.min(99, Math.round((r.saved_tokens / r.raw_tokens) * 100)) : 0
    }
  })
  return {
    events,
    rawTokens,
    compressedTokens,
    savedTokens,
    savingsPercent: rawTokens > 0 ? Math.min(99, Math.round((savedTokens / rawTokens) * 100)) : 0,
    byFamily
  }
}
