// SQLite row decoders & submitted-review queries for Pelago delegations.
import type {
  PelagoDelegationRecord,
  PelagoDelegationReviewWatchState,
  PelagoDelegationRevisionEntry
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type SyncDatabase from '../../sqlite/sync-database'

export function parseDelegationRevisionHistory(
  raw: unknown
): PelagoDelegationRevisionEntry[] | undefined {
  if (typeof raw !== 'string' || !raw.trim()) {
    return undefined
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return undefined
    }
    return parsed.filter(
      (entry): entry is PelagoDelegationRevisionEntry =>
        Boolean(
          entry &&
            typeof entry === 'object' &&
            typeof (entry as { revision?: unknown }).revision === 'number'
        )
    )
  } catch {
    return undefined
  }
}

export function parseDelegationReviewWatch(
  raw: unknown
): PelagoDelegationReviewWatchState | null {
  if (typeof raw !== 'string' || !raw.trim()) {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const obj = parsed as Record<string, unknown>
    if (
      typeof obj.currentTarget !== 'string' ||
      !obj.currentTarget.trim() ||
      typeof obj.lastNotifiedAt !== 'number' ||
      !Number.isFinite(obj.lastNotifiedAt) ||
      (obj.stage !== 'reminded' && obj.stage !== 'escalated' && obj.stage !== 'owner_notified') ||
      !Array.isArray(obj.notifiedTargets)
    ) {
      return null
    }
    return {
      currentTarget: obj.currentTarget.trim(),
      lastNotifiedAt: obj.lastNotifiedAt,
      stage: obj.stage,
      notifiedTargets: obj.notifiedTargets.filter(
        (entry): entry is string => typeof entry === 'string' && entry.trim().length > 0
      )
    }
  } catch {
    return null
  }
}

const SUBMITTED_REVIEW_WHERE = `
  status = 'submitted'
  AND issuer_bot_id IS NOT NULL
  AND (notify_policy = 'each' OR batch_notified_at IS NOT NULL OR interim_notified_revision IS NOT NULL)
  AND (review_watch_json IS NULL OR review_watch_json NOT LIKE '%"stage":"owner_notified"%')
`

/** Work handed in before there were reminders is left alone: after an update, a company with a long past would
 *  otherwise wake its managers about all of it at once. */
export function silenceOldSubmittedReviews(db: SyncDatabase): void {
  const settled: PelagoDelegationReviewWatchState = {
    currentTarget: 'owner',
    lastNotifiedAt: 0,
    stage: 'owner_notified',
    notifiedTargets: []
  }
  db.prepare(
    "UPDATE pelago_delegations SET review_watch_json = ? WHERE status = 'submitted' AND review_watch_json IS NULL"
  ).run(JSON.stringify(settled))
}

export function hasSubmittedReviewCandidatesRow(db: SyncDatabase): boolean {
  const row = db
    .prepare(`SELECT 1 AS hit FROM pelago_delegations WHERE ${SUBMITTED_REVIEW_WHERE} LIMIT 1`)
    .get()
  return Boolean(row)
}

export function listSubmittedReviewCandidateRows(
  db: SyncDatabase,
  decode: (row: Record<string, unknown>) => PelagoDelegationRecord
): PelagoDelegationRecord[] {
  return db
    .prepare(
      `SELECT * FROM pelago_delegations
       WHERE ${SUBMITTED_REVIEW_WHERE}
       ORDER BY COALESCE(settled_at, updated_at) ASC
       LIMIT 30`
    )
    .all()
    .map(decode)
}
