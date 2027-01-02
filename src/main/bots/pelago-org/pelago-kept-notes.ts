// What the company keeps on a few words: its own memory, its topic files and the memories of the departments an employee
// may read. Used where an employee is about to ask somebody, or has looked for something in the files without finding it.
import type { Bot } from '../../../shared/bot-types'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { redactSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import { fenceQuotedText, inlineUntrusted } from '../../../shared/quoted-text-fence'
import { askedWords } from '../../../shared/text/asked-words'
import { containsCjk, matchesSharedMemoryLine } from '../../../shared/text/cjk-tokenizer'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { normalizeBotOrg } from '../../../shared/ztc-bots/pelago-org-tree'
import { ztcBotSharedMemoryEnabled } from '../../../shared/ztc-bots/ztc-shared-bot-contract'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { BOT_ORCA_CLI } from '../bot-cli-command'
import { collectAuthorizedDepartmentsForDeliverables } from '../pelago-shared-deliverables'
import { callsPelagoTools } from '../ztc-shared/pelago-calls-tools'
import { readZtcSharedRawFiles } from '../ztc-shared/ztc-shared-bot-store'
import { buildZtcSharedPreambleParts } from '../ztc-shared/ztc-shared-topics-preamble'
import { readPelagoDepartmentMemory } from './pelago-department-memory'

/** The end of its own department's memory stands in an employee's chat; see `clipDepartmentMemory`. */
const OWN_NOTES_IN_CHAT_CHARS = 4_000
const MAX_NOTES = 5
/** One note is a line or two; a page written into one line is shown by its beginning. */
const MAX_NOTE_CHARS = 800

/** The departments whose memory it may read, as the search over departments has it: the chief all of them. */
export function departmentsOpenTo(
  bot: Bot,
  departments: readonly PelagoDepartmentRecord[]
): readonly PelagoDepartmentRecord[] {
  return normalizeBotOrg(bot).role === 'chief'
    ? departments
    : collectAuthorizedDepartmentsForDeliverables(bot, departments)
}

export type NotesReader = {
  bot: Bot
  bots: readonly Bot[]
  departments: readonly PelagoDepartmentRecord[]
}

export type KeptNote = {
  /** "memory of Sales", "company memory". */
  place: string
  head: string | null
  text: string
  /** It stands in this employee's instructions already. */
  isInChat: boolean
}

async function readKeptNotes(reader: NotesReader): Promise<KeptNote[]> {
  const { bot, bots, departments } = reader
  const ownId =
    normalizeBotOrg(bot).departmentId ?? departments.find((dept) => dept.headBotId === bot.id)?.deptId
  const notes: KeptNote[] = []
  const add = (place: string, head: string | null, text: string, inChat: string): void => {
    for (const line of new Set(text.split(/\r?\n/).map((raw) => raw.trim()))) {
      if (line && !line.startsWith('#') && !line.startsWith('<!--')) {
        notes.push({ place, head, text: line, isInChat: inChat.includes(line) })
      }
    }
  }
  for (const dept of departmentsOpenTo(bot, departments)) {
    const text = (await readPelagoDepartmentMemory(dept.deptId).catch(() => '')).trim()
    const head = bots.find((one) => one.id === dept.headBotId && one.id !== bot.id)?.name ?? null
    add(`memory of ${dept.name}`, head, text, dept.deptId === ownId ? text.slice(-OWN_NOTES_IN_CHAT_CHARS) : '')
  }
  if (ztcBotSharedMemoryEnabled(bot)) {
    const files = await readZtcSharedRawFiles().catch(() => null)
    const inChat = buildZtcSharedPreambleParts(files, bot).sharedMemorySection ?? ''
    add('company memory', null, files?.memory ?? '', inChat)
    for (const topic of files?.topics ?? []) {
      add(`company memory/${topic.name}`, null, topic.content ?? '', inChat)
    }
  }
  return notes
}

/** The same test of a line as in every search of these memories; a Latin word must stand there as a word of its own. */
const holds = (line: string, word: string): boolean =>
  matchesSharedMemoryLine(line, word) &&
  (containsCjk(word) ||
    line.toLowerCase().split(/[^\p{L}\p{N}]+/u).some((one) => one === word || one === `${word}s` || `${one}s` === word))

function bestNotes(notes: readonly KeptNote[], words: readonly string[], least: number): KeptNote[] {
  const ranked = notes
    .map((note) => ({ note, hits: words.filter((word) => holds(note.text, word)).length }))
    .filter(({ hits }) => hits >= least)
    .toSorted((a, b) => b.hits - a.hits)
  return ranked.map(({ note }) => note)
}

/** Notes that hold at least one of the words, the best first. */
export async function notesOnWords(
  reader: NotesReader,
  words: readonly string[]
): Promise<KeptNote[]> {
  return words.length > 0 ? bestNotes(await readKeptNotes(reader), words, 1) : []
}

/** Notes that plainly fit a question: one word in common is chance, two are a subject. */
export async function notesOnQuestion(reader: NotesReader, question: string): Promise<KeptNote[]> {
  const words = askedWords(question)
  return words.length > 1 ? bestNotes(await readKeptNotes(reader), words, 2) : []
}

const shownInChat = new BoundedMap<string, Set<string>>({ maxEntries: 500 })

/** A chat is pointed to a note once: what it still asks after that, the note did not answer. */
export function notesNewToChat(sessionId: string, notes: readonly KeptNote[]): KeptNote[] {
  const shown = shownInChat.get(sessionId)
  return notes.filter((note) => !note.isInChat && !shown?.has(note.text))
}

export function noteShownToChat(sessionId: string, texts: readonly string[]): void {
  const shown = shownInChat.get(sessionId) ?? new Set<string>()
  for (const text of texts) {
    shown.add(text)
  }
  shownInChat.set(sessionId, shown)
}

export function forgetShownNotesForTests(): void {
  shownInChat.clear()
}

/** How this chat looks further into what the company keeps. */
export function notesSearchWay(agent: string, sessionId?: string | null): string {
  return callsPelagoTools(agent, sessionId ?? undefined)
    ? '`shared_memory_read` with a `query`'
    : `\`${BOT_ORCA_CLI} bot shared-memory search --departments --query "<words>"\``
}

/** The notes as quoted data, each with the place it stands in and who leads there. */
export function keptNotesBlock(notes: readonly KeptNote[], secrets: readonly string[], searchWay: string): string {
  const shown = notes.slice(0, MAX_NOTES)
  const lines = shown.map(({ place, head, text }) => {
    const whole = scrubDirectToolText(redactSecretLike(text), [...secrets]).replace(/^[-*+]\s+/, '')
    const words =
      whole.length > MAX_NOTE_CHARS
        ? `${sliceAtCodeUnitLimit(whole, MAX_NOTE_CHARS)}... (${whole.length - MAX_NOTE_CHARS} more characters)`
        : whole
    return `- ${inlineUntrusted(place)}${head ? ` (head: ${inlineUntrusted(head)})` : ''}: ${words}`
  })
  const more = notes.length - shown.length
  return [
    fenceQuotedText(lines.join('\n')),
    ...(more > 0 ? [`${more} more ${more === 1 ? 'note has' : 'notes have'} some of these words: ${searchWay}.`] : [])
  ].join('\n')
}
