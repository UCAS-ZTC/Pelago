// Finds every quantity in a text, with its value, so the aligner compares numbers by value and not by spelling.
import { extractCanonicalNumbers } from './pelago-grounding-ascii-number'
import {
  D,
  FEW,
  HALF,
  KILO_UNIT,
  NUMERALS,
  SEVERAL,
  SLASH_FRACTION_RE,
  matchAt,
  readDotted,
  readFraction,
  readNumber,
  type GroundingQuantity,
  type ReadNumber
} from './pelago-grounding-number-readers'
import {
  CHINESE_MULTIPLIER_CHARS,
  ENGLISH_SCALE_EXPONENT,
  isDecimalValue,
  multiplierExponent,
  scaleDecimal
} from './pelago-grounding-number-values'
import { NON_QUANTITY_FIRST_CHARS, nonQuantityWordEnd } from './pelago-grounding-numeral-words'
import { markCalendarDateQuantities } from './pelago-grounding-references'
import { readUnit } from './pelago-grounding-units'

export type { GroundingQuantity }

const CANDIDATE_RE = new RegExp(
  `[${NON_QUANTITY_FIRST_CHARS}${NUMERALS}${FEW}${SEVERAL}${HALF}(\uff08\\-\u2212\uff0d.\uff0e]|(?<![A-Za-z0-9_])[A-Za-z]|\\p{N}`,
  'gu'
)
const CHINESE_SCALE_RE = new RegExp(
  `[ \\t]{0,3}(?:[\u4e2a\u500b](?=[\u4ebf\u5104]))?(?!\u767e\u5206[\u70b9\u9ede\u6bd4])((?:(?!${KILO_UNIT})[${CHINESE_MULTIPLIER_CHARS}])+)`,
  'y'
)
const NEXT_PART_RE = new RegExp(`(${D}+(?:[.\uff0e]${D}+)?)([${CHINESE_MULTIPLIER_CHARS}]+)`, 'y')
const ENGLISH_SCALE_RE = /[ \t-]?(hundred|thousand|million|billion|trillion)(?![A-Za-z])/iy
const LETTER_SCALE_RE = /(k|K|mn|M|bn|Bn|BN|B|tn|T|[mbt])(?![A-Za-z0-9])/y
const PERCENT_RE = /[ \t]{0,3}(?:[%\uff05]|(?:percent|per cent|pct)(?![A-Za-z]))/iy
const HUNDRED_MILLION_COUNT_RE = /[\u4e2a\u500b][\u4ebf\u5104]/y
const MORE_THAN_RE = /[\u591a\u4f59\u9918]/y
const PER_MILLE_RE = /[ \t]{0,3}\u2030/y
const CURRENCY_RE = /[$\u00a5\u20ac\u00a3\uff04\uffe5]/
const NEGATIVE_WORD_BEFORE_RE =
  /(?<!\u6b63)(?:\u8d1f|\u8ca0|\u96f6\u4e0b)[ \t]{0,2}$|(?<![A-Za-z])(?:minus|negative)[ \t]{1,2}$/i

const VERSION_BEFORE_RE = /(?:\u7248\u672c|(?<![a-z])(?:version|ver|v))[^0-9]{0,3}$/i

const LETTER_SCALE_EXPONENT: Readonly<Record<string, number>> = { k: 3, m: 6, b: 9, t: 12 }

/** Applies `\u4e07`, `million` or `M` after digits, and joins `1\u4ebf2000\u4e07` into one amount. */
function applyScale(text: string, number: ReadNumber): void {
  let chinese = matchAt(CHINESE_SCALE_RE, text, number.end)
  if (chinese) {
    let exponent = multiplierExponent(chinese[1]!)
    number.value = scaleDecimal(number.value, exponent)
    number.end += chinese[0].length
    while ((chinese = matchAt(NEXT_PART_RE, text, number.end)) !== null) {
      const nextExponent = multiplierExponent(chinese[2]!)
      const part = scaleDecimal(extractCanonicalNumbers(chinese[1]!)[0]!, nextExponent)
      if (
        nextExponent >= exponent ||
        !/^\d{1,40}$/.test(part) ||
        !/^\d{1,40}$/.test(number.value)
      ) {
        break
      }
      number.value = String(BigInt(number.value) + BigInt(part))
      number.end += chinese[0].length
      exponent = nextExponent
    }
    return
  }
  const letter = matchAt(LETTER_SCALE_RE, text, number.end)?.[1]
  // Lower-case m, b and t are units (metres, bits, tonnes) unless the amount is money.
  if (
    letter &&
    (!/^[mbt]$/.test(letter) ||
      CURRENCY_RE.test(text.slice(Math.max(0, number.start - 2), number.end)))
  ) {
    number.value = scaleDecimal(number.value, LETTER_SCALE_EXPONENT[letter[0]!.toLowerCase()]!)
    number.end += letter.length
    return
  }
  let word: RegExpExecArray | null
  while ((word = matchAt(ENGLISH_SCALE_RE, text, number.end)) !== null) {
    number.value = scaleDecimal(number.value, ENGLISH_SCALE_EXPONENT.get(word[1]!.toLowerCase())!)
    number.end += word[0].length
  }
}

