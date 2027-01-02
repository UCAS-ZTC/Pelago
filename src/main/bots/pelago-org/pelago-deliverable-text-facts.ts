// What can be said of a handed-in text without a model: how long it is, which places are still open, and whether its
// maker left a note to somebody in it.
import { measureText, textLengthWords, type TextMeasure } from '../../pelago-direct/pelago-direct-text-length'
import { pieceOfFile } from '../pelago-claims/claims-note-in-file'
import { openPlacesIn } from '../pelago-claims/claims-open-places'

export type PelagoDeliverableTextFact = TextMeasure & {
  /** How a note of the maker in the file begins. */
  note: string | null
  /** Places marked as not filled in yet, as they are written. */
  open: string[]
  openCount: number
}

const TEXT_FILE = /\.(?:md|markdown|txt)$/i
/** Longer ones are records and logs, whose length nobody asked for. */
const MAX_TEXT_BYTES = 2 * 1024 * 1024
const MAX_SHOWN = 4

export function textFactOf(text: string): PelagoDeliverableTextFact {
  const { piece, note } = pieceOfFile(text)
  const open = openPlacesIn(piece).map((place) => place.slice(0, 24))
  return { ...measureText(piece), note, open: [...new Set(open)].slice(0, MAX_SHOWN), openCount: open.length }
}

/** The fact for a plain text file; null for any other file, and for bytes that are no text. */
export function textFactOfFile(name: string, bytes: Uint8Array | null): PelagoDeliverableTextFact | null {
  if (!bytes || !TEXT_FILE.test(name) || bytes.byteLength > MAX_TEXT_BYTES || bytes.includes(0)) {
    return null
  }
  try {
    return textFactOf(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch {
    return null
  }
}

export function textFactWords(fact: PelagoDeliverableTextFact, tellsLength: boolean): string {
  return [
    ...(tellsLength ? [textLengthWords(fact)] : []),
    ...(fact.openCount > 0 ? [`left open (${fact.openCount}): ${fact.open.join(', ')}`] : []),
    ...(fact.note ? [`holds a note of its maker that is no part of it, not counted: "${fact.note}"`] : [])
  ].join('; ')
}

export function parseTextFact(raw: unknown): PelagoDeliverableTextFact | null {
  if (typeof raw !== 'object' || raw === null || !('characters' in raw) || typeof raw.characters !== 'number') {
    return null
  }
  const given = raw as Partial<Record<keyof PelagoDeliverableTextFact, unknown>>
  const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  const words = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)
  return {
    characters: raw.characters,
    han: count(given.han),
    words: count(given.words),
    title: words(given.title),
    titleCharacters: count(given.titleCharacters),
    note: words(given.note),
    open: Array.isArray(given.open) ? given.open.filter((place): place is string => typeof place === 'string') : [],
    openCount: count(given.openCount)
  }
}
