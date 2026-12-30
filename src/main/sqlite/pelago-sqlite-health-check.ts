// Read-only, time-bounded SQLite health probe (PRAGMA user_version, quick_check, foreign_key_check).
// Runs inside bots-db-worker (off main thread); never writes to any database file.
import { statSync } from 'node:fs'
import { BOT_ITEMS_MIGRATIONS } from '../bots/bot-items-schema'
import { PELAGO_MODEL_LEDGER_SCHEMA_VERSION } from '../bots/pelago-model-routing/pelago-model-ledger-store'
import { PELAGO_ORG_SCHEMA_VERSION } from '../bots/pelago-org/pelago-org-store'
import { PIPELINES_SCHEMA_VERSION } from '../bots/pelago-pipelines/pelago-pipelines-database'
import { ZTC_EVENTS_SCHEMA_VERSION } from '../bots/ztc-events/ztc-events-store-ops'
import { JOURNAL_DB_SCHEMA_VERSION } from '../native-chat/agent-session-journal/database/journal-database-schema'
import { JOURNAL_DOMAIN_SCHEMA_VERSION } from '../native-chat/agent-session-journal/database/journal-domain-migrations'
import { PROFILE_STATE_DATABASE_SCHEMA_VERSION } from '../persistence/profile-state/database/profile-state-database-schema'
import { SCHEMA_VERSION as ORCHESTRATION_SCHEMA_VERSION } from '../runtime/orchestration/db/contract-constants'
import type { PelagoDiscoveredDatabase } from './pelago-storage-discovery'
import SyncDatabase from './sync-database'

const DEFAULT_TIME_BUDGET_MS = 2_500
const DEFAULT_BUSY_TIMEOUT_MS = 500
const DEFAULT_CHUNK_THRESHOLD_BYTES = 8 * 1024 * 1024
const MAX_REPORTED_ERRORS = 5

const CORRUPT_ERROR_RE =
  /SQLITE_CORRUPT|SQLITE_NOTADB|file is not a database|database disk image is malformed/i
const BUSY_ERROR_RE = /SQLITE_BUSY|SQLITE_LOCKED|database is locked|database table is locked/i

/** Authoritative user_version ceilings for durable Pelago SQLite stores. */
const KNOWN_PELAGO_DB_SCHEMA_VERSIONS: readonly [RegExp, number][] = [
  [/^bot-items\.(?:sqlite|db)$/i, BOT_ITEMS_MIGRATIONS.length],
  [/^agent-session-journal\.db$/i, JOURNAL_DB_SCHEMA_VERSION],
  [/^agent-session-domain\.db$/i, JOURNAL_DOMAIN_SCHEMA_VERSION],
  [/^profile-state\.db$/i, PROFILE_STATE_DATABASE_SCHEMA_VERSION],
  [/^orchestration\.(?:sqlite|db)$/i, ORCHESTRATION_SCHEMA_VERSION],
  [/^pelago-org\.sqlite$/i, PELAGO_ORG_SCHEMA_VERSION],
  [/^pelago-model-ledger\.sqlite$/i, PELAGO_MODEL_LEDGER_SCHEMA_VERSION],
  [/^bot-pipelines\.sqlite$/i, PIPELINES_SCHEMA_VERSION],
  [/^bot-artifacts\.sqlite$/i, 1],
  [/^bot-cards\.sqlite$/i, 1],
  [/^pelago-references\.db$/i, 1],
  [/^pelago-thread-briefs\.db$/i, 1],
  [/^pelago-derived-memory\.sqlite$/i, 1],
  [/^agent-identities\.db$/i, 1],
  [/^ztc-events\.sqlite$/i, ZTC_EVENTS_SCHEMA_VERSION],
  [/^bot-work\.sqlite$/i, 0],
  [/^pelago-im-bridge\.sqlite$/i, 0]
]

export type SqliteHealthCheckOptions = {
  /** Max wall time per database before skipping remaining PRAGMA work (default 2500ms). */
  timeBudgetMs?: number
  /** SQLite read-only busy timeout (default 500ms). */
  busyTimeoutMs?: number
  /** Databases larger than this switch to table-by-table quick_check chunking (default 8 MiB). */
  chunkThresholdBytes?: number
  /** Optional clock override for deterministic timeout tests. */
  now?: () => number
  /** Optional schema version override for tests. */
  knownSchemaVersionOverride?: number | null
}

