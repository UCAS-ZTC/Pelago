// Translates read-only SQLite health outcomes into restart-check findings and skipped-DB logs.
import { createHash } from 'node:crypto'
import type {
  PelagoRestartCheckFinding,
  PelagoRestartCheckSkippedDb,
  PelagoRestartCheckUncheckedPart
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { PelagoDiscoveredDatabase } from '../../sqlite/pelago-storage-discovery'
import type { SqliteDatabaseHealthOutcome } from '../../sqlite/pelago-sqlite-health-check'

const CATEGORY_ORDER = {
  database: 0,
  employee_readiness: 1,
  company_tool: 2,
  stuck_work: 3,
  broken_reference: 4
} as const

function fingerprintOf(parts: readonly (string | number | null | undefined)[]): string {
  return createHash('sha256')
    .update(parts.map((part) => String(part ?? '')).join('\0'))
    .digest('hex')
    .slice(0, 16)
}

export function mapDbHealthOutcomesToFindings(
  outcomes: readonly SqliteDatabaseHealthOutcome[],
  now: number,
  logWarn: (message: string, detail?: unknown) => void
): { findings: PelagoRestartCheckFinding[]; skipped: PelagoRestartCheckSkippedDb[] } {
  const findings: PelagoRestartCheckFinding[] = []
  const skipped: PelagoRestartCheckSkippedDb[] = []

  for (const db of outcomes) {
    if (db.schemaNewer && db.storedUserVersion !== null && db.knownSchemaVersion !== null) {
      findings.push({
        id: `db:schema_newer:${db.name}`,
        fingerprint: fingerprintOf([
          'schema_newer',
          db.name,
          db.storedUserVersion,
          db.knownSchemaVersion
        ]),
        category: 'database',
        kind: 'db_schema_newer',
        subjectName: db.name,
        dbArea: db.category,
        actionTarget: { kind: 'storage_settings' },
        technicalDetail: `${db.name} (version ${db.storedUserVersion} > supported ${db.knownSchemaVersion})`,
        detectedAt: now
      })
    }
    if (db.integrityErrors.length > 0) {
      findings.push({
        id: `db:integrity:${db.name}`,
        fingerprint: fingerprintOf(['integrity', db.name, ...db.integrityErrors]),
        category: 'database',
        kind: 'db_integrity_failed',
        subjectName: db.name,
        dbArea: db.category,
        actionTarget: { kind: 'storage_settings' },
        technicalDetail: `${db.name}: ${db.integrityErrors.join('; ')}`,
        detectedAt: now
      })
    } else if (db.foreignKeyViolations.length > 0) {
      findings.push({
        id: `db:fk:${db.name}`,
        fingerprint: fingerprintOf(['fk', db.name, ...db.foreignKeyViolations]),
        category: 'database',
        kind: 'db_foreign_key_failed',
        subjectName: db.name,
        dbArea: db.category,
        actionTarget: { kind: 'storage_settings' },
        technicalDetail: `${db.name}: ${db.foreignKeyViolations.join(', ')}`,
        detectedAt: now
      })
    }
    if (db.timedOut || db.skippedReason) {
      const reason = db.skippedReason ?? 'timeout'
      skipped.push({ name: db.name, dbArea: db.category, reason, elapsedMs: db.elapsedMs })
      logWarn(
        `[restart-check] skipped database check for ${db.name} (${reason}, ${db.elapsedMs}ms)`
      )
    }
  }
  return { findings, skipped }
}

function isTimeoutError(error: unknown): boolean {
  // `still exiting`: it was not looked at, for the one before it is not done yet.
  return /time(?:d\s*)?-?\s*out|still exiting/i.test(error instanceof Error ? error.message : String(error))
}

export async function runRestartCheckDatabases(args: {
  discoverDatabases: () => Promise<readonly PelagoDiscoveredDatabase[] | null>
  checkDatabase: (entry: PelagoDiscoveredDatabase) => Promise<SqliteDatabaseHealthOutcome>
  isDisposed: () => boolean
  now: () => number
  checkedAt: number
  logWarn: (message: string, detail?: unknown) => void
}): Promise<{
  findings: PelagoRestartCheckFinding[]
  unchecked: PelagoRestartCheckUncheckedPart[]
  skipped: PelagoRestartCheckSkippedDb[]
}> {
  let dbEntries: readonly PelagoDiscoveredDatabase[] | null
  try {
    dbEntries = await args.discoverDatabases()
  } catch (error) {
    args.logWarn('[restart-check] could not discover databases, skipping DB checks', error)
    return { findings: [], unchecked: [{ source: 'databases', reason: 'read_failed' }], skipped: [] }
  }
  if (dbEntries === null) {
    return { findings: [], unchecked: [{ source: 'databases', reason: 'read_failed' }], skipped: [] }
  }
  const outcomes: SqliteDatabaseHealthOutcome[] = []
  const catchSkipped: PelagoRestartCheckSkippedDb[] = []
  // The big ones last, so that one that takes too long keeps no small one waiting.
  for (const entry of [...dbEntries].sort((a, b) => (a.bytes ?? 0) - (b.bytes ?? 0))) {
    if (args.isDisposed()) {
      break
    }
    const checkStart = args.now()
    try {
      outcomes.push(await args.checkDatabase(entry))
    } catch (error) {
      catchSkipped.push({
        name: entry.name,
        dbArea: entry.category,
        reason: isTimeoutError(error) ? 'timeout' : 'unreadable',
        elapsedMs: Math.max(0, args.now() - checkStart)
      })
      args.logWarn(`[restart-check] database check timed out or failed for ${entry.name}, skipping`, error)
    }
  }
  const mapped = mapDbHealthOutcomesToFindings(outcomes, args.checkedAt, args.logWarn)
  const skipped = [...catchSkipped, ...mapped.skipped]
  const unchecked: PelagoRestartCheckUncheckedPart[] = skipped.map((entry) => ({
    source: 'databases',
    reason: entry.reason === 'unreadable' ? 'read_failed' : 'timeout',
    detail: entry.name
  }))
  return { findings: mapped.findings, unchecked, skipped }
}

export function sortRestartCheckFindings(
  list: readonly PelagoRestartCheckFinding[]
): PelagoRestartCheckFinding[] {
  return [...list].sort(
    (a, b) =>
      CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category] ||
      a.subjectName.localeCompare(b.subjectName) ||
      a.id.localeCompare(b.id)
  )
}
