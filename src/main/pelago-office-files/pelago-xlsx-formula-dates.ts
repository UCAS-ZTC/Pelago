// Evaluates Excel date functions (DATE, YEAR/MONTH/DAY, WEEKDAY, WEEKNUM, EOMONTH, EDATE, DATEDIF, DAYS, NETWORKDAYS, WORKDAY).
import type { FormulaNode } from './pelago-xlsx-formula-parser'
import type { FormulaRange } from './pelago-xlsx-formula-tokens'
import { CannotEvaluate, ExcelError, toNumber, toText, type CellValue } from './pelago-xlsx-values'

const MS_PER_DAY = 86_400_000
const EPOCH_1899_12_30 = Date.UTC(1899, 11, 30)
const EPOCH_1899_12_31 = Date.UTC(1899, 11, 31)
const MAX_SERIAL = 2_958_465 // 9999-12-31

export type DateAccess = {
  evaluate: (node: FormulaNode) => CellValue
  resolveRange: (node: FormulaNode) => FormulaRange | null
  cells: (range: FormulaRange, added?: boolean) => Generator<CellValue>
}

type Ymd = { year: number; month: number; day: number }

function serialToYmd(serial: number): Ymd | ExcelError {
  if (!Number.isFinite(serial) || serial < 0 || serial > MAX_SERIAL) {
    return new ExcelError('#NUM!')
  }
  const d = Math.floor(serial)
  if (d === 0) { return { year: 1900, month: 1, day: 0 } }
  if (d === 60) { return { year: 1900, month: 2, day: 29 } }
  const base = d < 60 ? EPOCH_1899_12_31 : EPOCH_1899_12_30
  const dt = new Date(base + d * MS_PER_DAY)
  return { year: dt.getUTCFullYear(), month: dt.getUTCMonth() + 1, day: dt.getUTCDate() }
}

function utcMsToSerial(utcMs: number): number | ExcelError {
  const minMs = Date.UTC(1900, 0, 1)
  const maxMs = Date.UTC(9999, 11, 31)
  if (utcMs === Date.UTC(1899, 11, 31)) { return 0 }
  if (utcMs < minMs || utcMs > maxMs) { return new ExcelError('#NUM!') }
  const base = utcMs < Date.UTC(1900, 2, 1) ? EPOCH_1899_12_31 : EPOCH_1899_12_30
  return Math.round((utcMs - base) / MS_PER_DAY)
}

function requireNormalSerial(raw: CellValue): number | ExcelError {
  const n = toNumber(raw)
  if (n instanceof ExcelError) { return n }
  if (!Number.isFinite(n) || n < 0 || n > MAX_SERIAL) { return new ExcelError('#NUM!') }
  const d = Math.floor(n)
  // Serial 0..60 sits around Excel's Lotus 1-2-3 1900-02-29 quirk; defer to Excel.
  if (d < 61) { throw new CannotEvaluate() }
  return d
}

function serialToDow(daySerial: number): number {
  return new Date(EPOCH_1899_12_30 + daySerial * MS_PER_DAY).getUTCDay()
}

function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate()
}

function evalDate(args: readonly FormulaNode[], ctx: DateAccess): CellValue {
  const yRaw = toNumber(ctx.evaluate(args[0]!))
  const mRaw = toNumber(ctx.evaluate(args[1]!))
  const dRaw = toNumber(ctx.evaluate(args[2]!))
  if (yRaw instanceof ExcelError) { return yRaw }
  if (mRaw instanceof ExcelError) { return mRaw }
  if (dRaw instanceof ExcelError) { return dRaw }
  let year = Math.trunc(yRaw)
  const month = Math.trunc(mRaw)
  const day = Math.trunc(dRaw)
  if (year < 0 || year >= 10_000) { return new ExcelError('#NUM!') }
  if (year < 1900) { year += 1900 }
  if (year === 1900 && month === 2 && day === 29) { return 60 }
  return utcMsToSerial(Date.UTC(year, month - 1, day))
}

function evalWeekNum(serial: number, retType: number): CellValue {
  const dt = new Date(EPOCH_1899_12_30 + serial * MS_PER_DAY)
  const year = dt.getUTCFullYear()
  const dateUtc = dt.getTime()
  if (retType === 21) {
    const isoDow = (dt.getUTCDay() + 6) % 7
    const thuMs = dateUtc + (3 - isoDow) * MS_PER_DAY
    const isoYear = new Date(thuMs).getUTCFullYear()
    const jan4Ms = Date.UTC(isoYear, 0, 4)
    const jan4IsoDow = (new Date(jan4Ms).getUTCDay() + 6) % 7
    const week1MonMs = jan4Ms - jan4IsoDow * MS_PER_DAY
    return Math.floor((thuMs - week1MonMs) / (7 * MS_PER_DAY)) + 1
  }
  const startMap: Record<number, number> = {
    1: 0, 17: 0, 2: 1, 11: 1, 12: 2, 13: 3, 14: 4, 15: 5, 16: 6
  }
  const weekStart = startMap[retType]
  if (weekStart === undefined) { return new ExcelError('#NUM!') }
  const jan1Ms = Date.UTC(year, 0, 1)
  const jan1Dow = new Date(jan1Ms).getUTCDay()
  const offset = (jan1Dow - weekStart + 7) % 7
  const dayOfYear = Math.round((dateUtc - jan1Ms) / MS_PER_DAY)
  return Math.floor((dayOfYear + offset) / 7) + 1
}

