// What changed on an order while people were already at work on it, kept with the order so that whoever joins later
// reads it too.
import type SyncDatabase from '../../sqlite/sync-database'

const KEPT_MS = 180 * 24 * 60 * 60 * 1_000
const MAX_READ = 20

const SCHEMA = `
CREATE TABLE IF NOT EXISTS pelago_order_notes (
  note_id TEXT NOT NULL,
  root_id TEXT NOT NULL,
  from_bot_id TEXT NOT NULL,
  note TEXT NOT NULL,
  owner_words TEXT,
  outside INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (note_id, root_id)
);
CREATE INDEX IF NOT EXISTS idx_pelago_order_notes_root ON pelago_order_notes (root_id, created_at);
`

export type OrderNote = {
  noteId: string
  fromBotId: string
  text: string
  /** What the owner said, word for word; null when the change did not come from the owner. */
  ownerWords: string | null
  /** The one who passed it on had read text from outside the company. */
  outside: boolean
  createdAt: number
}

export function ensureOrderNoteMigrations(conn: SyncDatabase): void {
  conn.exec(SCHEMA)
}

/** One order can have several first tasks (a batch); the note stands with each of them. */
export function saveOrderNoteRow(db: SyncDatabase, rootIds: readonly string[], note: OrderNote): void {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO pelago_order_notes
       (note_id, root_id, from_bot_id, note, owner_words, outside, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
  for (const rootId of rootIds) {
    insert.run(
      note.noteId,
      rootId,
      note.fromBotId,
      note.text,
      note.ownerWords,
      note.outside ? 1 : 0,
      note.createdAt
    )
  }
  db.prepare('DELETE FROM pelago_order_notes WHERE created_at < ?').run(note.createdAt - KEPT_MS)
}

/** Oldest first; each note once. */
export function listOrderNoteRows(db: SyncDatabase, rootIds: readonly string[]): OrderNote[] {
  if (rootIds.length === 0) {
    return []
  }
  const rows = db
    .prepare(
      `SELECT DISTINCT note_id, from_bot_id, note, owner_words, outside, created_at
       FROM pelago_order_notes WHERE root_id IN (${rootIds.map(() => '?').join(', ')})
       ORDER BY created_at DESC, note_id LIMIT ${MAX_READ}`
    )
    .all(...rootIds)
  return rows
    .map((entry) => {
      const row = entry as Record<string, unknown>
      return {
        noteId: String(row.note_id),
        fromBotId: String(row.from_bot_id),
        text: String(row.note),
        ownerWords: typeof row.owner_words === 'string' ? row.owner_words : null,
        outside: Number(row.outside) === 1,
        createdAt: Number(row.created_at)
      }
    })
    .toReversed()
}
