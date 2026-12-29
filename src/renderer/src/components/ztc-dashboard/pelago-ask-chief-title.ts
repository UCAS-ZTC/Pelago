// Names a task after what the reader wrote in Home's box.
import { keptSignsAsWords } from '../../../../shared/ztc-bots/pelago-kept-sign'
import type { AskChiefStarter } from './pelago-ask-chief-starters'

const MAX_TITLE_CHARS = 54
const ENDS_IN_COLON = /[:\uFF1A]$/u

/** The first line, and the next ones too while the line only announces them ("I need: "). */
function openingWords(text: string): string {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  let words = lines[0] ?? ''
  for (const line of lines.slice(1)) {
    if (!ENDS_IN_COLON.test(words)) {
      break
    }
    words += /[\uFF1A]$/u.test(words) ? line : ` ${line}`
  }
  return words
}

/** Shortens at the end of a clause where there is one, never inside a Latin word or at a colon. */
function shorten(words: string, limit: number): string {
  const chars = Array.from(words)
  if (chars.length <= limit) {
    return words
  }
  const clause = /^[^\u3002\uFF1B;\uFF08(]{8,}(?=[\u3002\uFF1B;\uFF08(])/u.exec(words)?.[0].trim()
  if (clause && Array.from(clause).length <= limit && !ENDS_IN_COLON.test(clause)) {
    return clause
  }
  const slice = chars
    .slice(0, limit - 1)
    .join('')
    .trimEnd()
  const wholeWords = /[A-Za-z0-9]$/.test(slice)
    ? slice.replace(/\s+[A-Za-z0-9_-]{1,12}$/, '').trimEnd() || slice
    : slice
  return `${wholeWords.replace(/[\s:\uFF1A]+$/u, '')}\u2026`
}

/** Derives a short title that tells which matter it is; one of our own opening sentences becomes a short kind. */
export function deriveAskChiefDirectiveTitle(
  text: string,
  starters: readonly AskChiefStarter[]
): string {
  const trimmed = keptSignsAsWords(text).trim()
  const starter = starters.find((entry) => trimmed.startsWith(entry.prompt.trim()))
  if (!starter) {
    return shorten(openingWords(trimmed), MAX_TITLE_CHARS)
  }
  const matter = openingWords(trimmed.slice(starter.prompt.trim().length))
  if (!matter) {
    return starter.label
  }
  const room = MAX_TITLE_CHARS - Array.from(starter.titleLead).length
  return `${starter.titleLead}${shorten(matter, room)}`
}