function evalDateDif(start: number, end: number, unit: string): CellValue {
  if (start > end) { return new ExcelError('#NUM!') }
  const s = serialToYmd(start) as Ymd
  const e = serialToYmd(end) as Ymd
  switch (unit) {
    case 'D':
      return end - start
    case 'Y': {
      let y = e.year - s.year
      if (e.month < s.month || (e.month === s.month && e.day < s.day)) { y -= 1 }
      return y
    }
    case 'M': {
      let m = (e.year - s.year) * 12 + (e.month - s.month)
      if (e.day < s.day) { m -= 1 }
      return m
    }
    case 'YM': {
      const m = (e.year - s.year) * 12 + (e.month - s.month) - (e.day < s.day ? 1 : 0)
      return ((m % 12) + 12) % 12
    }
    case 'YD': {
      const sameOrAfter = e.month > s.month || (e.month === s.month && e.day >= s.day)
      const baseYear = sameOrAfter ? e.year : e.year - 1
      const baseMs = Date.UTC(baseYear, s.month - 1, s.day)
      const endMs = Date.UTC(e.year, e.month - 1, e.day)
      return Math.round((endMs - baseMs) / MS_PER_DAY)
    }
    case 'MD': {
      if (e.day >= s.day) { return e.day - s.day }
      // Excel's own DATEDIF("MD") has documented quirks when start day exceeds the previous month's length.
      const prevMonthDays = new Date(Date.UTC(e.year, e.month - 1, 0)).getUTCDate()
      if (s.day > prevMonthDays) { throw new CannotEvaluate() }
      return prevMonthDays - s.day + e.day
    }
    default:
      return new ExcelError('#NUM!')
  }
}

function collectHolidays(node: FormulaNode | undefined, ctx: DateAccess): Set<number> | ExcelError {
  const out = new Set<number>()
  if (!node || node.kind === 'omitted') { return out }
  const range = ctx.resolveRange(node)
  if (range) {
    for (const val of ctx.cells(range)) {
      if (val === null) { continue }
      if (val instanceof ExcelError) { return val }
      if (typeof val !== 'number') { return new ExcelError('#VALUE!') }
      if (val < 0 || val > MAX_SERIAL) { return new ExcelError('#NUM!') }
      out.add(Math.floor(val))
    }
    return out
  }
  const n = toNumber(ctx.evaluate(node))
  if (n instanceof ExcelError) { return n }
  if (n < 0 || n > MAX_SERIAL) { return new ExcelError('#NUM!') }
  out.add(Math.floor(n))
  return out
}

function evalNetworkDays(start: number, end: number, holidays: ReadonlySet<number>): number {
  const negative = start > end
  const lo = negative ? end : start
  const hi = negative ? start : end
  const totalDays = hi - lo + 1
  const fullWeeks = Math.floor(totalDays / 7)
  let workdays = fullWeeks * 5
  const rem = totalDays % 7
  const startDow = serialToDow(lo)
  for (let i = 0; i < rem; i += 1) {
    const dow = (startDow + i) % 7
    if (dow !== 0 && dow !== 6) { workdays += 1 }
  }
  for (const h of holidays) {
    if (h >= lo && h <= hi) {
      const dow = serialToDow(h)
      if (dow !== 0 && dow !== 6) { workdays -= 1 }
    }
  }
  return negative ? -workdays : workdays
}

function evalWorkday(start: number, days: number, holidays: ReadonlySet<number>): CellValue {
  let remaining = Math.trunc(days)
  if (remaining === 0) { return start }
  const step = remaining > 0 ? 1 : -1
  let cur = start
  let left = Math.abs(remaining)
  while (left > 0) {
    cur += step
    if (cur < 61) { throw new CannotEvaluate() }
    if (cur > MAX_SERIAL) { return new ExcelError('#NUM!') }
    const dow = serialToDow(cur)
    if (dow !== 0 && dow !== 6 && !holidays.has(cur)) {
      left -= 1
    }
  }
  return cur
}

