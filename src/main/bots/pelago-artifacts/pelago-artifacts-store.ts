// SQLite store for Pelago Verified Artifacts and Shared Brain provenance sidecar. Runs inside bots DB worker only.
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { clampUtf8TextPrefix } from '../../../shared/text/utf8-byte-limits'
import {
  PELAGO_ARTIFACT_MAX_SNAPSHOT_BYTES,
  type PelagoMemoryProvenanceRecord,
  type PelagoVerifiedArtifact,
  type PelagoVerifiedArtifactSummary
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import { hardenSqliteDatabaseFiles } from '../../sqlite/harden-database-files'
import SyncDatabase from '../../sqlite/sync-database'
import {
  PELAGO_ARTIFACTS_SCHEMA,
  artifactRowToRecord,
  artifactRowToSummary,
  hashMemoryFactText,
  memoryProvenanceRowToRecord,
  type PelagoArtifactsListFilter,
  type PelagoMemoryProvenanceLinkInput
} from './pelago-artifacts-rows'

export type {
  PelagoArtifactsListFilter,
  PelagoMemoryProvenanceLinkInput
} from './pelago-artifacts-rows'

const MAX_RETAINED_ARTIFACTS = 2_000
const RETENTION_WINDOW_MS = 90 * 24 * 60 * 60 * 1_000

export class PelagoArtifactsStore {
  private closed = false

  private constructor(private readonly db: SyncDatabase) {}

  static open(path: string): PelagoArtifactsStore {
    if (path !== ':memory:') {
      mkdirSync(dirname(path), { recursive: true })
    }
    const db = new SyncDatabase(path)
    db.pragma('journal_mode = WAL')
    db.pragma('busy_timeout = 5000')
    db.exec(PELAGO_ARTIFACTS_SCHEMA)
    const cols = db.prepare('PRAGMA table_info(pelago_artifacts)').all()
    if (!cols.some((col) => col.name === 'metadata_json')) {
      db.exec('ALTER TABLE pelago_artifacts ADD COLUMN metadata_json TEXT')
    }
    hardenSqliteDatabaseFiles(path)
    return new PelagoArtifactsStore(db)
  }

  private runInTransaction<T>(fn: () => T): T {
    if (this.db.isTransaction) {
      return fn()
    }
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const value = fn()
      this.db.exec('COMMIT')
      return value
    } catch (error) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // Ignore secondary rollback errors.
      }
      throw error
    }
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

  save(artifact: PelagoVerifiedArtifact): PelagoVerifiedArtifact {
    const clampedSources = artifact.sources.map((source) =>
      source.snapshotText
        ? {
            ...source,
            snapshotText: clampUtf8TextPrefix(
              source.snapshotText,
              PELAGO_ARTIFACT_MAX_SNAPSHOT_BYTES
            )
          }
        : source
    )
    const persisted: PelagoVerifiedArtifact = { ...artifact, sources: clampedSources }
    const sourceLabels = clampedSources.map((s) => s.label)
    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO pelago_artifacts (
            artifact_id, schema_version, title, description, producer_kind,
            producer_bot_id, session_id, task_id, context_id, worktree_id,
            verdict, grounding_rate, span_count, source_labels_json,
            sources_json, parts_json, spans_json, verification_json, model_used_json,
            metadata_json, created_at, updated_at, expires_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(artifact_id) DO UPDATE SET
            schema_version = excluded.schema_version,
            title = excluded.title,
            description = excluded.description,
            producer_kind = excluded.producer_kind,
            producer_bot_id = excluded.producer_bot_id,
            session_id = excluded.session_id,
            task_id = excluded.task_id,
            context_id = excluded.context_id,
            worktree_id = excluded.worktree_id,
            verdict = excluded.verdict,
            grounding_rate = excluded.grounding_rate,
            span_count = excluded.span_count,
            source_labels_json = excluded.source_labels_json,
            sources_json = excluded.sources_json,
            parts_json = excluded.parts_json,
            spans_json = excluded.spans_json,
            verification_json = excluded.verification_json,
            model_used_json = excluded.model_used_json,
            metadata_json = excluded.metadata_json,
            updated_at = excluded.updated_at,
            expires_at = excluded.expires_at`
        )
        .run(
          persisted.artifactId,
          persisted.schemaVersion,
          persisted.title,
          persisted.description,
          persisted.producerKind,
          persisted.producerBotId,
          persisted.sessionId,
          persisted.taskId,
          persisted.contextId,
          persisted.worktreeId,
          persisted.verification.verdict,
          persisted.verification.groundingRate,
          persisted.spans.length,
          JSON.stringify(sourceLabels),
          JSON.stringify(clampedSources),
          JSON.stringify(persisted.parts),
          JSON.stringify(persisted.spans),
          JSON.stringify(persisted.verification),
          persisted.modelUsed ? JSON.stringify(persisted.modelUsed) : null,
          persisted.metadata ? JSON.stringify(persisted.metadata) : null,
          persisted.createdAt,
          persisted.updatedAt,
          persisted.expiresAt
        )
      this.pruneRetention(Date.now())
    })
    return persisted
  }

  get(artifactId: string, includeSnapshot = true, now = Date.now()): PelagoVerifiedArtifact | null {
    const row = this.db
      .prepare(
        `SELECT * FROM pelago_artifacts
          WHERE artifact_id = ?
            AND (expires_at IS NULL OR expires_at > ?)`
      )
      .get(artifactId, now)
    return row ? artifactRowToRecord(row, includeSnapshot) : null
  }

  getManySummaries(
    artifactIds: readonly string[],
    now = Date.now()
  ): PelagoVerifiedArtifactSummary[] {
    const unique = [...new Set(artifactIds.map((id) => id.trim()).filter(Boolean))].slice(0, 50)
    if (unique.length === 0) {
      return []
    }
    const placeholders = unique.map(() => '?').join(', ')
    return this.db
      .prepare(
        `SELECT artifact_id, schema_version, title, description, producer_kind,
                producer_bot_id, session_id, task_id, context_id, worktree_id,
                source_labels_json, span_count, verification_json, model_used_json,
                metadata_json, created_at, updated_at, expires_at
           FROM pelago_artifacts
          WHERE artifact_id IN (${placeholders})
            AND (expires_at IS NULL OR expires_at > ?)`
      )
      .all(...unique, now)
      .map(artifactRowToSummary)
  }

  list(filter: PelagoArtifactsListFilter = {}, now = Date.now()): PelagoVerifiedArtifactSummary[] {
    const clauses: string[] = ['(expires_at IS NULL OR expires_at > ?)']
    const params: (string | number)[] = [now]
    if (filter.botId) {
      clauses.push('producer_bot_id = ?')
      params.push(filter.botId)
    }
    if (filter.sessionId) {
      clauses.push('session_id = ?')
      params.push(filter.sessionId)
    }
    if (filter.taskId) {
      clauses.push('task_id = ?')
      params.push(filter.taskId)
    }
    if (filter.contextId) {
      clauses.push('context_id = ?')
      params.push(filter.contextId)
    }
    if (filter.worktreeId) {
      clauses.push('worktree_id = ?')
      params.push(filter.worktreeId)
    }
    if (filter.producerKind) {
      clauses.push('producer_kind = ?')
      params.push(filter.producerKind)
    }
    if (filter.verdict) {
      clauses.push('verdict = ?')
      params.push(filter.verdict)
    }
    const limit = Math.max(1, Math.min(200, Math.floor(filter.limit ?? 50)))
    params.push(limit)
    return this.db
      .prepare(
        `SELECT artifact_id, schema_version, title, description, producer_kind,
                producer_bot_id, session_id, task_id, context_id, worktree_id,
                source_labels_json, span_count, verification_json, model_used_json,
                metadata_json, created_at, updated_at, expires_at
           FROM pelago_artifacts
          WHERE ${clauses.join(' AND ')}
          ORDER BY updated_at DESC
          LIMIT ?`
      )
      .all(...params)
      .map(artifactRowToSummary)
  }

  remove(artifactId: string): boolean {
    return this.runInTransaction(() => {
      this.db.prepare('DELETE FROM pelago_memory_provenance WHERE artifact_id = ?').run(artifactId)
      const result = this.db
        .prepare('DELETE FROM pelago_artifacts WHERE artifact_id = ?')
        .run(artifactId)
      return Number(result.changes) > 0
    })
  }

  removeByBot(botId: string): number {
    return this.runInTransaction(() => {
      this.db
        .prepare(
          `DELETE FROM pelago_memory_provenance
            WHERE artifact_id IN (SELECT artifact_id FROM pelago_artifacts WHERE producer_bot_id = ?)`
        )
        .run(botId)
      return Number(
        this.db.prepare('DELETE FROM pelago_artifacts WHERE producer_bot_id = ?').run(botId).changes
      )
    })
  }

  pruneRetention(now = Date.now()): number {
    return this.runInTransaction(() => {
      let removed = Number(
        this.db
          .prepare(
            `DELETE FROM pelago_artifacts
              WHERE (expires_at IS NOT NULL AND expires_at <= ?)
                 OR (updated_at < ? AND artifact_id NOT IN (SELECT artifact_id FROM pelago_memory_provenance))`
          )
          .run(now, now - RETENTION_WINDOW_MS).changes
      )
      const countRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM pelago_artifacts').get()
      const total = Number(countRow?.cnt ?? 0)
      if (total > MAX_RETAINED_ARTIFACTS) {
        const excess = total - MAX_RETAINED_ARTIFACTS
        removed += Number(
          this.db
            .prepare(
              `DELETE FROM pelago_artifacts
                WHERE artifact_id IN (
                  SELECT artifact_id FROM pelago_artifacts
                   WHERE artifact_id NOT IN (SELECT artifact_id FROM pelago_memory_provenance)
                   ORDER BY updated_at ASC
                   LIMIT ?
                )`
            )
            .run(excess).changes
        )
      }
      // Clean up provenance rows whose referenced artifact expired and was pruned.
      this.db
        .prepare(
          'DELETE FROM pelago_memory_provenance WHERE artifact_id NOT IN (SELECT artifact_id FROM pelago_artifacts)'
        )
        .run()
      return removed
    })
  }

  linkMemoryProvenance(
    input: PelagoMemoryProvenanceLinkInput,
    now = Date.now()
  ): PelagoMemoryProvenanceRecord | null {
    const exists = this.db
      .prepare(
        `SELECT verification_json, source_labels_json FROM pelago_artifacts
          WHERE artifact_id = ? AND (expires_at IS NULL OR expires_at > ?)`
      )
      .get(input.artifactId, now)
    if (!exists) {
      return null
    }
    const factHash = hashMemoryFactText(input.factText)
    const spanIds = [
      ...new Set((input.spanIds ?? []).map((id) => id.trim()).filter(Boolean))
    ].slice(0, 50)
    this.db
      .prepare(
        `INSERT INTO pelago_memory_provenance (scope_key, fact_hash, artifact_id, span_ids_json, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(scope_key, fact_hash) DO UPDATE SET
           artifact_id = excluded.artifact_id,
           span_ids_json = excluded.span_ids_json,
           created_at = excluded.created_at`
      )
      .run(input.scopeKey, factHash, input.artifactId, JSON.stringify(spanIds), now)
    return memoryProvenanceRowToRecord({
      scope_key: input.scopeKey,
      fact_hash: factHash,
      artifact_id: input.artifactId,
      span_ids_json: JSON.stringify(spanIds),
      verification_json: exists.verification_json,
      source_labels_json: exists.source_labels_json,
      created_at: now
    })
  }

  listMemoryProvenance(scopeKey: string, now = Date.now()): PelagoMemoryProvenanceRecord[] {
    return this.db
      .prepare(
        `SELECT p.scope_key, p.fact_hash, p.artifact_id, p.span_ids_json, p.created_at,
                a.verification_json, a.source_labels_json
           FROM pelago_memory_provenance p
           JOIN pelago_artifacts a ON a.artifact_id = p.artifact_id
          WHERE p.scope_key = ?
            AND (a.expires_at IS NULL OR a.expires_at > ?)
          ORDER BY p.created_at DESC`
      )
      .all(scopeKey, now)
      .map(memoryProvenanceRowToRecord)
  }

  unlinkMemoryProvenance(scopeKey: string, factText: string): boolean {
    const factHash = hashMemoryFactText(factText)
    return (
      Number(
        this.db
          .prepare('DELETE FROM pelago_memory_provenance WHERE scope_key = ? AND fact_hash = ?')
          .run(scopeKey, factHash).changes
      ) > 0
    )
  }
}
