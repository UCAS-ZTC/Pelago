// Date format validation, date text -> Excel 1900 serial conversion, width estimation, and date formula helpers.
import { CannotEvaluate, ExcelError, toNumber, type CellValue } from './pelago-xlsx-values'

const MS_PER_DAY = 86_400_000
const EPOCH_1899_12_30 = Date.UTC(1899, 11, 30)
const EPOCH_1899_12_31 = Date.UTC(1899, 11, 31)
const EPOCH_1904_01_01 = Date.UTC(1904, 0, 1)

// ASCII-only patterns (\u5e74=年, \u6708=月, \u65e5=日) for headless orcad bundle compliance.
const NUMBER_FORMAT_RE =
  /^(?:[$\u00A5\u20AC\u00A3])?(?:#,##0|0)(?:\.0{1,8})?%?(?:"[^"\\\p{Cc}]{1,8}")?$/u

const DATE_FORMAT_PATTERNS: readonly RegExp[] = [
  /^(?:yyyy|yy)([-/.])(?:mm|m)\1(?:dd|d)(?: (?:hh|h):mm(?::ss)?)?$/,
  /^(?:mm|m)([-/.])(?:dd|d)\1yyyy(?: (?:hh|h):mm(?::ss)?)?$/,
  /^(?:dd|d)([-/.])(?:mm|m)\1yyyy(?: (?:hh|h):mm(?::ss)?)?$/,
  /^yyyy([-/.])(?:mm|m)$/,
  /^(?:mm|m)([-/.])(?:dd|d)$/,
  /^yyyy"?\u5e74"?(?:mm|m)"?\u6708"?(?:dd|d)"?\u65e5"?(?: (?:hh|h):mm(?::ss)?)?$/,
  /^yyyy"?\u5e74"?(?:mm|m)"?\u6708"?$/,
  /^(?:mm|m)"?\u6708"?(?:dd|d)"?\u65e5"?$/
]

const ISO_OR_SLASH_DATE_RE =
  /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
const CJK_DATE_RE = /^(\d{4})\u5e74(\d{1,2})\u6708(\d{1,2})\u65e5?$/

/** Normalizes a supported Excel date/datetime format code, or returns null when unsupported. */
export function normalizeDateFormatCode(raw: string): string | null {
  const collapsed = raw.trim().replace(/\s+/g, ' ').toLowerCase()
  if (!collapsed || collapsed.length > 40) {
    return null
  }
  if (!DATE_FORMAT_PATTERNS.some((re) => re.test(collapsed))) {
    return null
  }
  // Quote CJK literals so Excel, WPS, and non-CJK LibreOffice locales all render them cleanly.
  return collapsed.replace(/"?(\u5e74|\u6708|\u65e5)"?/g, '"$1"')
}

/** Classifies a caller's `number_formats` format string into number, date, or unsupported. */
export function parseNumberOrDateFormat(
  raw: unknown
): { kind: 'number' | 'date'; code: string } | null {
  const code = typeof raw === 'string' ? raw.trim().replaceAll('\uFFE5', '\u00A5') : ''
  if (NUMBER_FORMAT_RE.test(code)) {
    return { kind: 'number', code }
  }
  const dateCode = normalizeDateFormatCode(code)
  return dateCode ? { kind: 'date', code: dateCode } : null
}

/** Parses an unambiguous date (or datetime) string into an Excel 1900 (or 1904) serial number, or null if invalid. */
export function parseDateTextToExcelSerial(raw: string, date1904 = false): number | null {
  const text = raw.trim()
  if (!text || text.length > 32) {
    return null
  }
  const iso = ISO_OR_SLASH_DATE_RE.exec(text)
  const cjk = iso ? null : CJK_DATE_RE.exec(text)
  const match = iso ?? cjk
  if (!match) {
    return null
  }
  const year = Number.parseInt(match[1]!, 10)
  const month = Number.parseInt(iso ? match[3]! : match[2]!, 10)
  const day = Number.parseInt(iso ? match[4]! : match[3]!, 10)
  const minYear = date1904 ? 1904 : 1900
  if (year < minYear || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null
  }
  const utcMs = Date.UTC(year, month - 1, day)
  const dt = new Date(utcMs)
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    return null
  }
  let frac = 0
  if (iso && iso[5] !== undefined) {
    const hour = Number.parseInt(iso[5], 10)
    const minute = Number.parseInt(iso[6]!, 10)
    const second = iso[7] !== undefined ? Number.parseInt(iso[7], 10) : 0
    if (hour > 23 || minute > 59 || second > 59) {
      return null
    }
    frac = (hour * 3600 + minute * 60 + second) / 86_400
  }
  if (date1904) {
    const days = Math.round((utcMs - EPOCH_1904_01_01) / MS_PER_DAY)
    return days + frac
  }
  // Excel's 1900 date system includes nonexistent 1900-02-29 as serial 60.
  const base = year === 1900 && month < 3 ? EPOCH_1899_12_31 : EPOCH_1899_12_30
  const days = Math.round((utcMs - base) / MS_PER_DAY)
  return days + frac
}

/** Worst-case display width in Latin characters so formatted dates never render as ####. */
export function dateFormatDisplayWidth(formatCode: string): number {
  const unquoted = formatCode.replaceAll('"', '')
  const sample = unquoted
    .replace(/yyyy/g, '2026')
    .replace(/yy/g, '26')
    .replace(/mm/g, '12')
    .replace(/dd/g, '31')
    .replace(/hh/g, '23')
    .replace(/ss/g, '59')
    .replace(/(?<![a-z])m(?![a-z])/g, '12')
    .replace(/(?<![a-z])d(?![a-z])/g, '31')
    .replace(/(?<![a-z])h(?![a-z])/g, '23')
  let width = 0
  for (const ch of sample) {
    width += ch === '\u5e74' || ch === '\u6708' || ch === '\u65e5' ? 2 : 1
  }
  return width + 1
}

/** Evaluates Excel's WEEKDAY and TEXT functions (TEXT delegates to Excel for locale-exact formatting). */
export function evaluateDateFormulaCall(
  name: 'WEEKDAY' | 'TEXT',
  argCount: number,
  evalArg: (index: number) => CellValue
): CellValue {
  if (name === 'TEXT') {
    throw new CannotEvaluate()
  }
  const serial = toNumber(evalArg(0))
  if (serial instanceof ExcelError) {
    return serial
  }
  const ret = argCount > 1 ? toNumber(evalArg(1)) : 1
  if (ret instanceof ExcelError) {
    return ret
  }
  if (!Number.isFinite(serial) || serial < 0 || serial > 2_958_465) {
    return new ExcelError('#NUM!')
  }
  const dayNum = Math.floor(serial)
  // Serial 0..60 sits around the Lotus 1-2-3 1900-02-29 bug; let Excel compute edge serials.
  if (dayNum < 61) {
    throw new CannotEvaluate()
  }
  const dow = new Date(EPOCH_1899_12_30 + dayNum * MS_PER_DAY).getUTCDay()
  const type = Math.trunc(ret)
  if (type === 1 || type === 17) { return dow + 1 }
  if (type === 2 || type === 11) { return ((dow + 6) % 7) + 1 }
  if (type === 3) { return (dow + 6) % 7 }
  if (type >= 12 && type <= 16) { return ((dow - (type - 10) + 7) % 7) + 1 }
  return new ExcelError('#NUM!')
}
