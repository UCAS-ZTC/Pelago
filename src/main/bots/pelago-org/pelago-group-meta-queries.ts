// SQLite query helpers for pelago_group_meta (channel type, custom badge, leader triage).
import { getDiskBaselineSignature } from '../../../shared/file-write/disk-baseline-signature'
import {
  PELAGO_GROUP_KINDS,
  type PelagoGroupKind,
  type PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import type SyncDatabase from '../../sqlite/sync-database'

export type PelagoGroupMetaUpsertRowInput = {
  groupId: string
  kind?: PelagoGroupKind
  customKindLabel?: string | null
  leaderBotId?: string | null
  purpose?: string | null
  syncedDeptBotIds?: readonly string[] | null
}

function optStr(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function normalizeSyncedDeptBotIds(ids: readonly string[] | null): string[] | null {
  if (ids === null) {
    return null
  }
  const unique: string[] = []
  const seen = new Set<string>()
  for (const raw of ids) {
    const trimmed = typeof raw === 'string' ? raw.trim() : ''
    if (!trimmed || seen.has(trimmed)) {
      continue
    }
    seen.add(trimmed)
    unique.push(trimmed)
  }
  return unique
}

function parseSyncedDeptBotIds(raw: unknown): string[] | null {
  if (typeof raw !== 'string' || !raw.trim()) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return null
    }
    return normalizeSyncedDeptBotIds(
      parsed.filter((entry): entry is string => typeof entry === 'string')
    )
  } catch {
    return null
  }
}

/** Idempotent column migrations for pelago_departments and pelago_group_meta on existing SQLite DBs. */
export function ensureDepartmentAndGroupMetaMigrations(db: SyncDatabase): void {
  const deptCols = db.prepare('PRAGMA table_info(pelago_departments)').all() as {
    name?: string
  }[]
  if (!deptCols.some((col) => col.name === 'model_policy_json')) {
    db.exec('ALTER TABLE pelago_departments ADD COLUMN model_policy_json TEXT')
  }
  const groupMetaCols = db.prepare('PRAGMA table_info(pelago_group_meta)').all() as {
    name?: string
  }[]
  if (!groupMetaCols.some((col) => col.name === 'synced_dept_bot_ids_json')) {
    db.exec('ALTER TABLE pelago_group_meta ADD COLUMN synced_dept_bot_ids_json TEXT')
  }
}

function groupMetaRowToRecord(row: unknown): PelagoGroupMetaRecord {
  const r = row as Record<string, unknown>
  return {
    groupId: String(r.group_id),
    kind: PELAGO_GROUP_KINDS.includes(r.kind as PelagoGroupKind)
      ? (r.kind as PelagoGroupKind)
      : 'squad',
    customKindLabel: optStr(r.custom_kind_label),
    leaderBotId: optStr(r.leader_bot_id),
    purpose: optStr(r.purpose),
    syncedDeptBotIds: parseSyncedDeptBotIds(r.synced_dept_bot_ids_json),
    updatedAt: Number(r.updated_at ?? 0)
  }
}

export function listGroupMetaRows(db: SyncDatabase): PelagoGroupMetaRecord[] {
  return db
    .prepare('SELECT * FROM pelago_group_meta ORDER BY updated_at DESC')
    .all()
    .map(groupMetaRowToRecord)
}

export function getGroupMetaRow(db: SyncDatabase, groupId: string): PelagoGroupMetaRecord | null {
  const row = db.prepare('SELECT * FROM pelago_group_meta WHERE group_id = ?').get(groupId)
  return row ? groupMetaRowToRecord(row) : null
}

export function upsertGroupMetaRow(
  db: SyncDatabase,
  input: PelagoGroupMetaUpsertRowInput,
  now = Date.now()
): PelagoGroupMetaRecord {
  const existing = getGroupMetaRow(db, input.groupId)
  const syncedDeptBotIds =
    input.syncedDeptBotIds !== undefined
      ? normalizeSyncedDeptBotIds(input.syncedDeptBotIds)
      : (existing?.syncedDeptBotIds ?? null)
  const syncedDeptBotIdsJson =
    syncedDeptBotIds !== null ? JSON.stringify(syncedDeptBotIds) : null
  db.prepare(
    `INSERT INTO pelago_group_meta (
       group_id, kind, custom_kind_label, leader_bot_id, purpose, synced_dept_bot_ids_json, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(group_id) DO UPDATE SET
       kind = excluded.kind,
       custom_kind_label = excluded.custom_kind_label,
       leader_bot_id = excluded.leader_bot_id,
       purpose = excluded.purpose,
       synced_dept_bot_ids_json = excluded.synced_dept_bot_ids_json,
       updated_at = excluded.updated_at`
  ).run(
    input.groupId,
    input.kind ?? existing?.kind ?? 'squad',
    input.customKindLabel !== undefined
      ? input.customKindLabel?.trim() || null
      : (existing?.customKindLabel ?? null),
    input.leaderBotId !== undefined
      ? input.leaderBotId?.trim() || null
      : (existing?.leaderBotId ?? null),
    input.purpose !== undefined ? input.purpose?.trim() || null : (existing?.purpose ?? null),
    syncedDeptBotIdsJson,
    now
  )
  return getGroupMetaRow(db, input.groupId)!
}

export type GroupMetaPurposeCasResult =
  | { ok: true; groupMeta: PelagoGroupMetaRecord; purposeSignature: string }
  | { ok: false; conflict: true; groupMeta: PelagoGroupMetaRecord | null; purposeSignature: string }

export function upsertGroupMetaWithPurposePreconditionRow(
  db: SyncDatabase,
  input: PelagoGroupMetaUpsertRowInput,
  expectedPurposeSignature: string,
  now = Date.now()
): GroupMetaPurposeCasResult {
  const run = (): GroupMetaPurposeCasResult => {
    const existing = getGroupMetaRow(db, input.groupId)
    const currentSignature = getDiskBaselineSignature(existing?.purpose ?? '')
    if (currentSignature !== expectedPurposeSignature) {
      return { ok: false, conflict: true, groupMeta: existing, purposeSignature: currentSignature }
    }
    const saved = upsertGroupMetaRow(db, input, now)
    return {
      ok: true,
      groupMeta: saved,
      purposeSignature: getDiskBaselineSignature(saved.purpose ?? '')
    }
  }
  if (db.isTransaction) {
    return run()
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = run()
    db.exec('COMMIT')
    return result
  } catch (err) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // Ignore rollback failure when transaction is already closed.
    }
    throw err
  }
}

export function deleteGroupMetaRow(db: SyncDatabase, groupId: string): boolean {
  return db.prepare('DELETE FROM pelago_group_meta WHERE group_id = ?').run(groupId).changes > 0
}
