// The earlier part of a chat as the model gets it: folded by time (now, earlier, long ago) and by content (matters).
// A pure function of the record. It walks through the turns and finds the moments at which a fold paid; the text made
// at the last of them stays as it is until the next one, so that the provider's cache of it stays good.
import { estimateTextTokens } from '../pelago-direct-context-budget'
import {
  briefOutlineText,
  CHAT_FOLD_END,
  CHAT_FOLD_INTRO,
  chatDay,
  dayListText,
  outlineText,
  openLineText,
  overviewText,
  safeWords,
  weekListText
} from './chat-folding-text'
import { chatLedger, type ChatLedger } from './chat-ledger'
import { chatMatterFacts, type ChatMatterFacts } from './chat-matter-facts'
import { chatMatters, type ChatMatter } from './chat-matters'
import { ownerWords, type ChatTurn } from './chat-turns'
import { lastingWishes, mannerOf, saidWithoutOrder, savedToNotes } from './chat-wishes'

/** This much of the newest turns stays as it is, and always the last one. */
const RECENT_TOKENS = 4_000
/** After such a rest the providers have let go of their cache: what is sent next is paid in full in any case. */
const REST_MS = 5 * 60_000
const WORTH_IT_AFTER_REST = 1_500
/** Without a rest a fold is paid back from cached tokens, at about a tenth of the price. It has to save at least this
 *  much, and as much as is sent anew: paid back within nine calls at worst. */
const WORTH_IT_AT_WORK = 8_000
/** What folding leaves of a text, as measured on the chats of the test companies (2027-01-02): a quarter at most. */
const LEFT_OF_FOLDED = 0.25
const DAY_MS = 24 * 60 * 60_000
const OVERVIEW_DAYS = 7
const DAY_LIST_DAYS = 14
/** Room for the folded part within what the history may take, far above what a chat normally needs. */
const ROOM_SHARE = 0.4

export type ChatFold = {
  text: string
  tokens: number
  /** So many of the turns are in `text`; the others follow in full. */
  foldedTurns: number
  matters: ChatMatter[]
}

/** The newest outlines and overviews up to about this much; what is older is shown one step coarser. */
const OUTLINE_TOKENS = 8_000
const OVERVIEW_TOKENS = 8_000

/** 0 as meant; 1 without outlines; 2 also with fewer overviews. Only where the whole would not fit. */
type Coarseness = 0 | 1 | 2

type FoldedMatter = { matter: ChatMatter; folded: ChatTurn[]; facts: ChatMatterFacts; goesOn: boolean }

/** Takes from the newest backwards while there is room; the last one always. */
function newestWithin<T>(entries: readonly T[], room: number, textOf: (entry: T) => string): Set<T> {
  const taken = new Set<T>()
  let used = 0
  for (const entry of entries.toReversed()) {
    used += estimateTextTokens(textOf(entry))
    if (used > room && taken.size > 0) {
      break
    }
    taken.add(entry)
  }
  return taken
}

