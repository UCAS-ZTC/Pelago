// Reads one number at a given position: digits, Chinese numerals, English words, versions and fractions.
import { extractCanonicalNumbers, isAccountingNegativeParen } from './pelago-grounding-ascii-number'
import { numberWordKey } from './pelago-grounding-calendar-words'
import {
  CHINESE_DIGIT_CHARS,
  CHINESE_MULTIPLIER_CHARS,
  CHINESE_TENS_CHARS,
  ENGLISH_NUMBER_WORDS,
  chineseDigitsToAscii,
  chineseNumeralValue,
  englishNumberValue,
  isDecimalValue,
  multiplierExponent,
  scaleDecimal
} from './pelago-grounding-number-values'
import type { QuantityUnit } from './pelago-grounding-units'

export type GroundingQuantity = {
  /** Value in one canonical spelling; two quantities are equal when their keys are equal. */
  key: string
  /** The quantity as written in the text. */
  raw: string
  start: number
  end: number
  unit?: QuantityUnit
  /** True when this quantity is part of a calendar date expression (e.g. `2026-12-28`, `Dec 28`). */
  isDate?: boolean
}

export type ReadNumber = { value: string; start: number; end: number; isDigits: boolean }

export const D = '[0-9\uff10-\uff19]'
const PLAIN = `(?:${D}+(?:[,\uff0c]${D}{3}(?!${D}))*(?:[.\uff0e]${D}+)?|[.\uff0e]${D}+)`
export const NUMERALS = `${CHINESE_DIGIT_CHARS}${CHINESE_MULTIPLIER_CHARS}${CHINESE_TENS_CHARS}`
export const FEW = '\u51e0\u5e7e'
export const SEVERAL = '\u6570\u6578'
export const HALF = '\u534a'
const FRACTION_OF = '\u5206\u4e4b'

const PAREN_RE = new RegExp(
  `[(\uff08]\\s{0,4}(?:[$\u00a5\u20ac\u00a3\uff04\uffe5]\\s{0,4})?${PLAIN}\\s{0,4}[)\uff09]`,
  'y'
)
const SIGNED_RE = new RegExp(
  `(?<![A-Za-z0-9\uff10-\uff19])[-\u2212\uff0d](?:[$\u00a5\u20ac\u00a3\uff04\uffe5]\\s{0,4})?${PLAIN}`,
  'y'
)
const PLAIN_RE = new RegExp(PLAIN, 'y')
const VERSION_RE = new RegExp(`${D}+(?:[.\uff0e]${D}+){2,}`, 'y')
// In `\u4e09\u5343\u514b` the \u5343 belongs to the unit kilogram.
export const KILO_UNIT = '\u5343[\u514b\u74e6\u7c73\u5361\u4f0f\u5e15\u8d6b\u7126]'
const CHINESE_RE = new RegExp(
  `(?:[${NUMERALS}]|[${FEW}${SEVERAL}](?=[${CHINESE_MULTIPLIER_CHARS}])(?!.${FRACTION_OF[0]}))(?:(?!${KILO_UNIT})[${NUMERALS}${FEW}])*(?:[\u70b9\u9ede]([${CHINESE_DIGIT_CHARS}]+)([${CHINESE_MULTIPLIER_CHARS}]*)(?![${NUMERALS}\u5206\u523b\u949f\u9418]))?`,
  'uy'
)
export const SLASH_FRACTION_RE = new RegExp(
  `(?<![/\uff0f.])${D}{1,4}[/\uff0f]${D}{1,4}(?![/\uff0f]?${D}|[/\uff0f])`,
  'y'
)
const RANGE_GAP_RE = /^[\p{L}%\uff05\u2030\u2103\u00b0]{0,2}$/u
const HALF_UNIT_AFTER_RE =
  /^[\u5e74\u6708\u5929\u65e5\u5c0f\u4e2a\u500b\u70b9\u9ede\u5468\u9031\u6642\u65f6\u4ef7\u50f9\u6570\u6578]/
const HALF_UNIT_BEFORE_RE = /^\p{Script=Han}{1,2}$/u
const WORD = `(?:${[...ENGLISH_NUMBER_WORDS].sort((a, b) => b.length - a.length).join('|')})`
const ENGLISH_NUMBER_RE = new RegExp(
  `${WORD}(?:(?:[ \\t]{1,2}(?:(?<=(?:hundred|thousand|million|billion|trillion)[ \\t]{1,2})and[ \\t]{1,2})?|-)${WORD}){0,12}(?![A-Za-z0-9_])`,
  'iy'
)
const ENGLISH_WORD_RE = /[A-Za-z]+(?![A-Za-z0-9_])/y

export function matchAt(pattern: RegExp, text: string, pos: number): RegExpExecArray | null {
  pattern.lastIndex = pos
  return pattern.exec(text)
}

function readDigits(text: string, pos: number, previousEnd: number): ReadNumber | null {
  const bracketed = matchAt(PAREN_RE, text, pos)?.[0]
  if (bracketed !== undefined && isAccountingNegativeParen(bracketed)) {
    const value = extractCanonicalNumbers(bracketed)[0] ?? bracketed
    return { value, start: pos, end: pos + bracketed.length, isDigits: true }
  }
  const signed = matchAt(SIGNED_RE, text, pos)?.[0]
  if (signed !== undefined) {
    // The dash of a range such as `5%-10%` or `3\u6708-5\u6708` is no minus sign.
    const isRange = previousEnd >= 0 && RANGE_GAP_RE.test(text.slice(previousEnd, pos).slice(0, 8))
    return isRange
      ? null
      : {
          value: extractCanonicalNumbers(signed)[0] ?? signed,
          start: pos,
          end: pos + signed.length,
          isDigits: true
        }
  }
  if (/[.\uff0e]/.test(text[pos]!) && /[A-Za-z0-9\uff10-\uff19]/.test(text[pos - 1] ?? '')) {
    return null
  }
  const plain = matchAt(PLAIN_RE, text, pos)?.[0]
  return plain === undefined
    ? null
    : {
        value: extractCanonicalNumbers(plain)[0] ?? plain,
        start: pos,
        end: pos + plain.length,
        isDigits: true
      }
}

