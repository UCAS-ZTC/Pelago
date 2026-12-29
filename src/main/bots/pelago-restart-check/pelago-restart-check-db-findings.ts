// Translates read-only SQLite health outcomes into restart-check findings and skipped-DB logs.
import { createHash } from 'node:crypto'
import type {
  PelagoRestartCheckFinding,
  PelagoRestartCheckSkippedDb
} from '../../../shared/ztc-bots/pelago-restart-check-contract'
import type { SqliteDatabaseHealthOutcome } from '../../sqlite/pelago-sqlite-health-check'

const CATEGORY_ORDER = { database: 0, stuck_work: 1, broken_reference: 2 } as const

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