function foldText(input: {
  matters: readonly ChatMatter[]
  ledger: ChatLedger
  foldedThrough: number
  asOf: number
  coarseness: Coarseness
}): string {
  const { ledger, asOf, coarseness } = input
  const ageOf = ({ turns }: ChatMatter): number => asOf - turns.at(-1)!.endedAt
  const all = input.matters.flatMap((matter): FoldedMatter[] => {
    const folded = matter.turns.filter(({ number }) => number <= input.foldedThrough)
    return folded.length > 0
      ? [{ matter, folded, facts: chatMatterFacts(matter, ledger), goesOn: folded.length < matter.turns.length }]
      : []
  })
  const isAtHand = ({ matter, facts, goesOn }: FoldedMatter): boolean =>
    coarseness === 0 && (goesOn || (facts.open.length > 0 && ageOf(matter) < DAY_MS))
  const outlines = all
    .filter(isAtHand)
    .flatMap(({ matter, folded }) => folded.map((turn) => ({ matter, turn })))
    .toSorted((a, b) => a.turn.number - b.turn.number)
    .map(({ matter, turn }) => ({ at: turn.number, matter, turn, text: outlineText(matter, turn, turn === matter.turns[0]) }))
  const nearOutlines = newestWithin(outlines, OUTLINE_TOKENS, ({ text }) => text)
  const overviews = all
    .filter((entry) => !isAtHand(entry))
    .map((entry) => {
      const { matter, folded, facts, goesOn } = entry
      // Its newest turns follow in full; the overview speaks of the folded ones only.
      const part = goesOn ? { ...matter, turns: folded } : matter
      return {
        ...entry,
        at: folded.at(-1)!.number,
        text: overviewText(part, goesOn ? { ...chatMatterFacts(part, ledger), open: facts.open } : facts)
      }
    })
    .toSorted((a, b) => a.at - b.at)
  const isDone = ({ facts, goesOn }: FoldedMatter): boolean => facts.open.length === 0 && !goesOn
  const near = newestWithin(
    overviews.filter((entry) => isDone(entry) && ageOf(entry.matter) <= OVERVIEW_DAYS * DAY_MS),
    coarseness === 2 ? OVERVIEW_TOKENS / 4 : OVERVIEW_TOKENS,
    ({ text }) => text
  )
  const isOldAndOpen = (entry: FoldedMatter): boolean =>
    entry.facts.open.length > 0 && !entry.goesOn && ageOf(entry.matter) > DAY_LIST_DAYS * DAY_MS
  const oldAndOpen = overviews.filter(isOldAndOpen)
  const shown = overviews.filter((entry) => (isDone(entry) ? near.has(entry) : !isOldAndOpen(entry)))
  const listed = overviews.filter((entry) => isDone(entry) && !near.has(entry)).map(({ matter }) => matter)
  const days = listed.filter((matter) => ageOf(matter) <= DAY_LIST_DAYS * DAY_MS)
  const weeks = listed.filter((matter) => ageOf(matter) > DAY_LIST_DAYS * DAY_MS)
  // An outline that is near says every word itself.
  const wordsFor = new Set(outlines.filter((entry) => nearOutlines.has(entry)).map(({ turn }) => turn))
  const gone = all
    .flatMap(({ matter, folded }) => folded.filter((turn) => !wordsFor.has(turn)).map((turn) => ({ matter, turn })))
    .toSorted((a, b) => a.turn.number - b.turn.number)
  const quoted = (words: string, { matter, turn }: (typeof gone)[number]): string =>
    `- ${chatDay(turn.startedAt)}, M${matter.number}: "${safeWords(words)}"`
  const wishes = gone.flatMap((entry) => lastingWishes(ownerWords(entry.turn.opener) ?? '').map((wish) => quoted(wish, entry)))
  const isListed = new Set(listed)
  // An overview shows its words itself; what the employee wrote into its notes it has in every call.
  const statements = gone
    .filter(({ matter, turn }) => isListed.has(matter) && !savedToNotes(turn))
    .flatMap((entry) => {
      const words = saidWithoutOrder(entry.turn)
      return words && lastingWishes(words).length === 0 ? [quoted(words, entry)] : []
    })
  const noteOn = ({ turns }: ChatMatter): string => {
    const manner = mannerOf(turns.filter((turn) => saidWithoutOrder(turn) === null)).filter((words) => lastingWishes(words).length === 0)
    return manner.length > 0 ? ` (said then: ${manner.map((words) => `"${safeWords(words)}"`).join(' ')})` : ''
  }
  const entries = [
    ...shown,
    ...outlines.map((entry) =>
      nearOutlines.has(entry) ? entry : { ...entry, text: briefOutlineText(entry.matter, entry.turn) }
    )
  ]
  return [
    CHAT_FOLD_INTRO,
    ...(wishes.length > 0
      ? [`# Wishes that last and corrections, word for word; they still hold unless a later one says otherwise\n${wishes.join('\n')}`]
      : []),
    ...(statements.length > 0
      ? [`# Said without asking for work, and not in your notes; keep to it where it still fits\n${statements.join('\n')}`]
      : []),
    ...(weeks.length > 0
      ? [`# Long ago, by week: settled matters, titles only; read_file(path="chat:M<number>") opens one\n${weekListText(weeks, noteOn)}`]
      : []),
    ...(days.length > 0
      ? [`# Before, by day: settled matters, titles only; read_file(path="chat:M<number>") opens one\n${dayListText(days, noteOn)}`]
      : []),
    ...(oldAndOpen.length > 0
      ? [
          `# Not finished, from long ago; settle it or ask whether it is still wanted\n${oldAndOpen
            .map(({ matter, facts }) => openLineText(matter, facts))
            .join('\n')}`
        ]
      : []),
    ...entries.toSorted((a, b) => a.at - b.at).map(({ text }) => text),
    CHAT_FOLD_END
  ].join('\n\n')
}

