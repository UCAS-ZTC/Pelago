// SQLite WAL store for Pelago 30-min scratch pool, verbatim temporalIndex, and reference backlinks.
import type {
  PelagoScratchKind,
  PelagoScratchPayload,
  PelagoScratchReference,
  PelagoTemporalIndexEntry
} from '../../shared/references/pelago-reference-contracts'
import {
  openWalDatabase,
  runInWalTransaction,
  shrinkAndReclaimIdleWalDatabase
} from '../sqlite/open-wal-database'
import type SyncDatabase from '../sqlite/sync-database'
import {
  REFERENCES_SCHEMA_V1,
  rowToScratch,
  rowToTemporal,
  type PelagoReferenceBacklink,
  type RawScratchRow,
  type RawTemporalRow
} from './pelago-reference-store-rows'

export type { PelagoReferenceBacklink }

export class PelagoReferenceStore {
  private closed = false

  private constructor(private readonly db: SyncDatabase) {}

  static open(path: string): PelagoReferenceStore {
    const db = openWalDatabase({
      path,
      schemaVersion: 1,
      migrate: (conn) => {
        conn.exec(REFERENCES_SCHEMA_V1)
      }
    })
    return new PelagoReferenceStore(db)
  }

  dispose(): void {
    if (!this.closed) {
      this.closed = true
      this.db.close()
    }
  }

  shrinkMemory(): void {
    if (!this.closed) {
      shrinkAndReclaimIdleWalDatabase(this.db)
    }
  }

  insertScratch(input: {
    id: string
    kind: PelagoScratchKind
    label: string
    payload: PelagoScratchPayload
    sessionId: string | null
    workspaceId: string | null
    createdAt: number
    expiresAt: number | null
  }): PelagoScratchReference {
    this.db
      .prepare(
        `INSERT INTO pelago_scratch_references
          (id, kind, label, payload_json, session_id, workspace_id, created_at, expires_at, expired_at, reminded_at, cited_at, cited_in_session_id, promoted_uri)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL)`
      )
      .run(
        input.id,
        input.kind,
        input.label,
        JSON.stringify(input.payload),
        input.sessionId,
        input.workspaceId,
        input.createdAt,
        input.expiresAt
      )
    return this.getScratch(input.id)!
  }

  getScratch(id: string): PelagoScratchReference | null {
    const row = this.db
      .prepare('SELECT * FROM pelago_scratch_references WHERE id = ?')
      .get(id) as RawScratchRow | undefined
    return row ? rowToScratch(row) : null
  }

  listScratch(options: { includeExpired?: boolean; limit?: number } = {}): PelagoScratchReference[] {
    const cap = Math.max(1, Math.min(200, Math.floor(options.limit ?? 50)))
    const rows = options.includeExpired
      ? (this.db
          .prepare('SELECT * FROM pelago_scratch_references ORDER BY created_at DESC LIMIT ?')
          .all(cap) as RawScratchRow[])
      : (this.db
          .prepare(
            'SELECT * FROM pelago_scratch_references WHERE expired_at IS NULL OR cited_at IS NOT NULL ORDER BY created_at DESC LIMIT ?'
          )
          .all(cap) as RawScratchRow[])
    return rows.map(rowToScratch)
  }

  updateScratch(
    id: string,
    patch: Partial<{
      payload: PelagoScratchPayload
      expiresAt: number | null
      expiredAt: number | null
      remindedAt: number | null
      citedAt: number | null
      citedInSessionId: string | null
      promotedUri: string | null
    }>
  ): PelagoScratchReference | null {
    const current = this.getScratch(id)
    if (!current) {
      return null
    }
    this.db
      .prepare(
        `UPDATE pelago_scratch_references
         SET payload_json = ?, expires_at = ?, expired_at = ?, reminded_at = ?,
             cited_at = ?, cited_in_session_id = ?, promoted_uri = ?
         WHERE id = ?`
      )
      .run(
        JSON.stringify(patch.payload !== undefined ? patch.payload : current.payload),
        patch.expiresAt !== undefined ? patch.expiresAt : current.expiresAt,
        patch.expiredAt !== undefined ? patch.expiredAt : current.expiredAt,
        patch.remindedAt !== undefined ? patch.remindedAt : current.remindedAt,
        patch.citedAt !== undefined ? patch.citedAt : current.citedAt,
        patch.citedInSessionId !== undefined ? patch.citedInSessionId : current.citedInSessionId,
        patch.promotedUri !== undefined ? patch.promotedUri : current.promotedUri,
        id
      )
    return this.getScratch(id)
  }