/** Evaluates Excel date function calls, or returns `undefined` if `name` is not handled here. */
export function evalDateFormulaCall(
  name: string,
  args: readonly FormulaNode[],
  ctx: DateAccess
): CellValue | undefined {
  switch (name) {
    case 'TEXT':
      throw new CannotEvaluate()
    case 'DATE':
      return evalDate(args, ctx)
    case 'YEAR':
    case 'MONTH':
    case 'DAY': {
      const n = toNumber(ctx.evaluate(args[0]!))
      if (n instanceof ExcelError) { return n }
      const ymd = serialToYmd(n)
      if (ymd instanceof ExcelError) { return ymd }
      return name === 'YEAR' ? ymd.year : name === 'MONTH' ? ymd.month : ymd.day
    }
    case 'WEEKDAY': {
      const serial = requireNormalSerial(ctx.evaluate(args[0]!))
      if (serial instanceof ExcelError) { return serial }
      const ret = args.length > 1 && args[1]!.kind !== 'omitted' ? toNumber(ctx.evaluate(args[1]!)) : 1
      if (ret instanceof ExcelError) { return ret }
      const dow = serialToDow(serial)
      const type = Math.trunc(ret)
      if (type === 1 || type === 17) { return dow + 1 }
      if (type === 2 || type === 11) { return ((dow + 6) % 7) + 1 }
      if (type === 3) { return (dow + 6) % 7 }
      if (type >= 12 && type <= 16) { return ((dow - (type - 10) + 7) % 7) + 1 }
      return new ExcelError('#NUM!')
    }
    case 'WEEKNUM': {
      const serial = requireNormalSerial(ctx.evaluate(args[0]!))
      if (serial instanceof ExcelError) { return serial }
      const ret = args.length > 1 && args[1]!.kind !== 'omitted' ? toNumber(ctx.evaluate(args[1]!)) : 1
      if (ret instanceof ExcelError) { return ret }
      return evalWeekNum(serial, Math.trunc(ret))
    }
    case 'EOMONTH':
    case 'EDATE': {
      const serial = requireNormalSerial(ctx.evaluate(args[0]!))
      if (serial instanceof ExcelError) { return serial }
      const monthsRaw = toNumber(ctx.evaluate(args[1]!))
      if (monthsRaw instanceof ExcelError) { return monthsRaw }
      const { year, month, day } = serialToYmd(serial) as Ymd
      const targetMonthIndex = month - 1 + Math.trunc(monthsRaw)
      const targetYear = year + Math.floor(targetMonthIndex / 12)
      const targetMonth = ((targetMonthIndex % 12) + 12) % 12 + 1
      const maxDay = daysInMonth(targetYear, targetMonth)
      const targetDay = name === 'EOMONTH' ? maxDay : Math.min(day, maxDay)
      const out = utcMsToSerial(Date.UTC(targetYear, targetMonth - 1, targetDay))
      if (typeof out === 'number' && out < 61) { throw new CannotEvaluate() }
      return out
    }
    case 'DATEDIF': {
      const start = requireNormalSerial(ctx.evaluate(args[0]!))
      if (start instanceof ExcelError) { return start }
      const end = requireNormalSerial(ctx.evaluate(args[1]!))
      if (end instanceof ExcelError) { return end }
      const unit = toText(ctx.evaluate(args[2]!))
      if (unit instanceof ExcelError) { return unit }
      return evalDateDif(start, end, unit.toUpperCase())
    }
    case 'DAYS': {
      const end = toNumber(ctx.evaluate(args[0]!))
      const start = toNumber(ctx.evaluate(args[1]!))
      if (end instanceof ExcelError) { return end }
      if (start instanceof ExcelError) { return start }
      if (end < 0 || start < 0 || end > MAX_SERIAL || start > MAX_SERIAL) {
        return new ExcelError('#NUM!')
      }
      return Math.floor(end) - Math.floor(start)
    }
    case 'NETWORKDAYS': {
      const start = requireNormalSerial(ctx.evaluate(args[0]!))
      if (start instanceof ExcelError) { return start }
      const end = requireNormalSerial(ctx.evaluate(args[1]!))
      if (end instanceof ExcelError) { return end }
      const holidays = collectHolidays(args[2], ctx)
      if (holidays instanceof ExcelError) { return holidays }
      return evalNetworkDays(start, end, holidays)
    }
    case 'WORKDAY': {
      const start = requireNormalSerial(ctx.evaluate(args[0]!))
      if (start instanceof ExcelError) { return start }
      const days = toNumber(ctx.evaluate(args[1]!))
      if (days instanceof ExcelError) { return days }
      const holidays = collectHolidays(args[2], ctx)
      if (holidays instanceof ExcelError) { return holidays }
      return evalWorkday(start, days, holidays)
    }
    default:
      return undefined
  }
}
