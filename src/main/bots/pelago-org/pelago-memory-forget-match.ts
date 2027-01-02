// Which line of a MEMORY.md a request to forget means. One rule for the company's memory and every department's: the
// whole fact wins; a part of it counts when it fits exactly one fact; when it fits several, nothing is forgotten.
import { type BotMemoryFact, parseBotMemoryFacts } from '../../../shared/bot-memory-lines'
import { InvalidArgumentError } from '../../runtime/rpc/core'

export const MIN_PART_CHARS = 2
const MAX_LISTED_FACTS = 10

export type FoundMemoryFact = BotMemoryFact & {
  /** The line as it stands in the file, with its date and source, without its bullet. */
  raw: string
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

function factsOf(memory: string): FoundMemoryFact[] {
  const lines = memory.split(/\r?\n/)
  return parseBotMemoryFacts(memory).map((fact) => ({ ...fact, raw: lines[fact.line]!.trim().replace(/^[-*]\s+/, '') }))
}

/** The asked words as a fact may state them: as given, and without bullet, date and source. */
function readingsOf(asked: string): string[] {
  const words = oneLine(asked).replace(/^[-*]\s+/, '')
  const parsed = parseBotMemoryFacts(`- ${words}`)[0]
  return [...new Set([words, ...(parsed ? [oneLine(parsed.text)] : [])])].filter(Boolean)
}

/** The fact that says exactly this, whatever its date and source. All an approved request may forget. */
export function exactMemoryFact(memory: string, asked: string): FoundMemoryFact | null {
  const facts = factsOf(memory)
  for (const reading of readingsOf(asked)) {
    const found = facts.find((fact) => oneLine(fact.text) === reading)
    if (found) {
      return found
    }
  }
  return null
}

/** Null when no line says it. Refuses what could mean several or is too short to tell, and says what to send instead. */
export function memoryFactToForget(memory: string, asked: string, place: string): FoundMemoryFact | null {
  const exact = exactMemoryFact(memory, asked)
  if (exact) {
    return exact
  }
  const readings = readingsOf(asked)
    .map((reading) => reading.toLowerCase())
    .filter((reading) => [...reading].length >= MIN_PART_CHARS)
  if (readings.length === 0) {
    throw new InvalidArgumentError(
      `"${oneLine(asked)}" is too short to say which fact in ${place} is meant. Nothing was forgotten. Give at least ${MIN_PART_CHARS} characters, or the whole fact.`
    )
  }
  // Two lines with the same words are one fact.
  const factByWords = new Map(factsOf(memory).map((fact) => [oneLine(fact.text), fact]))
  const fittingBy = (fits: (text: string, reading: string) => boolean): FoundMemoryFact[] =>
    [...factByWords]
      .filter(([text]) => readings.some((reading) => fits(text.toLowerCase(), reading)))
      .map(([, fact]) => fact)
  const whole = fittingBy((text, reading) => text === reading)
  const fitting = whole.length === 1 ? whole : fittingBy((text, reading) => text.includes(reading))
  if (fitting.length <= 1) {
    return fitting[0] ?? null
  }
  const listed = fitting.slice(0, MAX_LISTED_FACTS).map(({ raw }) => `- ${raw}`)
  const more = fitting.length - listed.length
  throw new InvalidArgumentError(
    [
      `"${oneLine(asked)}" fits ${fitting.length} facts in ${place}. Nothing was forgotten. Name one of them in full:`,
      ...listed,
      ...(more > 0 ? [`... and ${more} more`] : [])
    ].join('\n')
  )
}