export type SqliteDatabaseHealthOutcome = {
  path: string
  name: string
  category: PelagoDiscoveredDatabase['category']
  bytes: number
  elapsedMs: number
  timedOut: boolean
  skippedReason: 'timeout' | 'busy' | 'unreadable' | null
  storedUserVersion: number | null
  knownSchemaVersion: number | null
  schemaNewer: boolean
  integrityErrors: string[]
  foreignKeyViolations: string[]
}

export function knownPelagoDatabaseSchemaVersion(fileName: string): number | null {
  for (const [pattern, version] of KNOWN_PELAGO_DB_SCHEMA_VERSIONS) {
    if (pattern.test(fileName)) {
      return version
    }
  }
  return null
}

function readErrorText(error: unknown): string {
  if (!(error instanceof Error)) {
    return String(error)
  }
  const code = 'code' in error && typeof error.code === 'string' ? `${error.code}: ` : ''
  return `${code}${error.message}`
}

function quoteIdent(name: string): string {
  return `"${name.replaceAll('"', '""')}"`
}

function readDbBytes(path: string): number {
  try {
    const info = statSync(path)
    return info.isFile() ? Math.max(0, info.size) : 0
  } catch {
    return 0
  }
}

type TableEntry = { name: string; type: string }

function listMainTables(db: SyncDatabase): TableEntry[] {
  const rows = db.prepare('PRAGMA table_list').all() as Record<string, unknown>[]
  const out: TableEntry[] = []
  for (const row of rows) {
    const schema = typeof row.schema === 'string' ? row.schema : ''
    const name = typeof row.name === 'string' ? row.name : ''
    const type = typeof row.type === 'string' ? row.type : ''
    if (schema !== 'main' || !name || name.startsWith('sqlite_')) {
      continue
    }
    if (type === 'table' || type === 'shadow') {
      out.push({ name, type })
    }
  }
  out.sort((a, b) => a.name.localeCompare(b.name))
  return out
}

function collectQuickCheckErrors(rows: unknown[], prefix?: string): string[] {
  const errors: string[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object') {
      continue
    }
    const firstVal = Object.values(row as Record<string, unknown>)[0]
    const msg = typeof firstVal === 'string' ? firstVal.trim() : String(firstVal ?? '')
    if (!msg || msg.toLowerCase() === 'ok') {
      continue
    }
    errors.push(prefix ? `${prefix}: ${msg}` : msg)
    if (errors.length >= MAX_REPORTED_ERRORS) {
      break
    }
  }
  return errors
}

function formatForeignKeyRow(row: Record<string, unknown>, fallbackTable?: string): string {
  const table = typeof row.table === 'string' ? row.table : (fallbackTable ?? '?')
  const rowid = row.rowid === null || row.rowid === undefined ? '?' : String(row.rowid)
  const parent = typeof row.parent === 'string' ? row.parent : '?'
  return `${table}#${rowid}->${parent}`
}

/**
 * Probes one SQLite database strictly read-only. Checks `user_version` first, then runs
 * `PRAGMA quick_check` and `PRAGMA foreign_key_check` with per-table chunking and a strict
 * time budget. Timeouts and transient locks skip cleanly without raising errors.
 */
