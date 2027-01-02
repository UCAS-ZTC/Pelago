// Turns the old folders into the new ones inside one copied database, by the table of places and in one
// transaction. Never opens a database of the old folders.
import type Database from '../sqlite/sync-database'
import { ensureProfileStateDocumentPartsTables } from '../persistence/profile-state/document-parts/profile-state-document-parts'
import {
  PROFILE_STATE_DATABASE_SCHEMA_VERSION,
  PROFILE_STATE_META_LEGACY_JSON_ACCEPTANCE
} from '../persistence/profile-state/database/profile-state-database-schema'
import { readProfileStateJsonAcceptance } from '../persistence/profile-state/legacy-json/profile-state-json-acceptance'
import { hashProfileStatePayload } from '../persistence/profile-state/documents/profile-state-document-validation'
import {
  readProfileStateSnapshot,
  validateProfileStateSnapshot
} from '../persistence/profile-state/documents/profile-state-documents'
import { writeProfileStateDomains } from '../persistence/profile-state/documents/profile-state-domain-writes'
import {
  isInternalTable,
  type CompanyDatabase,
  type DatabaseTableTreatment
} from './data-move-database-table'
import type { DataMovePathMap } from './data-move-path-map'

export type RewrittenDatabase = {
  changedRows: number
  /** Rows that kept the old path because the new one exists already. */
  keptRows: number
  /** Tables nobody named in the table of places. They travel as they are. */
  unknownTables: string[]
}

const quote = (name: string): string => `"${name.replaceAll('"', '""')}"`

export function ordinaryTables(db: Database.Database): string[] {
  return db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'"
    )
    .all()
    .flatMap((row) =>
      typeof row.name === 'string' && !isInternalTable(row.name) ? [row.name] : []
    )
    .sort()
}

export function rewriteDatabase(
  db: Database.Database,
  database: CompanyDatabase,
  paths: DataMovePathMap,
  options: {
    /** A converted chat database keeps its original as it was; only the new one is rewritten. */
    leaveAsHistory?: boolean
    /** Hash of `orca-data.json` and its exports before the move → after it. */
    acceptedJson?: ReadonlyMap<string, string>
  } = {}
): RewrittenDatabase {
  const tables = ordinaryTables(db)
  const result: RewrittenDatabase = {
    changedRows: 0,
    keptRows: 0,
    unknownTables: tables.filter((table) => !Object.hasOwn(database.tables, table))
  }
  if (options.leaveAsHistory) {
    return result
  }
  if (database.name === 'profile-state') {
    result.changedRows = rewriteProfileState(db, paths)
    acceptChangedJson(db, options.acceptedJson ?? new Map())
    return result
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const table of tables) {
      const treatment = Object.hasOwn(database.tables, table) ? database.tables[table] : null
      if (treatment?.way === 'must') {
        rewriteTable(db, table, treatment, paths, result)
      }
    }
    db.exec('COMMIT')
  } catch (error) {
    if (db.isTransaction) {
      db.exec('ROLLBACK')
    }
    throw error
  }
  return result
}

