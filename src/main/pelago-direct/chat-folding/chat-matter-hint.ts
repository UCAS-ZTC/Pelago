// Says it in the same breath when a new message is about a matter that is only there as an overview. Without being told,
// models answer from what they see; told which matter it is, opening it is the next step.
import { getRuntimePathBasename } from '../../../shared/file-access/cross-platform-path'
import { safeWords } from './chat-folding-text'
import { chatMatterFacts } from './chat-matter-facts'
import { chatLedger, idsIn, type ChatLedger } from './chat-ledger'
import { matterOfTurn, type ChatMatter } from './chat-matters'
import { matterRecordText } from './chat-record-text'
import { searchEntries } from './chat-search'
import type { ChatTurn } from './chat-turns'

const MIN_NAME_CHARS = 4
/** A longer message says enough by itself, and shares some word with everything. */
const SHORT_MESSAGE_CHARS = 200
const MIN_TERMS = 2
/** So much of what the message names, in rare words, has to lie in one matter, and clearly more than in the next. */
const CLEAR_SHARE = 0.5
const CLEAR_LEAD = 1.4
const MADE_BY_PELAGO_RE = /^\[Pelago |^\u2500{2,} From: /
const HANDED_IN_WITH_AN_ORDER_RE = /[\\/]received[\\/]/

/** What a matter goes by: its title and the files that came out of it. */
function namesOf(matter: ChatMatter, ledger: ChatLedger): string[] {
  const made = chatMatterFacts(matter, ledger).files.filter((file) => !HANDED_IN_WITH_AN_ORDER_RE.test(file))
  return [matter.title, ...made.flatMap((file) => {
    const name = getRuntimePathBasename(file)
    return [name, name.replace(/\.[a-z0-9]{1,8}$/i, '')]
  })].filter((name) => name.length >= MIN_NAME_CHARS).map((name) => name.toLowerCase())
}

/** The folded matters a message plainly speaks of, at most three; none when the recent turns fit it as well. A wrong
 *  hint costs a needless look each time, so a name that two matters share names neither. */
export function mattersSpokenOf(
  message: string,
  turns: readonly ChatTurn[],
  matters: readonly ChatMatter[],
  foldedTurns: number
): ChatMatter[] {
  const recent = new Set(turns.slice(foldedTurns).map(({ number }) => number))
  const isFolded = (matter: ChatMatter): boolean => !matter.turns.some(({ number }) => recent.has(number))
  const ledger = chatLedger(turns)
  if (MADE_BY_PELAGO_RE.test(message)) {
    // It names its task by number; anything else in it is about that task.
    const ids = new Set(idsIn(message.split('\n')[0]!))
    return matters.filter(
      (matter) => isFolded(matter) && chatMatterFacts(matter, ledger).tasks.some(({ id }) => ids.has(id))
    )
  }
  const numbered = [...message.matchAll(/\bM(\d{1,7})\b/g)].flatMap(
    ([, number]) => matterOfTurn(matters, Number(number)) ?? []
  )
  const text = message.toLowerCase()
  const known = matters.map((matter) => ({ matter, names: new Set(namesOf(matter, ledger)) }))
  const named = known
    .filter(({ matter, names }) =>
      [...names].some(
        (name) => text.includes(name) && known.every((other) => other.matter === matter || !other.names.has(name))
      )
    )
    .map(({ matter }) => matter)
  const spoken = [...new Set([...numbered, ...named])]
  if (spoken.length > 0 || message.length > SHORT_MESSAGE_CHARS) {
    return spoken.filter(isFolded).slice(-3)
  }
  const [first, second] = searchEntries(message, matters, (matter) => matterRecordText(matter))
  return first &&
    first.terms.length >= MIN_TERMS &&
    first.share >= CLEAR_SHARE &&
    first.share >= CLEAR_LEAD * (second?.share ?? 0) &&
    isFolded(first.entry)
    ? [first.entry]
    : []
}

export function matterHintText(matters: readonly ChatMatter[]): string | null {
  return matters.length === 0
    ? null
    : `[Pelago: the message below seems to be about ${matters
        .map(({ number, title }) => `M${number} "${safeWords(title)}"`)
        .join(' and ')}, of which you see only an overview. Open it before you answer or act: ${matters
        .map(({ number }) => `read_file(path="chat:M${number}")`)
        .join(', ')}]`
}
