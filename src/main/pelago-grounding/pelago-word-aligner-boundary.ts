// Boundary & numeric-unit attachment guards for Pelago deterministic WordAligner.
import { hasNegationIntegrity, isAccountingNegativeParen } from './pelago-grounding-tokenizer'

const CLAUSE_BREAK_RE = /[\u3002\uff01\uff1f!?.;\uff1b\n,\uff0c\uff1a:()\uff08\uff09[\]]|\b(?:and|but|while|whereas)\b/gi
const MAX_LEADING_NEGATION_LOOKBACK = 20

/** Rejects matches that slice off an immediately preceding negation marker in the same clause. */
export function hasCleanLeadingNegationBoundary(
  source: string,
  start: number,
  end: number,
  claimText: string
): boolean {
  if (start <= 0) {
    return true
  }
  const rawPrefix = source.slice(Math.max(0, start - MAX_LEADING_NEGATION_LOOKBACK), start)
  let cutPos = 0
  CLAUSE_BREAK_RE.lastIndex = 0
  for (const match of rawPrefix.matchAll(CLAUSE_BREAK_RE)) {
    cutPos = (match.index ?? 0) + match[0].length
  }
  const clausePrefix = rawPrefix.slice(cutPos)
  if (!clausePrefix.trim()) {
    return true
  }
  return hasNegationIntegrity(claimText, `${clausePrefix}${source.slice(start, end)}`)
}

const ASCII_WORD_CHAR = /^[A-Za-z0-9\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]$/
const DIGIT_CHAR = /^[0-9\uFF10-\uFF19]$/
const SIGN_CHAR = /^[-\u2212\uff0d]$/
const CURRENCY_CHAR = /^[$\u00a5\u20ac\u00a3\uFF04\uFFE5]$/
const OPEN_PAREN_CHAR = /^[(\uff08]$/
const CLOSE_PAREN_CHAR = /^[)\uff09]$/

// Immediate trailing magnitude/percentage unit attached to a number in source.
const TRAILING_ATTACHED_UNIT_RE =
  /^[ \t]*(?:[%\u2030\uFF05]|(?:\u4ebf|\u4e07|\u5343|trillion|billion|million|thousand)(?![A-Za-z0-9]))/i
const LEADING_ATTACHED_CURRENCY_RE = /[$\u00a5\u20ac\u00a3\uFF04\uFFE5][ \t]*$/

/** Rejects matches that slice off an immediately attached magnitude/percentage unit or leading currency symbol. */
export function hasCleanNumericUnitBoundary(
  source: string,
  start: number,
  end: number
): boolean {
  if (start < 0 || end <= start || end > source.length) {
    return false
  }
  const first = source[start] ?? ''
  const last = source[end - 1] ?? ''
  if (DIGIT_CHAR.test(last) && end < source.length) {
    const tail = source.slice(end, Math.min(source.length, end + 16))
    if (TRAILING_ATTACHED_UNIT_RE.test(tail)) {
      return false
    }
  }
  if (DIGIT_CHAR.test(first) && start > 0) {
    const head = source.slice(Math.max(0, start - 4), start)
    if (LEADING_ATTACHED_CURRENCY_RE.test(head)) {
      return false
    }
  }
  if (
    CURRENCY_CHAR.test(first) &&
    start > 0 &&
    SIGN_CHAR.test(source[start - 1] ?? '') &&
    (start < 2 || !ASCII_WORD_CHAR.test(source[start - 2] ?? ''))
  ) {
    return false
  }
  return true
}

export function isCleanRawSubstringBoundary(source: string, start: number, end: number): boolean {
  const first = source[start] ?? ''
  const last = source[end - 1] ?? ''
  const prev = start > 0 ? (source[start - 1] ?? '') : ''
  const next = end < source.length ? (source[end] ?? '') : ''

  if ((DIGIT_CHAR.test(first) || CURRENCY_CHAR.test(first)) && prev && next) {
    const openIdx = OPEN_PAREN_CHAR.test(prev)
      ? start - 1
      : DIGIT_CHAR.test(first) &&
          CURRENCY_CHAR.test(prev) &&
          start >= 2 &&
          OPEN_PAREN_CHAR.test(source[start - 2] ?? '')
        ? start - 2
        : -1
    const closeIdx = CLOSE_PAREN_CHAR.test(next) ? end : -1
    if (
      openIdx !== -1 &&
      closeIdx !== -1 &&
      isAccountingNegativeParen(source.slice(openIdx, closeIdx + 1))
    ) {
      return false
    }
  }

  if (ASCII_WORD_CHAR.test(first) && prev) {
    if (ASCII_WORD_CHAR.test(prev)) {
      return false
    }
    // Reject matching `"18.5"` inside `"-18.5"` or `".5"` inside `"1.5"`.
    if (DIGIT_CHAR.test(first)) {
      if (SIGN_CHAR.test(prev) && (start < 2 || !ASCII_WORD_CHAR.test(source[start - 2] ?? ''))) {
        return false
      }
      if (
        (prev === '.' || prev === '\uFF0E') &&
        start >= 2 &&
        DIGIT_CHAR.test(source[start - 2] ?? '')
      ) {
        return false
      }
    }
  }
  // Reject matching `"$18.50"` / `"¥1,200"` inside `"-$18.50"` / `"-¥1,200"`.
  if (
    CURRENCY_CHAR.test(first) &&
    SIGN_CHAR.test(prev) &&
    (start < 2 || !ASCII_WORD_CHAR.test(source[start - 2] ?? ''))
  ) {
    return false
  }

  if (ASCII_WORD_CHAR.test(last) && next) {
    if (ASCII_WORD_CHAR.test(next)) {
      return false
    }
    // Reject truncating decimals (`"18"` inside `"18.5"`) or thousand groups (`"1,25"` inside `"1,250"`).
    if (DIGIT_CHAR.test(last)) {
      const nextAfter = end + 1 < source.length ? (source[end + 1] ?? '') : ''
      if ((next === '.' || next === '\uFF0E') && DIGIT_CHAR.test(nextAfter)) {
        return false
      }
      if (
        (next === ',' || next === '\uFF0C') &&
        /^\d{3}(?!\d)/.test(source.slice(end + 1, end + 5))
      ) {
        return false
      }
    }
  }
  return hasCleanNumericUnitBoundary(source, start, end)
}