export function checkPelagoSqliteDatabaseHealth(
  entry: PelagoDiscoveredDatabase,
  options: SqliteHealthCheckOptions = {}
): SqliteDatabaseHealthOutcome {
  const now = options.now ?? (() => Date.now())
  const startedAt = now()
  const timeBudgetMs = Math.max(0, options.timeBudgetMs ?? DEFAULT_TIME_BUDGET_MS)
  const busyTimeoutMs = Math.max(0, Math.min(options.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS, timeBudgetMs || 50))
  const chunkThresholdBytes = Math.max(0, options.chunkThresholdBytes ?? DEFAULT_CHUNK_THRESHOLD_BYTES)
  const bytes = readDbBytes(entry.path)
  const knownSchemaVersion =
    options.knownSchemaVersionOverride !== undefined
      ? options.knownSchemaVersionOverride
      : knownPelagoDatabaseSchemaVersion(entry.name)

  const outcome: SqliteDatabaseHealthOutcome = {
    path: entry.path,
    name: entry.name,
    category: entry.category,
    bytes,
    elapsedMs: 0,
    timedOut: false,
    skippedReason: null,
    storedUserVersion: null,
    knownSchemaVersion,
    schemaNewer: false,
    integrityErrors: [],
    foreignKeyViolations: []
  }

  const budgetExceeded = (): boolean => now() - startedAt >= timeBudgetMs
  let db: SyncDatabase | null = null

  try {
    db = new SyncDatabase(entry.path, {
      readonly: true,
      fileMustExist: true,
      timeout: busyTimeoutMs
    })

    const rawVersion = db.pragma('user_version', { simple: true })
    if (typeof rawVersion === 'number' && Number.isFinite(rawVersion)) {
      outcome.storedUserVersion = Math.floor(rawVersion)
      if (knownSchemaVersion !== null && outcome.storedUserVersion > knownSchemaVersion) {
        outcome.schemaNewer = true
      }
    }

    if (budgetExceeded()) {
      outcome.timedOut = true
      outcome.skippedReason = 'timeout'
      return outcome
    }

    const tables = listMainTables(db)
    const useChunkedQuickCheck = bytes > chunkThresholdBytes && tables.length > 0

    if (useChunkedQuickCheck) {
      for (const table of tables) {
        if (budgetExceeded()) {
          outcome.timedOut = true
          outcome.skippedReason = 'timeout'
          return outcome
        }
        const rows = db.prepare(`PRAGMA quick_check(${quoteIdent(table.name)})`).all()
        const errs = collectQuickCheckErrors(rows, table.name)
        for (const err of errs) {
          if (outcome.integrityErrors.length < MAX_REPORTED_ERRORS) {
            outcome.integrityErrors.push(err)
          }
        }
        if (outcome.integrityErrors.length >= MAX_REPORTED_ERRORS) {
          break
        }
      }
    } else {
      const rows = db.prepare(`PRAGMA quick_check(${MAX_REPORTED_ERRORS})`).all()
      outcome.integrityErrors.push(...collectQuickCheckErrors(rows))
    }

    if (outcome.integrityErrors.length > 0) {
      return outcome
    }

    const realTables = tables.filter((t) => t.type === 'table')
    for (const table of realTables) {
      if (budgetExceeded()) {
        outcome.timedOut = true
        outcome.skippedReason = 'timeout'
        return outcome
      }
      const fkRows = db
        .prepare(`PRAGMA foreign_key_check(${quoteIdent(table.name)})`)
        .all() as Record<string, unknown>[]
      for (const row of fkRows) {
        if (outcome.foreignKeyViolations.length < MAX_REPORTED_ERRORS) {
          outcome.foreignKeyViolations.push(formatForeignKeyRow(row, table.name))
        }
      }
      if (outcome.foreignKeyViolations.length >= MAX_REPORTED_ERRORS) {
        break
      }
    }
    return outcome
  } catch (error) {
    const text = readErrorText(error)
    if (CORRUPT_ERROR_RE.test(text)) {
      outcome.integrityErrors.push(text.slice(0, 200))
    } else if (BUSY_ERROR_RE.test(text)) {
      outcome.timedOut = true
      outcome.skippedReason = 'busy'
    } else {
      outcome.skippedReason = 'unreadable'
    }
    return outcome
  } finally {
    outcome.elapsedMs = Math.max(0, now() - startedAt)
    try {
      db?.close()
    } catch {
      // Ignore secondary close failure on corrupt or busy handles.
    }
  }
}

export function checkPelagoSqliteDatabasesHealth(
  entries: readonly PelagoDiscoveredDatabase[],
  options: SqliteHealthCheckOptions = {}
): SqliteDatabaseHealthOutcome[] {
  return entries.map((entry) => checkPelagoSqliteDatabaseHealth(entry, options))
}
