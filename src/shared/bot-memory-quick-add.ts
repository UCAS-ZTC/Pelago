// An owner's Quick add, as Settings and the phone make it.

import {
  addBotMemoryFact,
  type BotMemoryChange,
  botMemoryChange,
  isEmptyBotMemoryChange,
  parseBotMemoryFacts
} from './bot-memory-lines'

/** Why a Quick add with no fact's words in it was refused. */
export const BOT_MEMORY_NO_FACT = 'bot_memory_no_fact'

/** Whether `text` has a fact's words once written as Quick add writes it: not blank, and not only a
 *  bullet or separator ("-", ":", "–"), which would leave a fact Forget can't find. */
export function botMemoryFactHasWords(text: string): boolean {
  // Any date reads the same: the line is "- <date> <text>".
  const written = addBotMemoryFact('', text, '2000-01-01')
  return text.trim() !== '' && Boolean(parseBotMemoryFacts(written)[0]?.text)
}

/** A fact as an employee may write it, already looking like a line of the file: the line gets its own bullet
 *  and today's date, so those are not written twice. Another day's date says something, and stays. */
export function factWithoutLineStart(fact: string, date: string): string {
  const words = fact.trim().replace(/^[-*]\s+/, '')
  const start = /^\[?(\d{4}-\d{2}-\d{2})\]?(?:\s*[:\u2013\u2014\uff1a-]\s*|\s+)(?=\S)/.exec(words)
  return start?.[1] === date ? words.slice(start[0].length) : words
}

/** What an owner's Quick add of `fact` asks of MEMORY.md (`file`): the new line, and whether the
 *  file already states the fact (`stated`), when it asks nothing. Throws when the add has no
 *  words (BOT_MEMORY_NO_FACT) or would save nothing. */
export function quickAddBotMemoryChange(
  file: string,
  fact: string,
  date: string
): { change: BotMemoryChange; stated: boolean } {
  if (!botMemoryFactHasWords(fact)) {
    throw new Error(BOT_MEMORY_NO_FACT)
  }
  const next = addBotMemoryFact(file, factWithoutLineStart(fact, date), date)
  if (next === file) {
    return { change: { added: [], removed: [] }, stated: true }
  }
  const added = botMemoryChange(file, next)
  // Any other add that adds nothing would say it saved a fact it dropped.
  if (isEmptyBotMemoryChange(added)) {
    throw new Error('Could not add that to MEMORY.md; nothing was saved.')
  }
  return { change: added, stated: false }
}
