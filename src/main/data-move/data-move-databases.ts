// The databases of the company: copied together with their unsaved pages, and only the copy is opened.
// It must be sound, and after the paths are rewritten it must hold as many rows as before.
import { lstat, readFile, rm } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import Database from '../sqlite/sync-database'
import { captureJournalLegacySourceReceipt } from '../native-chat/agent-session-journal/database/journal-legacy-source-capture'
import {
  JOURNAL_LEGACY_SOURCE_RECEIPT,
  sameJournalLegacySource
} from '../native-chat/agent-session-journal/database/journal-legacy-source-receipt'
import { hashProfileStatePayload } from '../persistence/profile-state/documents/profile-state-document-validation'
import { copyContentChecked, type DataMoveCopyDeps } from './data-move-copy'
import { companyDatabaseFor, databasePartOf } from './data-move-database-table'
import { entryKey, sourceOf, stagedPathOf, type DataMoveEntry } from './data-move-list'
import { DataMovePutOff, putOffForFile } from './data-move-put-off'
import { ordinaryTables, rewriteDatabase } from './data-move-rewrite-database'

export type MovedDatabase = {
  root: number
  path: string
  /** Rows per table; empty for a damaged one. */
  rows: Record<string, number>
  changedRows: number
  keptRows: number
  /** Was damaged before the move: lies in the new folder exactly as in the old one. */
  damaged: boolean
  /** Time of the finished copy. Another one later means that Pelago has worked with it. */
  finishedMs: number
  unknownTables: string[]
}

const SQLITE_CORRUPT = 11
const SQLITE_NOTADB = 26

function isDamage(error: unknown): boolean {
  const code = typeof error === 'object' && error !== null && 'errcode' in error ? error.errcode : 0
  const primary = Number(code) & 0xff
  return (
    primary === SQLITE_CORRUPT ||
    primary === SQLITE_NOTADB ||
    (error instanceof Error && error.name === 'ProfileStateDocumentCorruptionError') ||
    error instanceof DamagedDatabase
  )
}

class DamagedDatabase extends Error {}

/** Copies, checks and rewrites every database anew: a rewriting that was cut off is never continued. */
export async function moveDatabases(deps: DataMoveCopyDeps): Promise<MovedDatabase[]> {
  const files = deps.list.entries.filter((entry) => entry.way === 'database')
  const mains = files.filter((entry) => !databasePartOf(basename(entry.path)))
  const moved: MovedDatabase[] = []
  for (const [index, main] of mains.entries()) {
    await deps.control.check()
    deps.control.progress({
      step: 'databases',
      files: index,
      totalFiles: mains.length,
      bytes: 0,
      totalBytes: 0
    })
    const parts = files.filter(
      (entry) =>
        entry.root === main.root &&
        /^-(?:wal|journal)$/.test(entry.path.slice(main.path.length)) &&
        entry.path.startsWith(main.path)
    )
    moved.push(await moveDatabase(deps, main, parts))
  }
  for (const [index, main] of mains.entries()) {
    if (basename(main.path) === 'agent-session-domain.db' && !moved[index].damaged) {
      keepConvertedMark(deps, main)
    }
  }
  for (const [index, main] of mains.entries()) {
    moved[index].finishedMs = Math.floor((await lstat(stagedPathOf(deps.plan, main))).mtimeMs)
  }
  await deps.journal.flush()
  return moved
}

async function copyRaw(
  deps: DataMoveCopyDeps,
  main: DataMoveEntry,
  parts: readonly DataMoveEntry[]
): Promise<void> {
  const target = stagedPathOf(deps.plan, main)
  for (const suffix of ['-wal', '-journal', '-shm']) {
    await rm(target + suffix, { force: true })
  }
  for (const entry of [main, ...parts]) {
    const source = sourceOf(deps.plan, entry)
    const { hash, bytes } = await copyContentChecked(
      deps.disk,
      source,
      stagedPathOf(deps.plan, entry)
    )
    const after = await lstat(source, { bigint: true }).catch((error: unknown) => {
      throw putOffForFile(error, source)
    })
    if (bytes === entry.size && String(after.mtimeNs) === entry.mtimeNs) {
      deps.journal.copied({
        key: entryKey(entry),
        to: entry.to,
        size: entry.size,
        mtimeNs: entry.mtimeNs,
        hash,
        copySize: -1,
        copyMtimeNs: ''
      })
    } else {
      deps.journal.forget(entryKey(entry))
    }
  }
}

async function moveDatabase(
  deps: DataMoveCopyDeps,
  main: DataMoveEntry,
  parts: readonly DataMoveEntry[]
): Promise<MovedDatabase> {
  await copyRaw(deps, main, parts)
  const empty = {
    root: main.root,
    path: main.path,
    rows: {},
    changedRows: 0,
    keptRows: 0,
    unknownTables: [],
    finishedMs: 0
  }
  if (main.size === 0) {
    return { ...empty, damaged: false }
  }
  try {
    const acceptedJson = await hashesOfProfileFiles(deps, main)
    return { ...empty, ...checkAndRewrite(deps, main, acceptedJson), damaged: false }
  } catch (error) {
    if (!isDamage(error)) {
      throw new DataMovePutOff(
        'failed',
        `${main.path}: ${error instanceof Error ? error.message : String(error)}`,
        {
          cause: error
        }
      )
    }
    if (await isStateInUse(deps, main)) {
      // Pelago repairs it from its backups. Here the sound parts would keep the old places.
      throw new DataMovePutOff('state-damaged', main.path, { cause: error })
    }
    // It was like this before. Opening may have touched the copy, so it is brought again as it is.
    await copyRaw(deps, main, parts)
    return { ...empty, damaged: true }
  }
}

