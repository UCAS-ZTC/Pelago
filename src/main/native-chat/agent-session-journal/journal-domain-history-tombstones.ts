// Bounded reader of authoritative tombstoned & hidden item IDs for full-page journal snapshots.
import type Database from '../../sqlite/sync-database'

const MAX_HISTORY_PAGE_TOMBSTONE_IDS = 500
const MAX_HISTORY_PAGE_TOMBSTONE_BYTES = 16 * 1024

/** Reads bounded deleted/hidden item IDs in `(sessionId, epoch)` absent from the materialized page items. */
export function readJournalDomainPageTombstones(
  db: Database.Database,
  prefix: readonly [string, string],
  presentIds: ReadonlySet<string>
): string[] {
  const rows = db
    .prepare(`SELECT item_id FROM (
      SELECT item_id, revision AS ord FROM journal_item_tombstones WHERE session_id=? AND epoch=?
      UNION ALL
      SELECT item_id, sequence AS ord FROM journal_items WHERE session_id=? AND epoch=? AND hidden=1
    ) ORDER BY ord DESC, item_id ASC LIMIT ?`)
    .all(...prefix, ...prefix, MAX_HISTORY_PAGE_TOMBSTONE_IDS)
  const out: string[] = []
  const seen = new Set<string>()
  let bytes = 0
  for (const row of rows) {
    const itemId = String(row.item_id)
    if (presentIds.has(itemId) || seen.has(itemId)) {
      continue
    }
    const entryBytes = Buffer.byteLength(itemId, 'utf8') + 4
    if (bytes + entryBytes > MAX_HISTORY_PAGE_TOMBSTONE_BYTES) {
      break
    }
    seen.add(itemId)
    out.push(itemId)
    bytes += entryBytes
  }
  return out
}
