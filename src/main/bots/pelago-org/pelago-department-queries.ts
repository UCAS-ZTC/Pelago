// SQLite DDL and query helpers for pelago_departments and pelago_group_meta inside pelago-org.sqlite.
import { randomUUID } from 'node:crypto'
import {
  isValidPelagoDepartmentId,
  PELAGO_DEPARTMENT_ACCENTS,
  PELAGO_DEPARTMENT_KINDS,
  type PelagoDepartmentAccent,
  type PelagoDepartmentKind,
  type PelagoDepartmentRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import { CORRUPT_MODEL_POLICY_FAIL_CLOSED } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import {
  PelagoModelPolicySchema,
  type PelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { planDepartmentDeletePromotions } from '../../../shared/ztc-bots/pelago-department-tree'
import type SyncDatabase from '../../sqlite/sync-database'
export { deleteGroupMetaRow, getGroupMetaRow, listGroupMetaRows, upsertGroupMetaRow, upsertGroupMetaWithPurposePreconditionRow, type GroupMetaPurposeCasResult, type PelagoGroupMetaUpsertRowInput } from './pelago-group-meta-queries'

export const PELAGO_DEPARTMENTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS pelago_departments (
  dept_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'department',
  kind_label TEXT,
  parent_dept_id TEXT,
  head_bot_id TEXT,
  linked_group_id TEXT,
  auto_sync_channel INTEGER NOT NULL DEFAULT 1,
  charter TEXT,
  accent_token TEXT NOT NULL DEFAULT 'primary',
  sort_order INTEGER NOT NULL DEFAULT 0,
  model_policy_json TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pelago_dept_parent ON pelago_departments (parent_dept_id, sort_order);
CREATE UNIQUE INDEX IF NOT EXISTS idx_pelago_dept_group_unique ON pelago_departments (linked_group_id) WHERE linked_group_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS pelago_group_meta (
  group_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL DEFAULT 'squad',
  custom_kind_label TEXT,
  leader_bot_id TEXT,
  purpose TEXT,
  synced_dept_bot_ids_json TEXT,
  updated_at INTEGER NOT NULL
);
`

export type PelagoDepartmentUpsertRowInput = {
  deptId?: string
  name: string
  kind?: PelagoDepartmentKind
  kindLabel?: string | null
  parentDeptId?: string | null
  headBotId?: string | null
  linkedGroupId?: string | null
  autoSyncChannel?: boolean
  charter?: string | null
  accentToken?: PelagoDepartmentAccent
  sortOrder?: number
  modelPolicy?: PelagoModelPolicy | null
}

function optStr(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function asDeptKind(value: unknown): PelagoDepartmentKind {
  return PELAGO_DEPARTMENT_KINDS.includes(value as PelagoDepartmentKind)
    ? (value as PelagoDepartmentKind)
    : 'department'
}

function asAccent(value: unknown): PelagoDepartmentAccent {
  return PELAGO_DEPARTMENT_ACCENTS.includes(value as PelagoDepartmentAccent)
    ? (value as PelagoDepartmentAccent)
    : 'primary'
}

function parseModelPolicy(raw: unknown): PelagoModelPolicy | null {
  if (typeof raw !== 'string' || !raw.trim()) {
    return null
  }
  try {
    const parsed = PelagoModelPolicySchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : CORRUPT_MODEL_POLICY_FAIL_CLOSED
  } catch {
    return CORRUPT_MODEL_POLICY_FAIL_CLOSED
  }
}

function deptRowToRecord(row: unknown): PelagoDepartmentRecord {
  const r = row as Record<string, unknown>
  const modelPolicy = parseModelPolicy(r.model_policy_json)
  return {
    deptId: String(r.dept_id),
    name: String(r.name),
    kind: asDeptKind(r.kind),
    kindLabel: optStr(r.kind_label),
    parentDeptId: optStr(r.parent_dept_id),
    headBotId: optStr(r.head_bot_id),
    linkedGroupId: optStr(r.linked_group_id),
    autoSyncChannel: Number(r.auto_sync_channel ?? 1) !== 0,
    charter: optStr(r.charter),
    accentToken: asAccent(r.accent_token),
    sortOrder: typeof r.sort_order === 'number' && Number.isFinite(r.sort_order) ? r.sort_order : 0,
    ...(modelPolicy ? { modelPolicy } : { modelPolicy: null }),
    createdAt: Number(r.created_at ?? 0),
    updatedAt: Number(r.updated_at ?? 0)
  }
}

function generateDepartmentId(db: SyncDatabase, name: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
  const base = ascii && isValidPelagoDepartmentId(`dept-${ascii}`) ? `dept-${ascii}` : null
  if (base && !getDepartmentRow(db, base)) {
    return base
  }
  for (let attempt = 0; attempt < 16; attempt++) {
    const candidate = `dept-${randomUUID().slice(0, 8)}`
    if (!getDepartmentRow(db, candidate)) {
      return candidate
    }
  }
  return `dept-${randomUUID().replace(/-/g, '').slice(0, 16)}`
}

export function listDepartmentRows(db: SyncDatabase): PelagoDepartmentRecord[] {
  return db
    .prepare('SELECT * FROM pelago_departments ORDER BY sort_order ASC, name ASC, created_at ASC')
    .all()
    .map(deptRowToRecord)
}

export function getDepartmentRow(db: SyncDatabase, deptId: string): PelagoDepartmentRecord | null {
  const row = db.prepare('SELECT * FROM pelago_departments WHERE dept_id = ?').get(deptId)
  return row ? deptRowToRecord(row) : null
}

function withImmediateTransaction<T>(db: SyncDatabase, fn: () => T): T {
  if (db.isTransaction) {
    return fn()
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // Ignore rollback failure when transaction is already closed.
    }
    throw error
  }
}

export function upsertDepartmentRow(
  db: SyncDatabase,
  input: PelagoDepartmentUpsertRowInput,
  now = Date.now()
): PelagoDepartmentRecord {
  const requestedId = input.deptId?.trim()
  if (requestedId && !isValidPelagoDepartmentId(requestedId)) {
    throw new Error(`Invalid department id: ${requestedId}`)
  }
  const existing = requestedId ? getDepartmentRow(db, requestedId) : null
  const deptId = existing ? existing.deptId : requestedId || generateDepartmentId(db, input.name)
  const name = input.name.trim()
  const kind = input.kind ?? existing?.kind ?? 'department'
  const kindLabel =
    input.kindLabel !== undefined ? input.kindLabel?.trim() || null : (existing?.kindLabel ?? null)
  const parentDeptId =
    input.parentDeptId !== undefined
      ? input.parentDeptId?.trim() || null
      : (existing?.parentDeptId ?? null)
  const headBotId =
    input.headBotId !== undefined ? input.headBotId?.trim() || null : (existing?.headBotId ?? null)
  const linkedGroupId =
    input.linkedGroupId !== undefined
      ? input.linkedGroupId?.trim() || null
      : (existing?.linkedGroupId ?? null)
  const autoSyncChannel = input.autoSyncChannel ?? existing?.autoSyncChannel ?? true
  const charter =
    input.charter !== undefined ? input.charter?.trim() || null : (existing?.charter ?? null)
  const accentToken = input.accentToken ?? existing?.accentToken ?? 'primary'
  const sortOrder = input.sortOrder ?? existing?.sortOrder ?? listDepartmentRows(db).length
  const nextPolicy =
    input.modelPolicy !== undefined ? input.modelPolicy : (existing?.modelPolicy ?? null)
  const modelPolicyJson = nextPolicy ? JSON.stringify(nextPolicy) : null

  if (existing) {
    db.prepare(
      `UPDATE pelago_departments
       SET name = ?, kind = ?, kind_label = ?, parent_dept_id = ?, head_bot_id = ?,
           linked_group_id = ?, auto_sync_channel = ?, charter = ?, accent_token = ?,
           sort_order = ?, model_policy_json = ?, updated_at = ?
       WHERE dept_id = ?`
    ).run(
      name,
      kind,
      kindLabel,
      parentDeptId,
      headBotId,
      linkedGroupId,
      autoSyncChannel ? 1 : 0,
      charter,
      accentToken,
      sortOrder,
      modelPolicyJson,
      now,
      deptId
    )
  } else {
    db.prepare(
      `INSERT INTO pelago_departments (
         dept_id, name, kind, kind_label, parent_dept_id, head_bot_id,
         linked_group_id, auto_sync_channel, charter, accent_token, sort_order, model_policy_json, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      deptId,
      name,
      kind,
      kindLabel,
      parentDeptId,
      headBotId,
      linkedGroupId,
      autoSyncChannel ? 1 : 0,
      charter,
      accentToken,
      sortOrder,
      modelPolicyJson,
      now,
      now
    )
  }
  return getDepartmentRow(db, deptId)!
}

export function deleteDepartmentRow(
  db: SyncDatabase,
  deptId: string,
  now = Date.now()
): { deleted: PelagoDepartmentRecord | null; promotedChildIds: string[] } {
  return withImmediateTransaction(db, () => {
    const existing = getDepartmentRow(db, deptId)
    if (!existing) {
      return { deleted: null, promotedChildIds: [] }
    }
    const promotions = planDepartmentDeletePromotions(listDepartmentRows(db), deptId)
    const updateChild = db.prepare(
      'UPDATE pelago_departments SET parent_dept_id = ?, updated_at = ? WHERE dept_id = ?'
    )
    for (const promo of promotions) {
      updateChild.run(promo.nextParentDeptId, now, promo.deptId)
    }
    db.prepare('DELETE FROM pelago_departments WHERE dept_id = ?').run(deptId)
    return { deleted: existing, promotedChildIds: promotions.map((promo) => promo.deptId) }
  })
}

export function clearDepartmentHeadBotRows(
  db: SyncDatabase,
  botId: string,
  now = Date.now()
): void {
  withImmediateTransaction(db, () => {
    db.prepare(
      'UPDATE pelago_departments SET head_bot_id = NULL, updated_at = ? WHERE head_bot_id = ?'
    ).run(now, botId)
    db.prepare(
      'UPDATE pelago_group_meta SET leader_bot_id = NULL, updated_at = ? WHERE leader_bot_id = ?'
    ).run(now, botId)
  })
}

export function unlinkDepartmentGroupRows(
  db: SyncDatabase,
  groupId: string,
  now = Date.now()
): void {
  withImmediateTransaction(db, () => {
    db.prepare(
      'UPDATE pelago_departments SET linked_group_id = NULL, updated_at = ? WHERE linked_group_id = ?'
    ).run(now, groupId)
    db.prepare('DELETE FROM pelago_group_meta WHERE group_id = ?').run(groupId)
  })
}