const verdictOf = (db: Database.Database): string =>
  String(db.pragma('integrity_check', { simple: true }))

export function rowsPerTable(db: Database.Database): Record<string, number> {
  return Object.fromEntries(
    ordinaryTables(db).map((table) => [
      table,
      Number(
        db.prepare(`SELECT count(*) AS rows FROM "${table.replaceAll('"', '""')}"`).get()?.rows
      )
    ])
  )
}

const brokenReferences = (db: Database.Database): number =>
  Number(db.prepare('SELECT count(*) AS rows FROM pragma_foreign_key_check').get()?.rows)

/** The store's own writer adds its tables for parts of a document and fills them. */
const isOwnParts = (table: string): boolean => table.startsWith('profile_state_document_parts')

function hasSameRows(before: Record<string, number>, after: Record<string, number>): boolean {
  const tables = new Set([...Object.keys(before), ...Object.keys(after)])
  return [...tables].every((table) => isOwnParts(table) || before[table] === after[table])
}

/** The profile Pelago opens with; those of other profiles are only kept. */
async function isStateInUse(deps: DataMoveCopyDeps, main: DataMoveEntry): Promise<boolean> {
  if (basename(main.path) !== 'profile-state.db') {
    return false
  }
  try {
    const index: unknown = JSON.parse(
      await readFile(join(deps.plan.roots[main.root].from, 'orca-profile-index.json'), 'utf8')
    )
    const active =
      typeof index === 'object' && index !== null && 'activeProfileId' in index
        ? index.activeProfileId
        : null
    return main.path === `profiles/${String(active)}/profile-state.db`
  } catch {
    return main.path === 'profile-state.db'
  }
}

/** `orca-data.json` and its exports beside a profile database: their hash now and after the move. */
async function hashesOfProfileFiles(
  deps: DataMoveCopyDeps,
  main: DataMoveEntry
): Promise<Map<string, string>> {
  const hashes = new Map<string, string>()
  if (!basename(main.path).startsWith('profile-state.db')) {
    return hashes
  }
  const folder = main.path.slice(0, -basename(main.path).length)
  for (const entry of deps.list.entries) {
    if (
      entry.root === main.root &&
      entry.way === 'text' &&
      entry.path.startsWith(`${folder}orca-data.json`)
    ) {
      const text = await readFile(sourceOf(deps.plan, entry), 'utf8')
      hashes.set(hashProfileStatePayload(text), hashProfileStatePayload(deps.paths.text(text)))
    }
  }
  return hashes
}

function checkAndRewrite(
  deps: DataMoveCopyDeps,
  main: DataMoveEntry,
  acceptedJson: ReadonlyMap<string, string>
): Pick<MovedDatabase, 'rows' | 'changedRows' | 'keptRows' | 'unknownTables'> {
  const database = companyDatabaseFor(basename(main.path))
  if (!database) {
    throw new Error('not in the table of databases')
  }
  const db = new Database(stagedPathOf(deps.plan, main), { fileMustExist: true, timeout: 10_000 })
  try {
    db.pragma('foreign_keys = OFF')
    db.pragma('wal_checkpoint(TRUNCATE)')
    const verdict = verdictOf(db)
    if (verdict !== 'ok') {
      throw new DamagedDatabase(verdict)
    }
    const rows = rowsPerTable(db)
    const broken = brokenReferences(db)
    const domain = `${dirname(main.path) === '.' ? '' : `${dirname(main.path)}/`}agent-session-domain.db`
    const rewritten = rewriteDatabase(db, database, deps.paths, {
      acceptedJson,
      leaveAsHistory:
        basename(main.path) === 'agent-session-journal.db' &&
        deps.list.entries.some((entry) => entry.root === main.root && entry.path === domain)
    })
    db.pragma('wal_checkpoint(TRUNCATE)')
    if (
      verdictOf(db) !== 'ok' ||
      !hasSameRows(rows, rowsPerTable(db)) ||
      brokenReferences(db) !== broken
    ) {
      throw new Error('the copy is not what the original was')
    }
    return { rows, ...rewritten }
  } finally {
    db.close()
  }
}

/**
 * The chat database remembers from which file it was converted, by the file's identity. The copied
 * original is another file, so the mark is written for it; otherwise every chat is compared again.
 */
function keepConvertedMark(deps: DataMoveCopyDeps, domain: DataMoveEntry): void {
  const name = 'agent-session-journal.db'
  const source = captureJournalLegacySourceReceipt(join(dirname(sourceOf(deps.plan, domain)), name))
  const staged = stagedPathOf(deps.plan, domain)
  const db = new Database(staged, { fileMustExist: true })
  try {
    if (!ordinaryTables(db).includes('agent_session_store_meta')) {
      return
    }
    const saved = db
      .prepare('SELECT value FROM agent_session_store_meta WHERE key = ?')
      .get(JOURNAL_LEGACY_SOURCE_RECEIPT)?.value
    if (typeof saved !== 'string' || !sameJournalLegacySource(saved, source)) {
      return
    }
    const copy = captureJournalLegacySourceReceipt(join(dirname(staged), name))
    db.prepare('UPDATE agent_session_store_meta SET value = ? WHERE key = ?').run(
      JSON.stringify(copy),
      JOURNAL_LEGACY_SOURCE_RECEIPT
    )
    db.pragma('wal_checkpoint(TRUNCATE)')
  } finally {
    db.close()
  }
}
