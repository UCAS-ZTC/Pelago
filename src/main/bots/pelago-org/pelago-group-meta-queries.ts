// SQLite query helpers for pelago_group_meta (channel type, custom badge, leader triage).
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
}

function optStr(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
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
  db.prepare(
    `INSERT INTO pelago_group_meta (group_id, kind, custom_kind_label, leader_bot_id, purpose, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(group_id) DO UPDATE SET
       kind = excluded.kind,
       custom_kind_label = excluded.custom_kind_label,
       leader_bot_id = excluded.leader_bot_id,
       purpose = excluded.purpose,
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
    now
  )
  return getGroupMetaRow(db, input.groupId)!
}

export function deleteGroupMetaRow(db: SyncDatabase, groupId: string): boolean {
  return db.prepare('DELETE FROM pelago_group_meta WHERE group_id = ?').run(groupId).changes > 0
}