function readChinese(text: string, pos: number): ReadNumber | null {
  const match = matchAt(CHINESE_RE, text, pos)
  if (!match) {
    return null
  }
  const [raw, fraction, scale = ''] = match
  const whole = fraction ? raw.slice(0, raw.length - fraction.length - scale.length - 1) : raw
  let value = chineseNumeralValue(whole)
  if (fraction) {
    value = isDecimalValue(value)
      ? scaleDecimal(`${value}.${chineseDigitsToAscii(fraction)}`, multiplierExponent(scale))
      : `${value}.${raw.slice(whole.length + 1)}`
  }
  return { value, start: pos, end: pos + raw.length, isDigits: false }
}

/** Turns `100` followed by "parts of" wording into `5%`, `5\u2030` or `1/3`. */
export function readFraction(text: string, number: ReadNumber): string | null {
  if (number.value === '100' && text.startsWith('\u5206\u767e', number.end)) {
    number.end += 2
    return '100%'
  }
  if (!text.startsWith(FRACTION_OF, number.end)) {
    return null
  }
  const partAt = number.end + FRACTION_OF.length
  const part = readChinese(text, partAt) ?? readDigits(text, partAt, -1)
  if (!part) {
    return null
  }
  number.end = part.end
  return number.value === '100'
    ? `${part.value}%`
    : number.value === '1000'
      ? `${part.value}\u2030`
      : `${part.value}/${number.value}`
}

/** A dotted date (`2026.3.5`) reads as its three numbers, any other dotted run as one version number. */
export function readDotted(text: string, pos: number): GroundingQuantity[] | null {
  const raw = matchAt(VERSION_RE, text, pos)?.[0]
  if (raw === undefined) {
    return null
  }
  const parts = raw.split(/[.\uff0e]/).map((part) => extractCanonicalNumbers(part)[0] ?? part)
  const [year, month, day] = parts.map(Number)
  if (
    parts.length === 3 &&
    year! >= 1900 &&
    year! < 2100 &&
    month! >= 1 &&
    month! <= 12 &&
    day! >= 1 &&
    day! <= 31
  ) {
    let start = pos
    return raw.split(/[.\uff0e]/).map((part, index) => {
      const quantity = { key: parts[index]!, raw: part, start, end: start + part.length }
      start += part.length + 1
      return quantity
    })
  }
  return [{ key: `v${parts.join('.')}`, raw, start: pos, end: pos + raw.length }]
}

function readEnglish(text: string, pos: number, previousEnd: number): ReadNumber | null {
  const before = text.slice(Math.max(0, pos - 12), pos)
  const run = matchAt(ENGLISH_NUMBER_RE, text, pos)?.[0]
  if (run !== undefined) {
    const words = [...run.matchAll(/[A-Za-z]+/g)].filter((word) => word[0].toLowerCase() !== 'and')
    const { value, count } = englishNumberValue(words.map((word) => word[0].toLowerCase()))
    const last = words[count - 1]!
    const isTimeUnit =
      last[0].toLowerCase() === 'second' &&
      count === 1 &&
      (pos - previousEnd <= 1 || /(?<![a-z])(?:per|a|each|every)[ \t-]$/i.test(before))
    const isPronoun = /^one$/i.test(run) && /(?<![a-z])no[ \t-]$/i.test(before)
    return isTimeUnit || isPronoun
      ? null
      : { value, start: pos, end: pos + last.index + last[0].length, isDigits: false }
  }
  const word = matchAt(ENGLISH_WORD_RE, text, pos)?.[0]
  if (word === undefined || word.length > 12) {
    return null
  }
  const end = pos + word.length
  const key = numberWordKey(word, before, text.slice(end, end + 4))
  return key === null ? null : { value: key, start: pos, end, isDigits: false }
}

function readHalf(text: string, pos: number, previousEnd: number): ReadNumber | null {
  const counts =
    HALF_UNIT_AFTER_RE.test(text.slice(pos + 1, pos + 2)) ||
    previousEnd === pos ||
    (previousEnd >= 0 && HALF_UNIT_BEFORE_RE.test(text.slice(previousEnd, pos).slice(0, 4)))
  return counts ? { value: '0.5', start: pos, end: pos + 1, isDigits: false } : null
}

function readOtherNumeral(char: string, pos: number): ReadNumber {
  const plain = char.normalize('NFKC').replace('\u2044', '/')
  const value = /^\d+$/.test(plain) ? (extractCanonicalNumbers(plain)[0] ?? plain) : plain
  return { value, start: pos, end: pos + char.length, isDigits: false }
}

export function readNumber(
  text: string,
  pos: number,
  char: string,
  previousEnd: number
): ReadNumber | null {
  if (/[A-Za-z]/.test(char)) {
    return readEnglish(text, pos, previousEnd)
  }
  if (char === HALF) {
    return readHalf(text, pos, previousEnd)
  }
  const number = readDigits(text, pos, previousEnd) ?? readChinese(text, pos)
  if (number || !/^\p{N}$/u.test(char) || NUMERALS.includes(char)) {
    return number
  }
  return readOtherNumeral(char, pos)
}