/** Version 1.20 is not version 1.2, while 1.20 and 1.2 are the same amount. */
function isPaddedVersion(text: string, number: ReadNumber): boolean {
  return (
    /[.\uff0e][0-9\uff10-\uff19]*[0\uff10]$/.test(
      text.slice(Math.max(number.start, number.end - 12), number.end)
    ) && VERSION_BEFORE_RE.test(text.slice(Math.max(0, number.start - 12), number.start))
  )
}

function finishQuantity(text: string, number: ReadNumber, previousEnd: number): GroundingQuantity {
  let key = readFraction(text, number)
  if (key === null) {
    if (number.isDigits) {
      applyScale(text, number)
    } else if (
      isDecimalValue(number.value) &&
      matchAt(HUNDRED_MILLION_COUNT_RE, text, number.end)
    ) {
      number.value = scaleDecimal(number.value, 8)
      number.end += 2
    }
    key = number.value
    if (number.isDigits && isPaddedVersion(text, number)) {
      key = `v${text.slice(number.start, number.end).normalize('NFKC')}`
    } else if (isDecimalValue(key)) {
      const percent = matchAt(PERCENT_RE, text, number.end)
      const perMille = percent ? null : matchAt(PER_MILLE_RE, text, number.end)
      key += percent ? '%' : perMille ? '\u2030' : ''
      number.end += (percent ?? perMille)?.[0].length ?? 0
      // `100\u591a` is more than 100, so it is another quantity.
      if (matchAt(MORE_THAN_RE, text, number.end)) {
        key += '+'
        number.end += 1
      }
    }
  }
  const before = text.slice(Math.max(previousEnd, number.start - 12, 0), number.start)
  const negative = key.startsWith('-') ? null : NEGATIVE_WORD_BEFORE_RE.exec(before)
  const start = number.start - (negative?.[0].length ?? 0)
  return {
    key: negative && key !== '0' ? `-${key}` : key,
    raw: text.slice(start, number.end),
    start,
    end: number.end
  }
}

/** Lists the quantities of a text in order, in one left-to-right pass. */
export function extractGroundingQuantities(text: string): GroundingQuantity[] {
  const quantities: GroundingQuantity[] = []
  let pos = 0
  while (pos < text.length) {
    CANDIDATE_RE.lastIndex = pos
    const candidate = CANDIDATE_RE.exec(text)
    if (!candidate) {
      break
    }
    const char = candidate[0]
    pos = candidate.index
    const wordEnd = nonQuantityWordEnd(text, pos)
    if (wordEnd !== -1) {
      pos = wordEnd
      continue
    }
    const previousEnd = Math.max(quantities.at(-1)?.end ?? -1, quantities.at(-1)?.unit?.end ?? -1)
    const slashed = matchAt(SLASH_FRACTION_RE, text, pos)?.[0]
    const dotted = slashed === undefined ? readDotted(text, pos) : null
    if (slashed !== undefined) {
      const key = slashed
        .split(/[/\uff0f]/)
        .map((part) => extractCanonicalNumbers(part)[0])
        .join('/')
      quantities.push({ key, raw: slashed, start: pos, end: pos + slashed.length })
    } else if (dotted) {
      quantities.push(...dotted)
    } else {
      const number = readNumber(text, pos, char, previousEnd)
      if (!number) {
        pos += char.length
        continue
      }
      quantities.push(finishQuantity(text, number, previousEnd))
    }
    const last = quantities.at(-1)!
    const unit = /[%\u2030]\+?$/.test(last.key) ? null : readUnit(text, last.start, last.end)
    if (unit) {
      last.unit = unit
    }
    // The unit is read with its number: `\u5343\u514b` and `m\u00b2` hold numeral characters of their own.
    pos = Math.max(last.end, unit?.end ?? 0)
  }
  shareRangeUnits(text, quantities)
  markCalendarDateQuantities(text, quantities)
  return quantities
}

const RANGE_BETWEEN_RE = /^ ?(?:[-\u2013\u2014~\uff5e\u81f3\u5230]|to) ?$/

/** In `5-10 kg` the unit belongs to both numbers. */
function shareRangeUnits(text: string, quantities: GroundingQuantity[]): void {
  for (let index = quantities.length - 2; index >= 0; index -= 1) {
    const current = quantities[index]!
    const next = quantities[index + 1]!
    if (
      !current.unit &&
      next.unit &&
      next.start - current.end <= 4 &&
      RANGE_BETWEEN_RE.test(text.slice(current.end, next.start))
    ) {
      current.unit = next.unit
    }
  }
}