  deleteScratchRow(id: string): boolean {
    return this.db.prepare('DELETE FROM pelago_scratch_references WHERE id = ?').run(id).changes > 0
  }

  recordBacklink(input: PelagoReferenceBacklink): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO pelago_reference_backlinks
          (reference_uri, source_session_id, source_message_id, label, cited_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run(input.referenceUri, input.sourceSessionId, input.sourceMessageId, input.label, input.citedAt)
  }

  listBacklinks(referenceUri: string, limit = 50): PelagoReferenceBacklink[] {
    const cap = Math.max(1, Math.min(200, Math.floor(limit)))
    const rows = this.db
      .prepare(
        'SELECT reference_uri, source_session_id, source_message_id, label, cited_at FROM pelago_reference_backlinks WHERE reference_uri = ? ORDER BY cited_at DESC LIMIT ?'
      )
      .all(referenceUri, cap) as {
      reference_uri: string
      source_session_id: string
      source_message_id: string
      label: string
      cited_at: number
    }[]
    return rows.map((r) => ({
      referenceUri: r.reference_uri,
      sourceSessionId: r.source_session_id,
      sourceMessageId: r.source_message_id,
      label: r.label,
      citedAt: r.cited_at
    }))
  }

  hasBacklink(referenceUri: string): boolean {
    const row = this.db
      .prepare('SELECT 1 AS hit FROM pelago_reference_backlinks WHERE reference_uri = ? LIMIT 1')
      .get(referenceUri) as { hit: number } | undefined
    return Boolean(row)
  }

  upsertTemporalEntries(entries: readonly PelagoTemporalIndexEntry[]): void {
    if (entries.length === 0) {
      return
    }
    runInWalTransaction(this.db, () => {
      const stmt = this.db.prepare(
        `INSERT OR REPLACE INTO pelago_temporal_index
          (id, reference_uri, session_id, message_id, source_hash, excerpt_quote, event_date, due_date, completed_date, state, recorded_at, source_sent_at, verified_verbatim)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const e of entries) {
        stmt.run(
          e.id, e.referenceUri, e.sessionId, e.messageId, e.sourceHash, e.excerptQuote,
          e.eventDate, e.dueDate, e.completedDate, e.state, e.recordedAt, e.sourceSentAt,
          e.verifiedVerbatim ? 1 : 0
        )
      }
    })
  }

  queryTemporalEntries(filter: {
    referenceUri?: string
    sessionId?: string
    startDate?: string
    endDate?: string
    limit?: number
  }): PelagoTemporalIndexEntry[] {
    const clauses: string[] = ['verified_verbatim = 1']
    const args: (string | number)[] = []
    if (filter.referenceUri) {
      clauses.push('reference_uri = ?')
      args.push(filter.referenceUri)
    }
    if (filter.sessionId) {
      clauses.push('session_id = ?')
      args.push(filter.sessionId)
    }
    if (filter.startDate && filter.endDate) {
      clauses.push(
        '((event_date >= ? AND event_date <= ?) OR (due_date >= ? AND due_date <= ?) OR (completed_date >= ? AND completed_date <= ?))'
      )
      args.push(filter.startDate, filter.endDate, filter.startDate, filter.endDate, filter.startDate, filter.endDate)
    }
    const cap = Math.max(1, Math.min(200, Math.floor(filter.limit ?? 50)))
    args.push(cap)
    const rows = this.db
      .prepare(
        `SELECT * FROM pelago_temporal_index WHERE ${clauses.join(' AND ')} ORDER BY source_sent_at DESC, recorded_at DESC LIMIT ?`
      )
      .all(...args) as RawTemporalRow[]
    return rows.map(rowToTemporal)
  }
}
