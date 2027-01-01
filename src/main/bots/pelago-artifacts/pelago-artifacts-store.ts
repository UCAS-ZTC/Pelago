// SQLite store for Pelago Verified Artifacts and Shared Brain provenance sidecar. Runs inside bots DB worker only.
import { clampUtf8TextPrefix } from '../../../shared/text/utf8-byte-limits'
import {
  PELAGO_ARTIFACT_MAX_SNAPSHOT_BYTES,
  type PelagoMemoryProvenanceRecord,
  type PelagoVerifiedArtifact,
  type PelagoVerifiedArtifactSummary
} from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  hasTableColumn,
  openWalDatabase,
  runInWalTransaction,
  shrinkAndReclaimIdleWalDatabase
} from '../../sqlite/open-wal-database'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  linkArtifactMemoryProvenance,
  listArtifactMemoryProvenance,
  pruneArtifactRetentionRows,
  unlinkArtifactMemoryProvenance
} from './pelago-artifacts-provenance-queries'
import {
  PELAGO_ARTIFACTS_SCHEMA,
  artifactRowToRecord,
  artifactRowToSummary,
  type PelagoArtifactsListFilter,
  type PelagoMemoryProvenanceLinkInput
} from './pelago-artifacts-rows'

export type {
  PelagoArtifactsListFilter,
  PelagoMemoryProvenanceLinkInput
} from './pelago-artifacts-rows'

const ARTIFACT_PRUNE_EVERY_WRITES = 50
const ARTIFACT_PRUNE_INTERVAL_MS = 60 * 60 * 1_000

export class PelagoArtifactsStore {
  private closed = false
  private writesSincePrune = 0
  private lastPrunedAt = 0

  private constructor(private readonly db: SyncDatabase) {}

  static open(path: string): PelagoArtifactsStore {
    const db = openWalDatabase({
      path,
      schemaVersion: 1,
      migrate: (conn) => {
        conn.exec(PELAGO_ARTIFACTS_SCHEMA)
        if (!hasTableColumn(conn, 'pelago_artifacts', 'metadata_json')) {
          conn.exec('ALTER TABLE pelago_artifacts ADD COLUMN metadata_json TEXT')
        }
      }
    })
    return new PelagoArtifactsStore(db)
  }

  private runInTransaction<T>(fn: () => T): T {
    return runInWalTransaction(this.db, fn)
  }

  private maybePruneRetention(now: number): void {
    this.writesSincePrune += 1
    const intervalElapsed = this.lastPrunedAt > 0 && now - this.lastPrunedAt >= ARTIFACT_PRUNE_INTERVAL_MS
    if (this.writesSincePrune < ARTIFACT_PRUNE_EVERY_WRITES && !intervalElapsed) {
      return
    }
    this.writesSincePrune = 0
    this.lastPrunedAt = now
    pruneArtifactRetentionRows(this.db, now)
  }

  dispose(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    this.db.close()
  }

  shrinkMemory(): void {
    shrinkAndReclaimIdleWalDatabase(this.db)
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
      this.maybePruneRetention(Date.now())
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
    const filters: [string | undefined, string][] = [
      [filter.botId, 'producer_bot_id = ?'],
      [filter.sessionId, 'session_id = ?'],
      [filter.taskId, 'task_id = ?'],
      [filter.contextId, 'context_id = ?'],
      [filter.worktreeId, 'worktree_id = ?'],
      [filter.producerKind, 'producer_kind = ?'],
      [filter.verdict, 'verdict = ?']
    ]
    for (const [val, sql] of filters) {
      if (val) {
        clauses.push(sql)
        params.push(val)
      }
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

  listInWindow(
    filter: { sinceMs: number; untilMs: number; limit?: number },
    now = Date.now()
  ): PelagoVerifiedArtifactSummary[] {
    const limit = Math.max(1, Math.min(250, Math.floor(filter.limit ?? 201)))
    return this.db
      .prepare(
        `SELECT artifact_id, schema_version, title, description, producer_kind,
                producer_bot_id, session_id, task_id, context_id, worktree_id,
                source_labels_json, span_count, verification_json, model_used_json,
                metadata_json, created_at, updated_at, expires_at
           FROM pelago_artifacts
          WHERE (expires_at IS NULL OR expires_at > ?)
            AND updated_at >= ?
            AND updated_at <= ?
          ORDER BY updated_at DESC, artifact_id DESC
          LIMIT ?`
      )
      .all(now, filter.sinceMs, filter.untilMs, limit)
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
    this.writesSincePrune = 0
    this.lastPrunedAt = now
    return this.runInTransaction(() => pruneArtifactRetentionRows(this.db, now))
  }

  linkMemoryProvenance(
    input: PelagoMemoryProvenanceLinkInput,
    now = Date.now()
  ): PelagoMemoryProvenanceRecord | null {
    return linkArtifactMemoryProvenance(this.db, input, now)
  }

  listMemoryProvenance(scopeKey: string, now = Date.now()): PelagoMemoryProvenanceRecord[] {
    return listArtifactMemoryProvenance(this.db, scopeKey, now)
  }

  unlinkMemoryProvenance(scopeKey: string, factText: string): boolean {
    return unlinkArtifactMemoryProvenance(this.db, scopeKey, factText)
  }
}
