// SQLite store for Hark-style live bot dashboard cards. Runs inside the bots DB worker.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  type ZtcCardBlock,
  type ZtcCardRecord
} from '../../../shared/ztc-cards/ztc-card-types'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import SyncDatabase from '../../sqlite/sync-database'
import {
  ZTC_CARDS_SCHEMA,
  cardRowToRecord,
  type ZtcCardMetaUpdates,
  type ZtcCardPatchPointInput,
  type ZtcCardUpsertInput,
  type ZtcCardsListFilter
} from './ztc-cards-rows'

export type {
  ZtcCardMetaUpdates,
  ZtcCardPatchPointInput,
  ZtcCardUpsertInput,
  ZtcCardsListFilter
} from './ztc-cards-rows'

export class ZtcCardsStore {
  private closed = false

  private constructor(private readonly db: SyncDatabase) {}

  static open(path: string): ZtcCardsStore {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true })
    }
    const db = new SyncDatabase(path)
    db.pragma('journal_mode = WAL')
    db.pragma('busy_timeout = 5000')
    db.exec(ZTC_CARDS_SCHEMA)
    hardenSqliteDatabaseFiles(path)
    return new ZtcCardsStore(db)
  }

  dispose(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    this.db.close()
  }

  shrinkMemory(): void {
    if (!this.db.isTransaction) {
      try {
        this.db.pragma('shrink_memory')
      } catch {
        // Best-effort page cache release.
      }
    }
  }

  pruneExpired(now = Date.now()): number {
    return Number(
      this.db
        .prepare('DELETE FROM bot_cards WHERE expires_at IS NOT NULL AND expires_at <= ?')
        .run(now).changes
    )
  }

  get(ownerBotId: string, cardId: string, now = Date.now()): ZtcCardRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM bot_cards
          WHERE owner_bot_id = ? AND card_id = ?
            AND (expires_at IS NULL OR expires_at > ?)`
      )
      .get(ownerBotId, cardId, now)
    return row ? cardRowToRecord(row) : null
  }

  list(filter: ZtcCardsListFilter = {}, now = Date.now()): ZtcCardRecord[] {
    const clauses: string[] = ['(expires_at IS NULL OR expires_at > ?)']
    const params: (string | number)[] = [now]
    if (filter.ownerBotId) {
      if (filter.includeShared && filter.ownerBotId !== ZTC_CARD_SHARED_OWNER_ID) {
        clauses.push('(owner_bot_id = ? OR owner_bot_id = ?)')
        params.push(filter.ownerBotId, ZTC_CARD_SHARED_OWNER_ID)
      } else {
        clauses.push('owner_bot_id = ?')
        params.push(filter.ownerBotId)
      }
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM bot_cards
          WHERE ${clauses.join(' AND ')}
          ORDER BY pinned DESC, sort_order ASC, updated_at DESC`
      )
      .all(...params)
      .map(cardRowToRecord)
    const wantedTag = filter.tag?.trim().toLowerCase()
    return wantedTag
      ? rows.filter((card) => card.tags.some((tag) => tag.toLowerCase() === wantedTag))
      : rows
  }

  private writeCount = 0

  private maybePruneExpired(now: number): void {
    this.writeCount += 1
    if (this.writeCount % 50 === 0) {
      this.pruneExpired(now)
    }
  }

  upsert(input: ZtcCardUpsertInput, now = Date.now()): ZtcCardRecord {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const existing = this.get(input.ownerBotId, input.cardId, now)
      if (
        input.expectedVersion !== undefined &&
        (!existing || existing.version !== input.expectedVersion)
      ) {
        throw new Error(
          `Card version mismatch for ${input.cardId}: expected ${input.expectedVersion}, found ${existing?.version ?? 0}`
        )
      }
      this.db
        .prepare(
          `INSERT INTO bot_cards (
             owner_bot_id, card_id, title, subtitle, status, span, tags_json, pinned, sort_order,
             version, payload_json, actions_json, updated_by_bot_id, created_at, updated_at, expires_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(owner_bot_id, card_id) DO UPDATE SET
             title = excluded.title,
             subtitle = excluded.subtitle,
             status = excluded.status,
             span = excluded.span,
             tags_json = excluded.tags_json,
             pinned = excluded.pinned,
             sort_order = excluded.sort_order,
             version = excluded.version,
             payload_json = excluded.payload_json,
             actions_json = excluded.actions_json,
             updated_by_bot_id = excluded.updated_by_bot_id,
             created_at = excluded.created_at,
             updated_at = excluded.updated_at,
             expires_at = excluded.expires_at`
        )
        .run(
          input.ownerBotId,
          input.cardId,
          input.title,
          input.subtitle !== undefined ? input.subtitle : (existing?.subtitle ?? null),
          input.status ?? existing?.status ?? 'neutral',
          String(input.span ?? existing?.span ?? 1),
          JSON.stringify(input.tags ?? existing?.tags ?? []),
          input.pinned !== undefined ? (input.pinned ? 1 : 0) : existing?.pinned ? 1 : 0,
          input.sortOrder ?? existing?.sortOrder ?? 100,
          existing ? existing.version + 1 : 1,
          JSON.stringify(input.blocks),
          JSON.stringify(input.actions ?? existing?.actions ?? []),
          input.updatedByBotId ?? null,
          existing?.createdAt ?? now,
          now,
          input.expiresAt !== undefined ? input.expiresAt : (existing?.expiresAt ?? null)
        )
      const saved = this.get(input.ownerBotId, input.cardId, now)
      this.maybePruneExpired(now)
      this.db.exec('COMMIT')
      return saved!
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  patchPoint(input: ZtcCardPatchPointInput, now = Date.now()): ZtcCardRecord {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const existing = this.get(input.ownerBotId, input.cardId, now)
      if (!existing) {
        throw new Error(`Card not found: ${input.ownerBotId}/${input.cardId}`)
      }
      const blocks = structuredClone(existing.blocks)
      const chart = blocks.find(
        (block): block is Extract<ZtcCardBlock, { type: 'chart' }> =>
          block.type === 'chart' && (!input.blockId || block.id === input.blockId)
      )
      if (!chart) {
        throw new Error(
          input.blockId
            ? `Chart block "${input.blockId}" not found on card "${input.cardId}"`
            : `No chart block found on card "${input.cardId}"`
        )
      }
      let series = chart.series.find((entry) => entry.id === input.seriesId)
      if (!series) {
        if (chart.series.length >= 8) {
          throw new Error(
            `Chart block "${chart.id ?? 'chart'}" already has the maximum of 8 series`
          )
        }
        series = {
          id: input.seriesId,
          name: input.seriesName ?? input.seriesId,
          ...(input.colorToken ? { colorToken: input.colorToken } : {}),
          points: []
        }
        chart.series.push(series)
      } else {
        if (input.seriesName) {
          series.name = input.seriesName
        }
        if (input.colorToken) {
          series.colorToken = input.colorToken
        }
      }
      const nextPoint = {
        x: input.x,
        y: input.y,
        ...(input.label !== undefined ? { label: input.label } : {}),
        ...(input.drillDown !== undefined ? { drillDown: input.drillDown } : {})
      }
      const idx = series.points.findIndex((point) => point.x === input.x)
      if (idx !== -1) {
        series.points[idx] = nextPoint
      } else {
        series.points.push(nextPoint)
      }
      const maxPoints = input.maxPoints ?? 300
      if (series.points.length > maxPoints) {
        series.points = series.points.slice(series.points.length - maxPoints)
      }
      this.db
        .prepare(
          `UPDATE bot_cards
              SET payload_json = ?, status = ?, subtitle = ?, version = ?,
                  updated_by_bot_id = ?, updated_at = ?
            WHERE owner_bot_id = ? AND card_id = ?`
        )
        .run(
          JSON.stringify(blocks),
          input.status ?? existing.status,
          input.subtitle !== undefined ? input.subtitle : existing.subtitle,
          existing.version + 1,
          input.updatedByBotId ?? null,
          now,
          input.ownerBotId,
          input.cardId
        )
      const saved = this.get(input.ownerBotId, input.cardId, now)
      this.maybePruneExpired(now)
      this.db.exec('COMMIT')
      return saved!
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  updateMeta(
    ownerBotId: string,
    cardId: string,
    updates: ZtcCardMetaUpdates,
    now = Date.now()
  ): ZtcCardRecord | null {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const existing = this.get(ownerBotId, cardId, now)
      if (!existing) {
        this.db.exec('ROLLBACK')
        return null
      }
      this.db
        .prepare(
          `UPDATE bot_cards
              SET pinned = ?, sort_order = ?, span = ?, version = ?, updated_at = ?
            WHERE owner_bot_id = ? AND card_id = ?`
        )
        .run(
          updates.pinned !== undefined ? (updates.pinned ? 1 : 0) : existing.pinned ? 1 : 0,
          updates.sortOrder ?? existing.sortOrder,
          String(updates.span ?? existing.span),
          existing.version + 1,
          now,
          ownerBotId,
          cardId
        )
      const saved = this.get(ownerBotId, cardId, now)
      this.db.exec('COMMIT')
      return saved
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  remove(ownerBotId: string, cardId: string): boolean {
    return (
      this.db
        .prepare('DELETE FROM bot_cards WHERE owner_bot_id = ? AND card_id = ?')
        .run(ownerBotId, cardId).changes > 0
    )
  }

  removeByBot(ownerBotId: string): number {
    return Number(
      this.db.prepare('DELETE FROM bot_cards WHERE owner_bot_id = ?').run(ownerBotId).changes
    )
  }
}
