// What holds now on a matter (`agreement`), replaced as a whole with each change, and for every part of it which version
// its maker was given and made it from.
//
// Both lie among the notes of an order, so that no older version of Pelago meets a store it does not know: 0.2.24 shows
// an agreement as one more change, and never reads the rows of parts, which stand under a key of their own.
import { runInWalTransaction } from '../../sqlite/open-wal-database'
import type SyncDatabase from '../../sqlite/sync-database'
import { orderNoteOfRow, saveOrderNoteRow, type OrderNote } from './pelago-order-note-queries'

/** What holds now: the newest text, and the newest version, which may be a change passed on without one. */
export type Agreement = {
  version: number
  /** Null while only changes were passed on. */
  text: string | null
  fromBotId: string
  outside: boolean
  /** When the text was written; changes after it are not in it. */
  writtenAt: number
  /** The change that made this version. */
  change: OrderNote | null
}

/** due: to be asked. sent: asked, no answer yet. answered: handed in again, or said why it still holds. silent: asked in vain. */
export type PartCheck = 'due' | 'sent' | 'answered' | 'silent'

export type PartVersion = {
  delegationId: string
  /** The newest version of its matter. */
  version: number
  /** The newest its maker was given, when, and the one before, for a turn that ends without having read it. */
  given: number
  givenAt: number
  before: number
  /** Null until it is handed in. */
  madeFrom: number | null
  /** Whether the change touches it, asked once it is handed in; null when there is nothing to ask. */
  check: PartCheck | null
  chat: string | null
  askedAt: number
  answer: string | null
  /** Handed in again because of the change. */
  isCorrected: boolean
  /** Whoever gave it out has not seen its report yet. */
  isUnseen: boolean
  /** Whoever gave it out knows the answer. */
  isTold: boolean
  /** The version its maker was told of, once, that parts below are not confirmed. */
  warnedOf: number
}

const PART = 'part:'
/** Sorts right behind every key that begins with `PART`. */
const PART_END = 'part;'
const VERSION_RE = /^v(\d+):/

const newPart = (delegationId: string, version: number): PartVersion => ({
  delegationId,
  version,
  given: 0,
  givenAt: 0,
  before: 0,
  madeFrom: null,
  check: null,
  chat: null,
  askedAt: 0,
  answer: null,
  isCorrected: false,
  isUnseen: false,
  isTold: false,
  warnedOf: 0
})

function partOfRow(row: Record<string, unknown>): PartVersion | null {
  try {
    const kept: unknown = JSON.parse(String(row.note))
    return typeof kept === 'object' && kept !== null
      ? { ...newPart('', 0), ...kept, delegationId: String(row.root_id).slice(PART.length) }
      : null
  } catch {
    return null
  }
}

const versionOf = (noteId: string): number => Number(VERSION_RE.exec(noteId)?.[1] ?? 0)
const marks = (ids: readonly string[]): string => ids.map(() => '?').join(', ')

export function readAgreementRow(db: SyncDatabase, rootIds: readonly string[]): Agreement | null {
  if (rootIds.length === 0) {
    return null
  }
  const notes = db
    .prepare(
      `SELECT DISTINCT note_id, kind, from_bot_id, note, owner_words, outside, created_at FROM pelago_order_notes
       WHERE root_id IN (${marks(rootIds)}) AND note_id LIKE 'v%:%' ORDER BY created_at DESC LIMIT 400`
    )
    .all(...rootIds)
    .map((row) => ({ version: versionOf(String(row.note_id)), isText: row.kind === 'agreement', note: orderNoteOfRow(row) }))
    .filter(({ version }) => version > 0)
    .toSorted((a, b) => b.version - a.version)
  const newest = notes[0]
  if (!newest) {
    return null
  }
  const text = notes.find(({ isText }) => isText)?.note
  return {
    version: newest.version,
    text: text?.text ?? null,
    fromBotId: (text ?? newest.note).fromBotId,
    outside: text?.outside ?? false,
    writtenAt: text?.createdAt ?? 0,
    change: notes.find(({ version, isText }) => version === newest.version && !isText)?.note ?? null
  }
}

/** Every text there was, oldest first, each once. */
export function listAgreementRows(db: SyncDatabase, rootIds: readonly string[]): OrderNote[] {
  return rootIds.length === 0
    ? []
    : db
        .prepare(
          `SELECT DISTINCT note_id, kind, from_bot_id, note, owner_words, outside, created_at FROM pelago_order_notes
           WHERE root_id IN (${marks(rootIds)}) AND kind = 'agreement' ORDER BY created_at LIMIT 200`
        )
        .all(...rootIds)
        .map(orderNoteOfRow)
}

/** How a note of a version is found again; the text has one of its own beside the change that led to it. */
const noteIdOf = (version: number, noteId: string): string => `v${version}:${noteId}`

