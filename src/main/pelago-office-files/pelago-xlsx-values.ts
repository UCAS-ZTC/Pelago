// How Excel treats values: conversions, comparison and the conditions of SUMIF and COUNTIF.

export type ExcelErrorCode = '#DIV/0!' | '#VALUE!' | '#NUM!' | '#REF!' | '#NAME?' | '#N/A' | '#NULL!'
export class ExcelError {
  constructor(readonly code: ExcelErrorCode) {}
}
/** `null` is an empty cell. */
export type CellValue = number | string | boolean | ExcelError | null

/** The answer depends on something only Excel knows (language, date rules); the file then has no value. */
export class CannotEvaluate extends Error {}

const PLAIN_NUMBER_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/
/** Texts Excel may read as a number, a date, a time or an amount, by the rules of its language. */
const MAYBE_NUMBER_RE =
  /^[\s$\u00A5\uFFE5\u20AC\u00A3(+-]*[\d.][\d\s.,:/%)$\u20AC\u00A3\u5143\u5E74\u6708\u65E5\u53F7\u65F6\u5206\u79D2apmtz+-]*$/i
const MONTH_RE =
  /(?<![a-z])(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])/i
const LONGEST_DATE_TEXT = 40

function readNumberText(text: string): number | null | 'unsure' {
  const trimmed = text.trim()
  if (PLAIN_NUMBER_RE.test(trimmed)) {
    return Number(trimmed)
  }
  const isUnsure =
    trimmed.length > 0 &&
    trimmed.length <= LONGEST_DATE_TEXT &&
    (MAYBE_NUMBER_RE.test(trimmed) || (/\d/.test(trimmed) && MONTH_RE.test(trimmed)))
  return isUnsure ? 'unsure' : null
}

/** The number a text stands for, or null when it is only text. */
export function numberFromText(text: string): number | null {
  const number = readNumberText(text)
  if (number === 'unsure') {
    throw new CannotEvaluate()
  }
  return number
}

export function isPlainNumberText(value: CellValue): boolean {
  return typeof value === 'string' && PLAIN_NUMBER_RE.test(value.trim())
}

/** Excel calculates with 15 digits, so 0.1+0.2 shows and compares as 0.3. */
export function fifteenDigits(value: number): number {
  return Number(value.toPrecision(15))
}

/** Rounds half away from zero, as Excel does. */
export function roundHalfUp(value: number, digits: number): number {
  if (digits > 15) {
    return value
  }
  const [mantissa, exponent] = value.toExponential().split('e')
  // Moving the decimal point in the text avoids 1.005 * 100 = 100.49999.
  const shifted = Math.round(Math.abs(Number(`${mantissa}e${Number(exponent) + digits}`)))
  const [whole, power] = shifted.toExponential().split('e')
  return Math.sign(value) * Number(`${whole}e${Number(power) - digits}`)
}

export function toNumber(value: CellValue): number | ExcelError {
  if (typeof value === 'number' || value instanceof ExcelError) {
    return value
  }
  if (typeof value === 'string') {
    return numberFromText(value) ?? new ExcelError('#VALUE!')
  }
  return value === true ? 1 : 0
}

export function toBoolean(value: CellValue): boolean | ExcelError {
  if (typeof value === 'string') {
    const word = value.trim().toUpperCase()
    return word === 'TRUE' || word === 'FALSE' ? word === 'TRUE' : new ExcelError('#VALUE!')
  }
  return value instanceof ExcelError ? value : Boolean(value)
}

export function toText(value: CellValue): string | ExcelError {
  if (typeof value === 'number') {
    const size = Math.abs(value)
    if (size !== 0 && (size >= 1e15 || size < 1e-4)) {
      throw new CannotEvaluate()
    }
    return String(fifteenDigits(value))
  }
  return typeof value === 'boolean' ? String(value).toUpperCase() : (value ?? '')
}

function rank(value: CellValue): number {
  return typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : 2
}

