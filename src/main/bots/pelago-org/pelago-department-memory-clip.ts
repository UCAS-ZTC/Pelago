// What of a department's MEMORY.md stands in every chat: the newest notes whole. Every older one is named by its first
// words, so that nobody takes what is shown for all there is, and each can be read when a job needs it.
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import { BOT_ORCA_CLI } from '../bot-cli-command'

/** The newest notes stand in the chat whole up to this size; a shorter file stands there as it is. */
export const NEWEST_DEPARTMENT_NOTES_CHARS = 4_000
const FIRST_WORDS_CHARS = 48
/** Against the absurd: the newest note stands there whole, but not when it is a whole book. */
const MAX_ONE_NOTE_CHARS = 12_000
/** At two hundred older notes the list of their beginnings would be a book of its own. */
const MAX_NAMED = 200

const NOTE_START = /^[-*] /
const DATE = /^\[?\d{4}-\d{2}-\d{2}\]?[:\s]*/

const TOOL = '`shared_memory_read` (`scope: "department"`, with a `query`)'

/** How a chat reads what is only named here; both ways where it is not known which one the chat has. */
export function departmentMemoryWay(deptId: string, usesTools?: boolean): string {
  const command = `\`${BOT_ORCA_CLI} bot dept memory-get --dept ${deptId}\``
  return usesTools === undefined ? `${TOOL} or ${command}` : usesTools ? TOOL : command
}

function firstWords(note: string): string {
  const text = note.replace(NOTE_START, '').replace(DATE, '').replace(/\s+/g, ' ').trim()
  if (text.length <= FIRST_WORDS_CHARS) {
    return text
  }
  const cut = sliceAtCodeUnitLimit(text, FIRST_WORDS_CHARS)
  const space = cut.lastIndexOf(' ')
  return `${(space > FIRST_WORDS_CHARS / 2 ? cut.slice(0, space) : cut).trimEnd()}\u2026`
}

/** A note with the lines that belong to it. Where somebody wrote prose, a paragraph is a note. */
function notesOf(text: string): string[] {
  const notes: string[] = []
  let afterGap = true
  for (const line of text.split('\n')) {
    if (NOTE_START.test(line) || (afterGap && /^\S/.test(line)) || notes.length === 0) {
      notes.push(line)
    } else {
      notes[notes.length - 1] += `\n${line}`
    }
    afterGap = line.trim() === ''
  }
  return notes.map((note) => note.trim()).filter(Boolean)
}

/** New notes are added at the end of the file, so the end is shown whole. */
export function clipDepartmentMemory(
  text: string,
  readWith: string,
  wholeChars: number = NEWEST_DEPARTMENT_NOTES_CHARS
): string {
  if (text.length <= wholeChars) {
    return text
  }
  const notes = notesOf(text)
  let from = notes.length
  let used = 0
  while (from > 0 && (from === notes.length || used + notes[from - 1]!.length + 1 <= wholeChars)) {
    from -= 1
    used += notes[from]!.length + 1
  }
  const shown = notes.slice(from).join('\n')
  const newest =
    shown.length > MAX_ONE_NOTE_CHARS
      ? `${sliceAtCodeUnitLimit(shown, MAX_ONE_NOTE_CHARS)}\n(the first ${MAX_ONE_NOTE_CHARS} of ${shown.length} characters of this note; the rest with ${readWith})`
      : shown
  if (from === 0) {
    return newest
  }
  const unnamed = Math.max(0, from - MAX_NAMED)
  const older = notes.slice(unnamed, from).map(firstWords).join(' | ')
  return [
    `(${from} older ${from === 1 ? 'note' : 'notes'}, here only by their first words; read what your job touches with ${readWith}: ${older}${unnamed > 0 ? ` | and ${unnamed} older still` : ''})`,
    newest
  ].join('\n')
}