function rewriteTable(
  db: Database.Database,
  table: string,
  treatment: Extract<DatabaseTableTreatment, { way: 'must' }>,
  paths: DataMovePathMap,
  result: RewrittenDatabase
): void {
  const info = db.prepare(`PRAGMA table_xinfo(${quote(table)})`).all()
  const existing = new Set(info.map((row) => String(row.name)))
  const columns = treatment.columns.filter((column) => existing.has(column))
  if (columns.length === 0) {
    return
  }
  const keyColumns = info
    .filter((row) => Number(row.pk) > 0)
    .sort((left, right) => Number(left.pk) - Number(right.pk))
    .map((row) => String(row.name))
  const withoutRowid = db
    .prepare("SELECT 1 FROM pragma_table_list WHERE schema = 'main' AND name = ? AND wr = 1")
    .get(table)
  const key = withoutRowid ? keyColumns.map(quote) : ['rowid']
  const holdsName = columns
    .flatMap((column) => paths.needles.map(() => `instr(lower(${quote(column)}), ?) > 0`))
    .join(' OR ')
  // A database of an older version may not have the column that tells open from finished.
  const condition =
    treatment.where && existing.has(treatment.where.split(' ')[0])
      ? ` AND (${treatment.where})`
      : ''
  const found = db
    .prepare(
      `SELECT ${key.map((name, at) => `${name} AS key${at}`).join(', ')} FROM ${quote(table)}
       WHERE (${holdsName})${condition}`
    )
    .all(...columns.flatMap(() => [...paths.needles]))
  const same = key.map((name) => `${name} = ?`).join(' AND ')
  const read = db.prepare(
    `SELECT ${columns.map((column, at) => `${quote(column)} AS value${at}`).join(', ')}
     FROM ${quote(table)} WHERE ${same}`
  )
  const write = db.prepare(
    `UPDATE ${quote(table)} SET ${columns.map((column) => `${quote(column)} = ?`).join(', ')}
     WHERE ${same}`
  )
  for (const row of found) {
    const id = key.map((_name, at) => row[`key${at}`])
    const values = read.get(...id)
    if (!values) {
      continue
    }
    const before = columns.map((_column, at) => values[`value${at}`])
    const after = before.map((value) => (typeof value === 'string' ? paths.text(value) : value))
    if (after.every((value, at) => value === before[at])) {
      continue
    }
    try {
      result.changedRows += Number(write.run(...after, ...id).changes)
    } catch (error) {
      if (!/UNIQUE|PRIMARY KEY/.test(error instanceof Error ? error.message : '')) {
        throw error
      }
      result.keptRows += 1
    }
  }
}

/** Every document carries a hash, and large ones are kept in parts; the store's own writer knows both. */
function rewriteProfileState(db: Database.Database, paths: DataMovePathMap): number {
  const version = Number(db.pragma('user_version', { simple: true }) ?? 0)
  if (version < PROFILE_STATE_DATABASE_SCHEMA_VERSION) {
    return rewriteOlderProfileState(db, paths)
  }
  ensureProfileStateDocumentPartsTables(db)
  const snapshot = readProfileStateSnapshot(db)
  const replacements = snapshot.documents.flatMap(({ domain, payload }) => {
    // Finished runs are history, and they have a table of their own.
    const changed = domain === 'automationRuns' ? payload : paths.text(payload)
    return changed === payload ? [] : [{ domain, payload: changed }]
  })
  if (replacements.length > 0) {
    writeProfileStateDomains(db, { expectedRevision: snapshot.revision, replacements })
  }
  validateProfileStateSnapshot(db)
  return replacements.length
}

/**
 * The database knows the older `orca-data.json` beside it by its hash, and any other file there counts as
 * a second, different company. The move changes the paths in that file, so its new hash is noted.
 */
function acceptChangedJson(db: Database.Database, hashes: ReadonlyMap<string, string>): void {
  const marker = readProfileStateJsonAcceptance(db)
  if (!marker || hashes.size === 0) {
    return
  }
  const renewed = <T extends { jsonHash: string }>(version: T): T => ({
    ...version,
    jsonHash: hashes.get(version.jsonHash) ?? version.jsonHash
  })
  db.prepare('UPDATE profile_state_meta SET value = ? WHERE key = ?').run(
    JSON.stringify({
      ...renewed(marker),
      ...(marker.pending ? { pending: renewed(marker.pending) } : {})
    }),
    PROFILE_STATE_META_LEGACY_JSON_ACCEPTANCE
  )
}

function rewriteOlderProfileState(db: Database.Database, paths: DataMovePathMap): number {
  const write = db.prepare(
    'UPDATE profile_state_documents SET payload = ?, content_hash = ? WHERE domain = ?'
  )
  let changedRows = 0
  db.exec('BEGIN IMMEDIATE')
  try {
    for (const row of db.prepare('SELECT domain, payload FROM profile_state_documents').all()) {
      const payload = String(row.payload)
      const changed = paths.text(payload)
      if (changed !== payload && row.domain !== 'automationRuns') {
        write.run(changed, hashProfileStatePayload(changed), row.domain)
        changedRows += 1
      }
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  return changedRows
}