export function compareValues(
  operator: string,
  leftValue: CellValue,
  rightValue: CellValue
): boolean | ExcelError {
  if (leftValue instanceof ExcelError) {
    return leftValue
  }
  if (rightValue instanceof ExcelError) {
    return rightValue
  }
  // An empty cell takes the type of the other side.
  const emptyLike = (other: CellValue): CellValue =>
    typeof other === 'string' ? '' : typeof other === 'boolean' ? false : 0
  const left = leftValue ?? emptyLike(rightValue)
  const right = rightValue ?? emptyLike(leftValue)
  let order = rank(left) - rank(right)
  if (order === 0) {
    if (typeof left === 'string' && typeof right === 'string') {
      const same = left.toLowerCase() === right.toLowerCase()
      if (!same && operator !== '=' && operator !== '<>') {
        // The order of words depends on the language of Excel.
        throw new CannotEvaluate()
      }
      order = same ? 0 : 1
    } else {
      order = fifteenDigits(Number(left)) - fifteenDigits(Number(right))
    }
  }
  switch (operator) {
    case '=':
      return order === 0
    case '<>':
      return order !== 0
    case '<':
      return order < 0
    case '>':
      return order > 0
    case '<=':
      return order <= 0
    default:
      return order >= 0
  }
}

type PatternPart = { any: true } | { any: false; one: boolean; text: string }

function readPattern(pattern: string): PatternPart[] {
  const parts: PatternPart[] = []
  const characters = [...pattern.toLowerCase()]
  for (let i = 0; i < characters.length; i += 1) {
    const char = characters[i]!
    if (char === '~' && ['*', '?', '~'].includes(characters[i + 1] ?? '')) {
      i += 1
      parts.push({ any: false, one: false, text: characters[i]! })
    } else {
      parts.push(char === '*' ? { any: true } : { any: false, one: char === '?', text: char })
    }
  }
  return parts
}

/** Linear matching of "*" and "?", so no pattern can make it slow. */
function matchesPattern(parts: readonly PatternPart[], value: string): boolean {
  const text = [...value.toLowerCase()]
  let at = 0
  let part = 0
  let star = -1
  let starAt = 0
  while (at < text.length) {
    const current = parts[part]
    if (current && !current.any && (current.one || current.text === text[at])) {
      at += 1
      part += 1
    } else if (current?.any) {
      star = part
      starAt = at
      part += 1
    } else if (star >= 0) {
      starAt += 1
      at = starAt
      part = star + 1
    } else {
      return false
    }
  }
  while (parts[part]?.any) {
    part += 1
  }
  return part === parts.length
}

export type Condition = (value: CellValue) => boolean

function equalToNumber(wanted: number): Condition {
  const target = fifteenDigits(wanted)
  return (value) =>
    typeof value === 'number'
      ? fifteenDigits(value) === target
      : isPlainNumberText(value) && fifteenDigits(Number(value)) === target
}

/** "5/1" or "1\u6708": the same text matches in any case, but another number or date may mean the same to Excel. */
function equalToUnsureText(wanted: string): Condition {
  return (value) => {
    if (typeof value === 'string' && value.trim().toLowerCase() === wanted.trim().toLowerCase()) {
      return true
    }
    if (
      typeof value === 'number' ||
      (typeof value === 'string' && readNumberText(value) !== null)
    ) {
      throw new CannotEvaluate()
    }
    return false
  }
}

/** The condition argument of SUMIF, SUMIFS, COUNTIF and COUNTIFS. */
export function readCondition(criterion: CellValue): Condition {
  if (criterion instanceof ExcelError) {
    throw new CannotEvaluate()
  }
  if (typeof criterion === 'boolean') {
    return (value) => value === criterion
  }
  if (typeof criterion !== 'string') {
    return equalToNumber(criterion ?? 0)
  }
  const [, sign = '', operand = ''] = /^(<>|<=|>=|=|<|>)?([\s\S]*)$/.exec(criterion)!
  const isEquality = sign === '' || sign === '=' || sign === '<>'
  let equal: Condition
  if (operand === '') {
    if (!isEquality) {
      throw new CannotEvaluate()
    }
    equal = (value) => value === null || (sign === '' && value === '')
  } else if (/^(?:true|false)$/i.test(operand.trim())) {
    const wanted = operand.trim().toLowerCase() === 'true'
    equal = (value) => value === wanted
  } else {
    const number = readNumberText(operand)
    if (typeof number === 'number' && !isEquality) {
      return (value) => typeof value === 'number' && compareValues(sign, value, number) === true
    }
    if (!isEquality) {
      throw new CannotEvaluate()
    }
    const parts = readPattern(operand)
    equal =
      number === null
        ? (value) => typeof value === 'string' && matchesPattern(parts, value)
        : number === 'unsure'
          ? equalToUnsureText(operand)
          : equalToNumber(number)
  }
  return sign === '<>' ? (value) => !equal(value) : equal
}