export type NewVersion = {
  /** The first tasks of the matter. */
  rootIds: readonly string[]
  change: OrderNote
  /** What holds now, whole; null when only the change is passed on. */
  text: string | null
  atWorkIds: readonly string[]
  /** Handed in or accepted, and asked whether it touches them. */
  askedIds: readonly string[]
  /** More about this version, which has not gone out yet: its words stay, and a new text takes the place of the one there. */
  completes?: number
  /** Parts of the one who writes it, who knows it anyway. */
  ownIds?: readonly string[]
}

/** Said one after the other in one turn. */
const joined = (first: OrderNote, next: OrderNote): OrderNote => ({
  ...next,
  text: first.text.includes(next.text) ? first.text : `${first.text}\n${next.text}`,
  ownerWords: next.ownerWords ?? first.ownerWords,
  outside: first.outside || next.outside
})

/** In one transaction: whatever happens afterwards, nobody who has to be asked is forgotten. */
export function saveNewVersionRow(db: SyncDatabase, input: NewVersion): number {
  return runInWalTransaction(db, () => {
    const newest = readAgreementRow(db, input.rootIds)
    const isUnread = [...input.atWorkIds, ...input.askedIds].every(
      (id) => input.ownIds?.includes(id) || (readPartVersionRow(db, id)?.given ?? 0) < (input.completes ?? 0)
    )
    // Somebody read it before it went out, as part of what was about to be handed in: then this is the next one.
    const before = input.completes !== undefined && newest?.version === input.completes && isUnread ? newest : null
    const version = before?.version ?? (newest?.version ?? 0) + 1
    const change = before?.change ? joined(before.change, input.change) : input.change
    const text = input.text ?? (before && before.writtenAt === before.change?.createdAt ? before.text : null)
    if (before) {
      db.prepare(
        `DELETE FROM pelago_order_notes WHERE root_id IN (${marks(input.rootIds)}) AND note_id LIKE ?`
      ).run(...input.rootIds, `v${version}:%`)
    }
    saveOrderNoteRow(db, input.rootIds, { ...change, noteId: noteIdOf(version, change.noteId) })
    if (text !== null) {
      saveOrderNoteRow(
        db,
        input.rootIds,
        { ...change, noteId: `${noteIdOf(version, change.noteId)}:text`, text, ownerWords: null },
        'agreement'
      )
    }
    for (const id of input.atWorkIds) {
      patchPartVersionRow(db, id, { version, check: null }, change.createdAt, version)
    }
    for (const id of input.askedIds) {
      patchPartVersionRow(
        db,
        id,
        { version, check: 'due', answer: null, isCorrected: false, isTold: false, askedAt: change.createdAt },
        change.createdAt,
        version
      )
    }
    return version
  })
}

export function readPartVersionRow(db: SyncDatabase, delegationId: string): PartVersion | null {
  const row = db.prepare('SELECT root_id, note FROM pelago_order_notes WHERE root_id = ?').get(PART + delegationId)
  return row ? partOfRow(row) : null
}

/** Changes what is kept of a part. Nothing is written when there is no row and `createdFor` names no version, or when the
 *  row moved on to another version than `onlyAt`. */
export function patchPartVersionRow(
  db: SyncDatabase,
  delegationId: string,
  patch: Partial<Omit<PartVersion, 'delegationId'>>,
  now: number,
  createdFor?: number,
  onlyAt?: number
): PartVersion | null {
  return runInWalTransaction(db, () => {
    const kept = readPartVersionRow(db, delegationId)
    if ((!kept && createdFor === undefined) || (onlyAt !== undefined && kept?.version !== onlyAt)) {
      return null
    }
    const next = { ...(kept ?? newPart(delegationId, createdFor ?? 0)), ...patch }
    const { delegationId: _id, ...note } = next
    const key = PART + delegationId
    db.prepare(
      `INSERT INTO pelago_order_notes (note_id, root_id, kind, from_bot_id, note, owner_words, outside, created_at)
       VALUES (?, ?, 'part', '', ?, NULL, 0, ?)
       ON CONFLICT (note_id, root_id) DO UPDATE SET note = excluded.note, created_at = excluded.created_at`
    ).run(key, key, JSON.stringify(note), now)
    return next
  })
}

/** These employees have the version in front of them from now on. */
export function notePartsGivenRow(
  db: SyncDatabase,
  delegationIds: readonly string[],
  version: number,
  now: number
): void {
  runInWalTransaction(db, () => {
    for (const id of delegationIds) {
      const before = readPartVersionRow(db, id)?.given ?? 0
      patchPartVersionRow(db, id, { given: version, givenAt: now, before: before === version ? 0 : before }, now || Date.now(), version)
    }
  })
}

/** Parts somebody still has to answer for, or whose answer whoever gave them out does not know yet. */
export function listOpenPartRows(db: SyncDatabase): PartVersion[] {
  return db
    .prepare(
      `SELECT root_id, note FROM pelago_order_notes
       WHERE root_id >= ? AND root_id < ? AND note NOT LIKE '%"check":null%' ORDER BY rowid`
    )
    .all(PART, PART_END)
    .flatMap((row) => partOfRow(row) ?? [])
    .filter(({ check, isTold }) => check !== null && !isTold)
}
