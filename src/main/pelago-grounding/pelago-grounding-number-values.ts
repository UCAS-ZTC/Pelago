// Values of written-out numbers. A value is a canonical decimal string; wording without one exact value
// (`\u51e0\u5341`, `\u4e24\u4e09`) becomes a `~` key that equals only the same wording.
import { canonicalizeAsciiNumber } from './pelago-grounding-ascii-number'

const CHINESE_DIGIT_GROUPS = [
  '零〇',
  '一壹',
  '二贰貳两兩俩倆',
  '三叁參仨',
  '四肆',
  '五伍',
  '六陆陸',
  '七柒',
  '八捌',
  '九玖'
]
const CHINESE_MULTIPLIER_GROUPS: readonly (readonly [string, number])[] = [
  ['十拾', 1],
  ['百佰', 2],
  ['千仟', 3],
  ['万萬', 4],
  ['亿億', 8]
]
const CHINESE_TENS: Readonly<Record<string, number>> = { 廿: 20, 卅: 30 }

const DIGIT_VALUE = new Map(
  CHINESE_DIGIT_GROUPS.flatMap((group, value) => [...group].map((char) => [char, value] as const))
)
const MULTIPLIER_EXPONENT = new Map(
  CHINESE_MULTIPLIER_GROUPS.flatMap(([group, exponent]) =>
    [...group].map((char) => [char, exponent] as const)
  )
)

export const CHINESE_DIGIT_CHARS = [...DIGIT_VALUE.keys()].join('')
export const CHINESE_MULTIPLIER_CHARS = [...MULTIPLIER_EXPONENT.keys()].join('')
export const CHINESE_TENS_CHARS = Object.keys(CHINESE_TENS).join('')

// Longer runs are no real amount; comparing them as text keeps the arithmetic bounded.
const MAX_ARITHMETIC_CHARS = 40

function wordingKey(text: string): string {
  const plain = [...text]
    .map((char) => {
      const digit = DIGIT_VALUE.get(char)
      const exponent = MULTIPLIER_EXPONENT.get(char)
      return digit !== undefined ? String(digit) : exponent !== undefined ? `e${exponent}` : char
    })
    .join('')
  return `~${plain}`
}

/** True for a plain signed decimal, as opposed to a `~` wording key. */
export function isDecimalValue(value: string): boolean {
  return !value.startsWith('~')
}

/** Multiplies a canonical decimal by 10^exponent without floating point. */
export function scaleDecimal(value: string, exponent: number): string {
  if (exponent === 0 || value === '0') {
    return value
  }
  const sign = value.startsWith('-') ? '-' : ''
  const [whole, fraction = ''] = value.slice(sign.length).split('.')
  const padded = fraction.padEnd(exponent, '0')
  return canonicalizeAsciiNumber(
    `${sign}${whole}${padded.slice(0, exponent)}.${padded.slice(exponent) || '0'}`
  )
}

/** Sum of the exponents of a run of multiplier characters (`\u5343\u4e07` is 7). */
export function multiplierExponent(run: string): number {
  return [...run].reduce((sum, char) => sum + (MULTIPLIER_EXPONENT.get(char) ?? 0), 0)
}

export function chineseDigitsToAscii(run: string): string {
  return [...run].map((char) => DIGIT_VALUE.get(char) ?? '').join('')
}

function digitByDigitValue(run: string): string {
  // `\u4e24\u4e09` means "two or three", not 23; years and codes have a zero or more digits.
  const isAmount = run.length !== 2 || /[\u96f6\u3007]/.test(run)
  return isAmount ? canonicalizeAsciiNumber(chineseDigitsToAscii(run)) : wordingKey(run)
}

/** Value of a run of Chinese numerals, including formal ones and the spoken `\u4e00\u5343\u4e94` (1500). */
export function chineseNumeralValue(run: string): string {
  const chars = [...run]
  if (chars.every((char) => DIGIT_VALUE.has(char))) {
    return digitByDigitValue(run)
  }
  if (chars.length > MAX_ARITHMETIC_CHARS) {
    return wordingKey(run)
  }
  let total = 0n
  let section = 0n
  let digit: bigint | null = null
  let lastExponent = 0
  let sawMyriad = false
  for (const char of chars) {
    const digitValue = DIGIT_VALUE.get(char)
    const exponent = MULTIPLIER_EXPONENT.get(char)
    if (digitValue !== undefined) {
      if (digit !== null) {
        return wordingKey(run)
      }
      if (digitValue === 0) {
        lastExponent = 0
      } else {
        digit = BigInt(digitValue)
      }
    } else if (char in CHINESE_TENS && digit === null) {
      section += BigInt(CHINESE_TENS[char]!)
      lastExponent = 1
    } else if (exponent === undefined) {
      return wordingKey(run)
    } else if (exponent < 4) {
      section += (digit ?? 1n) * 10n ** BigInt(exponent)
      digit = null
      lastExponent = exponent
    } else {
      const lower = section + (digit ?? 0n)
      if (exponent === 8) {
        total = (total + lower || 1n) * 100_000_000n
        sawMyriad = false
      } else if (lower === 0n) {
        total = (total || 1n) * 10_000n
      } else if (sawMyriad) {
        return wordingKey(run)
      } else {
        total += lower * 10_000n
        sawMyriad = true
      }
      section = 0n
      digit = null
      lastExponent = exponent
    }
  }
  if (digit !== null) {
    section += lastExponent > 1 ? digit * 10n ** BigInt(lastExponent - 1) : digit
  }
  return String(total + section)
}

const SMALL_ENGLISH = [
  'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen',
  'sixteen seventeen eighteen nineteen'
]
  .join(' ')
  .split(' ')
const SMALL_ORDINALS = [
  'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth',
  'fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth'
]
  .join(' ')
  .split(' ')
const TENS_ENGLISH = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')

const ENGLISH_VALUE = new Map<string, number>([
  ...SMALL_ENGLISH.map((word, value) => [word, value] as const),
  ...SMALL_ORDINALS.map((word, index) => [word, index + 1] as const),
  ...TENS_ENGLISH.map((word, index) => [word, (index + 2) * 10] as const),
  ...TENS_ENGLISH.map((word, index) => [word.replace(/y$/, 'ieth'), (index + 2) * 10] as const)
])
export const ENGLISH_SCALE_EXPONENT = new Map<string, number>([
  ['hundred', 2],
  ['thousand', 3],
  ['million', 6],
  ['billion', 9],
  ['trillion', 12]
])
export const ENGLISH_NUMBER_WORDS = [...ENGLISH_VALUE.keys(), ...ENGLISH_SCALE_EXPONENT.keys()]

/** Reads as many of the words as form one number; `count` words were used. */
export function englishNumberValue(words: readonly string[]): { value: string; count: number } {
  let total = 0
  let current = 0
  let lastScale = Number.POSITIVE_INFINITY
  let count = 0
  for (const word of words) {
    const value = ENGLISH_VALUE.get(word)
    if (value !== undefined) {
      const tail = current % 100
      const fits =
        count === 0 || (value > 0 && (tail === 0 || (tail >= 20 && tail % 10 === 0 && value < 10)))
      if (!fits) {
        break
      }
      current += value
    } else {
      const exponent = ENGLISH_SCALE_EXPONENT.get(word)!
      if (exponent === 2) {
        if (current >= 100) {
          break
        }
        current = (current || 1) * 100
      } else {
        if (exponent >= lastScale) {
          break
        }
        total += (current || 1) * 10 ** exponent
        current = 0
        lastScale = exponent
      }
    }
    count += 1
  }
  return { value: String(total + current), count }
}