/**
 * The fold that stands at the start of a turn, or null while the chat is best sent as it is.
 * `tokensOf` is what a turn costs in full, `room` what the whole history may take.
 */
export function foldChat(input: {
  turns: readonly ChatTurn[]
  tokensOf: (turn: ChatTurn) => number
  room: number
  now: number
  /** Nobody has any of it in a cache: another program begins here. */
  startsAfresh?: boolean
}): ChatFold | null {
  const { turns, now } = input
  const until = [0]
  for (const turn of turns) {
    until.push(until.at(-1)! + input.tokensOf(turn))
  }
  const sum = (from: number, to: number): number => until[to]! - until[from]!
  let found: { through: number; next: number; asOf: number } | null = null
  for (let next = 2; next <= turns.length; next += 1) {
    const asOf = turns[next]?.startedAt ?? now
    let through = next - 1
    while (through > 0 && sum(through, next) < RECENT_TOKENS) {
      through -= 1
    }
    const already: number = found?.through ?? 0
    if (through <= already) {
      continue
    }
    const rested = asOf - turns[next - 1]!.endedAt >= REST_MS || (input.startsAfresh === true && next === turns.length)
    const saved = sum(already, through) * (1 - LEFT_OF_FOLDED)
    const foldText = Math.min(OUTLINE_TOKENS + OVERVIEW_TOKENS, sum(0, through) * LEFT_OF_FOLDED)
    if (rested ? saved >= WORTH_IT_AFTER_REST : saved >= WORTH_IT_AT_WORK && saved >= foldText + sum(through, next)) {
      found = { through, next, asOf }
    }
  }
  if (!found) {
    return null
  }
  const fold = makeFold(turns.slice(0, found.next), chatMatters(turns), found.through, found.asOf, input.room * ROOM_SHARE)
  // Plain talk hardly gets shorter; then it is better read as it was said.
  return sum(0, found.through) - fold.tokens >= WORTH_IT_AFTER_REST ? fold : null
}

function makeFold(
  turns: readonly ChatTurn[],
  allMatters: readonly ChatMatter[],
  through: number,
  asOf: number,
  room: number
): ChatFold {
  const until = turns.at(-1)!.number
  const matters = allMatters.flatMap((matter) => {
    const known = matter.turns.filter(({ number }) => number <= until)
    return known.length > 0 ? [{ ...matter, turns: known }] : []
  })
  const ledger = chatLedger(turns)
  let text = ''
  let tokens = 0
  for (const coarseness of [0, 1, 2] as const) {
    text = foldText({ matters, ledger, foldedThrough: turns[through - 1]!.number, asOf, coarseness })
    tokens = estimateTextTokens(text)
    if (tokens <= room) {
      break
    }
  }
  return { text, tokens, foldedTurns: through, matters }
}
