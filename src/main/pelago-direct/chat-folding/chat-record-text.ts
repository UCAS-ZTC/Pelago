// The record of a chat as text to read: a matter or a turn with every message and every call as it was kept.
import { untrustedContent } from '../../../shared/quoted-text-fence'
import { neutralizeReplayFenceSpoofing, replayUntrustedLabel } from '../pelago-direct-journal-replay-units'
import { chatDay, chatTime, dayListText } from './chat-folding-text'
import { chatLedger } from './chat-ledger'
import { chatMatterFacts } from './chat-matter-facts'
import { matterOfTurn, type ChatMatter } from './chat-matters'
import { CHAT_PATH_PREFIX, isChatRecordPath } from './chat-record-path'
import { searchEntries } from './chat-search'
import { messageText, type ChatRecordItem, type ChatTurn } from './chat-turns'

/** In a whole matter a long result is shown by its beginning; the turn has all of it. */
const RESULT_IN_MATTER_CHARS = 800
const TURNS_PER_SEARCH = 12
const LINES_PER_TURN = 3
const LINE_CHARS = 220

function argumentLines(input: unknown): string[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return input === undefined || input === null ? [] : [`  ${typeof input === 'string' ? input : JSON.stringify(input)}`]
  }
  return Object.entries(input).map(
    ([key, value]) => `  ${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`
  )
}

/** As a tool, or as the command other engines type. */
function opensTheRecord(input: unknown): boolean {
  const { path, command } = input && typeof input === 'object' ? { path: '', command: '', ...input } : { path: '', command: '' }
  return (
    (typeof path === 'string' && isChatRecordPath(path)) ||
    (typeof command === 'string' && /\bdoc read\b.*--file[ =]["']?chat:/.test(command))
  )
}

function itemText({ body }: ChatRecordItem, resultChars: number): string | null {
  if (body.kind === 'message') {
    const text = messageText(body)
    return text && body.state !== 'running' ? `[${body.role === 'user' ? 'message' : 'you wrote'}]\n${text}` : null
  }
  if (body.kind !== 'tool-call') {
    return body.kind === 'status' ? `[note] ${body.text}` : null
  }
  const { output, state } = body
  if (opensTheRecord(body.input)) {
    // What was read then would stand here once more, and every search would find itself.
    return '[you looked into the record of your chats]'
  }
  const label = output?.head ? replayUntrustedLabel(body) : null
  const all = output?.head ?? ''
  const words = all.length > resultChars + 100 ? all.slice(0, resultChars) : all
  return [
    `[you called ${body.name}]`,
    ...argumentLines(body.input),
    `[result: ${state}]`,
    ...(words ? [label ? untrustedContent(label, neutralizeReplayFenceSpoofing(words)) : words] : []),
    ...(words.length < all.length ? [`(${all.length - words.length} more characters of this result: open the turn)`] : []),
    ...(output?.truncated ? [`(The record kept the beginning and the end of ${output.byteLength} bytes.)`] : [])
  ].join('\n')
}

export function turnRecordText(turn: ChatTurn, resultChars = Number.POSITIVE_INFINITY): string {
  return [
    `=== T${turn.number} \u00b7 ${chatDay(turn.startedAt)} ${chatTime(turn.startedAt)} ===`,
    ...turn.items.flatMap((item) => itemText(item, resultChars) ?? [])
  ].join('\n')
}

export const matterRecordText = ({ number, title, turns }: ChatMatter, path = ''): string =>
  [
    `M${number} \u00b7 ${title}\nEvery message and every call; long results by their beginning. In full, turn by turn: ${turns
      .map((turn) => `${CHAT_PATH_PREFIX}${path}T${turn.number}`)
      .join(', ')}`,
    ...turns.map((turn) => turnRecordText(turn, RESULT_IN_MATTER_CHARS))
  ].join('\n\n')

export type ChatRecord = {
  /** How its matters are named in a path: nothing for this chat, `<chat id>/` for another. */
  path: string
  title: string | null
  turns: readonly ChatTurn[]
  matters: readonly ChatMatter[]
}

/** All matters of a chat, or those with a turn on the days asked for. */
export function matterListText(record: ChatRecord, days?: { from: string; to: string }): string {
  const ledger = chatLedger(record.turns)
  const wanted = record.matters.filter(({ turns }) =>
    !days || turns.some(({ startedAt }) => chatDay(startedAt) >= days.from && chatDay(startedAt) <= days.to)
  )
  if (wanted.length === 0) {
    return `No matter of this chat lies there. The path ${CHAT_PATH_PREFIX}${record.path}list shows all ${record.matters.length}.`
  }
  const isOpen = (matter: ChatMatter): boolean => chatMatterFacts(matter, ledger).open.length > 0
  return [
    `${wanted.length} of ${record.matters.length} matters of ${record.title ? `the chat "${record.title}"` : 'this chat'}. The path ${CHAT_PATH_PREFIX}${record.path}M<number> opens one.`,
    dayListText(wanted, (matter) => (isOpen(matter) ? ' (not finished)' : ''))
  ].join('\n')
}

/** One matter (`M12`) or one turn (`T14`); null when the chat has no such number. */
export function recordPartText(record: ChatRecord, kind: 'M' | 'T', number: number): string | null {
  const matter = matterOfTurn(record.matters, number)
  if (!matter) {
    return null
  }
  const turn = matter.turns.find((entry) => entry.number === number)!
  return kind === 'M' ? matterRecordText(matter, record.path) : turnRecordText(turn)
}

export function searchRecordText(query: string, records: readonly ChatRecord[]): string {
  const entries = records.flatMap((record) =>
    record.matters.flatMap((matter) =>
      matter.turns.map((turn) => ({ record, matter, turn, text: turnRecordText(turn) }))
    )
  )
  const hits = searchEntries(query, entries, ({ text, matter }) => `${matter.title}\n${text}`)
  if (hits.length === 0) {
    return `Nothing in the record holds any of these words: ${query}. Try others, or the path ${CHAT_PATH_PREFIX}list for all matters.`
  }
  const shown = hits.slice(0, TURNS_PER_SEARCH).map(({ entry: { record, matter, turn, text }, terms }) => {
    const lines = text
      .split('\n')
      .map((line, index) => ({ line, at: index + 1, found: terms.filter((term) => line.toLowerCase().includes(term)) }))
      .filter(({ found }) => found.length > 0)
      .toSorted((a, b) => b.found.length - a.found.length || a.at - b.at)
      .slice(0, LINES_PER_TURN)
      .toSorted((a, b) => a.at - b.at)
      .map(({ line, at, found }) => {
        const start = Math.max(0, line.toLowerCase().indexOf(found[0]!) - 60)
        const part = line.slice(start, start + LINE_CHARS).trim()
        return `  line ${at}: ${start > 0 ? '\u2026' : ''}${neutralizeReplayFenceSpoofing(part)}${start + LINE_CHARS < line.length ? '\u2026' : ''}`
      })
    return [
      `${CHAT_PATH_PREFIX}${record.path}T${turn.number} \u00b7 ${chatDay(turn.startedAt)} \u00b7 in M${matter.number} "${matter.title}"${record.title ? ` \u00b7 chat "${record.title}"` : ''}`,
      ...lines
    ].join('\n')
  })
  const more = hits.length - shown.length
  return [
    `Found in ${hits.length} turn${hits.length === 1 ? '' : 's'}, best first${more > 0 ? ` (${more} more not shown; use more exact words)` : ''}. Open one by its path, from a line on with the start line:`,
    ...shown
  ].join('\n\n')
}
