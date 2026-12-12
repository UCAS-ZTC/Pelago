// SQLite retention pruning and memory provenance queries extracted from PelagoArtifactsStore.
import type { PelagoMemoryProvenanceRecord } from '../../../shared/ztc-bots/pelago-verified-artifact-contract'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  hashMemoryFactText,
  memoryProvenanceRowToRecord,
  type PelagoMemoryProvenanceLinkInput
} from './pelago-artifacts-rows'

const MAX_RETAINED_ARTIFACTS = 2_000
const RETENTION_WINDOW_MS = 90 * 24 * 60 * 60 * 1_000

export function pruneArtifactRetentionRows(db: SyncDatabase, now = Date.now()): number {
  let removed = Number(
    db
      .prepare(
        `DELETE FROM pelago_artifacts
          WHERE (expires_at IS NOT NULL AND expires_at <= ?)
             OR (updated_at < ? AND artifact_id NOT IN (SELECT artifact_id FROM pelago_memory_provenance))`
      )
      .run(now, now - RETENTION_WINDOW_MS).changes
  )
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM pelago_artifacts').get()
  const total = Number(countRow?.cnt ?? 0)
  if (total > MAX_RETAINED_ARTIFACTS) {
    const excess = total - MAX_RETAINED_ARTIFACTS
    removed += Number(
      db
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
  db.prepare(
    'DELETE FROM pelago_memory_provenance WHERE artifact_id NOT IN (SELECT artifact_id FROM pelago_artifacts)'
  ).run()
  return removed
}

export function linkArtifactMemoryProvenance(
  db: SyncDatabase,
  input: PelagoMemoryProvenanceLinkInput,
  now = Date.now()
): PelagoMemoryProvenanceRecord | null {
  const exists = db
    .prepare(
      `SELECT verification_json, source_labels_json FROM pelago_artifacts
        WHERE artifact_id = ? AND (expires_at IS NULL OR expires_at > ?)`
    )
    .get(input.artifactId, now)
  if (!exists) {
    return null
  }
  const factHash = hashMemoryFactText(input.factText)
  const spanIds = [...new Set((input.spanIds ?? []).map((id) => id.trim()).filter(Boolean))].slice(
    0,
    50
  )
  db.prepare(
    `INSERT INTO pelago_memory_provenance (scope_key, fact_hash, artifact_id, span_ids_json, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(scope_key, fact_hash) DO UPDATE SET
       artifact_id = excluded.artifact_id,
       span_ids_json = excluded.span_ids_json,
       created_at = excluded.created_at`
  ).run(input.scopeKey, factHash, input.artifactId, JSON.stringify(spanIds), now)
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

export function listArtifactMemoryProvenance(
  db: SyncDatabase,
  scopeKey: string,
  now = Date.now()
): PelagoMemoryProvenanceRecord[] {
  return db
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

export function unlinkArtifactMemoryProvenance(
  db: SyncDatabase,
  scopeKey: string,
  factText: string
): boolean {
  const factHash = hashMemoryFactText(factText)
  return (
    Number(
      db
        .prepare('DELETE FROM pelago_memory_provenance WHERE scope_key = ? AND fact_hash = ?')
        .run(scopeKey, factHash).changes
    ) > 0
  )
}
