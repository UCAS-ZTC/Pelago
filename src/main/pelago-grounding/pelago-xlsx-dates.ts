// Pure-TS Excel styles.xml date-format detector and serial-number formatter (zero regex backtracking).
import { extractXmlAttr, scanXmlElements } from './pelago-ooxml-xml-scan'

export type ExcelDateStyleKind = 'date' | 'datetime' | 'time'

export type ExcelWorkbookDateStyles = {
  date1904: boolean
  /** Map from 0-based `cellXfs` style index (`s` attr on `<c>`) to its date/time kind. */
  styleDateKinds: ReadonlyMap<number, ExcelDateStyleKind>
}

const WORKBOOK_PR_TAGS = new Set(['workbookPr'])
const NUM_FMTS_TAGS = new Set(['numFmts'])
const NUM_FMT_TAGS = new Set(['numFmt'])
const CELL_XFS_TAGS = new Set(['cellXfs'])
const XF_TAGS = new Set(['xf'])

const MAX_NUM_FMTS = 2_048
const MAX_CELL_XFS = 8_192
const MS_PER_DAY = 86_400_000
const MAX_EXCEL_SERIAL = 2_958_465 // 9999-12-31

/** Classifies ECMA-376 built-in Excel `numFmtId` values that represent dates, datetimes, or times. */
export function classifyBuiltinExcelDateFormat(numFmtId: number): ExcelDateStyleKind | null {
  if (
    (numFmtId >= 14 && numFmtId <= 17) ||
    (numFmtId >= 27 && numFmtId <= 36) ||
    (numFmtId >= 50 && numFmtId <= 58)
  ) {
    return 'date'
  }
  if (numFmtId === 22) {
    return 'datetime'
  }
  if ((numFmtId >= 18 && numFmtId <= 21) || (numFmtId >= 45 && numFmtId <= 47)) {
    return 'time'
  }
  return null
}

const ELAPSED_TIME_BRACKET_RE = /^(?:hh?|mm?|ss?)$/i

/** Linear O(N) classifier for custom Excel `formatCode` strings (strips literals, escapes & bracket tokens). */
export function classifyCustomExcelFormatCode(formatCode: string): ExcelDateStyleKind | null {
  // Inspect only the first (positive/default) section before `;`.
  let stripped = ''
  let inQuotes = false
  let bracketDepth = 0
  let bracketBuf = ''
  let hasElapsedTimeBracket = false
  let escapeNext = false
  for (let i = 0; i < formatCode.length; i += 1) {
    const ch = formatCode[i]!
    if (escapeNext) {
      escapeNext = false
      continue
    }
    if (ch === '\\') {
      escapeNext = true
      continue
    }
    if (ch === '"') {
      inQuotes = !inQuotes
      continue
    }
    if (inQuotes) {
      continue
    }
    if (ch === ';') {
      break
    }
    if (ch === '[') {
      if (bracketDepth === 0) {
        bracketBuf = ''
      }
      bracketDepth += 1
      continue
    }
    if (ch === ']') {
      if (bracketDepth > 0) {
        bracketDepth -= 1
        if (bracketDepth === 0 && ELAPSED_TIME_BRACKET_RE.test(bracketBuf.trim())) {
          hasElapsedTimeBracket = true
        }
      }
      continue
    }
    if (bracketDepth > 0) {
      bracketBuf += ch
      continue
    }
    if (ch === '_' || ch === '*') {
      // Skip alignment/fill character following `_` or `*`.
      i += 1
      continue
    }
    stripped += ch
  }

  // Reject pure numeric/unit formats (e.g. `0分`, `#,##0年`, `0.00秒`) while keeping `.0+` fractional seconds.
  const withoutFracSeconds = stripped.replace(/\.0+/g, '')
  if (/[#?0]/.test(withoutFracSeconds)) {
    return null
  }

  const lower = stripped.toLowerCase()
  const hasDate =
    lower.includes('y') ||
    lower.includes('d') ||
    stripped.includes('年') ||
    stripped.includes('月') ||
    stripped.includes('日')
  const hasTime =
    hasElapsedTimeBracket ||
    lower.includes('h') ||
    lower.includes('s') ||
    lower.includes('am/pm') ||
    lower.includes('a/p') ||
    stripped.includes('时') ||
    stripped.includes('分') ||
    stripped.includes('秒')

  if (hasDate && hasTime) {
    return 'datetime'
  }
  if (hasDate) {
    return 'date'
  }
  if (hasTime) {
    return 'time'
  }
  return null
}

/** Parses `xl/workbook.xml` (`date1904`) and `xl/styles.xml` (`numFmts` + `cellXfs`) into a fast lookup table. */
export function parseExcelWorkbookDateStyles(
  workbookXml: string | null,
  stylesXml: string | null
): ExcelWorkbookDateStyles {
  let date1904 = false
  if (workbookXml) {
    scanXmlElements(
      workbookXml,
      WORKBOOK_PR_TAGS,
      (el) => {
        const val = extractXmlAttr(el.attrs, 'date1904')
        if (val === '1' || val === 'true') {
          date1904 = true
        }
        return false
      },
      4
    )
  }

  const styleDateKinds = new Map<number, ExcelDateStyleKind>()
  if (!stylesXml) {
    return { date1904, styleDateKinds }
  }

  const customKinds = new Map<number, ExcelDateStyleKind>()
  scanXmlElements(
    stylesXml,
    NUM_FMTS_TAGS,
    (block) => {
      if (!block.inner) {
        return false
      }
      scanXmlElements(
        block.inner,
        NUM_FMT_TAGS,
        (el) => {
          const idRaw = extractXmlAttr(el.attrs, 'numFmtId')
          const code = extractXmlAttr(el.attrs, 'formatCode')
          if (!idRaw || !code) {
            return true
          }
          const id = Number.parseInt(idRaw, 10)
          if (!Number.isInteger(id) || id < 0) {
            return true
          }
          const kind = classifyCustomExcelFormatCode(code)
          if (kind) {
            customKinds.set(id, kind)
          }
          return true
        },
        MAX_NUM_FMTS
      )
      return false
    },
    2
  )

  scanXmlElements(
    stylesXml,
    CELL_XFS_TAGS,
    (block) => {
      if (!block.inner) {
        return false
      }
      let idx = 0
      scanXmlElements(
        block.inner,
        XF_TAGS,
        (el) => {
          const idRaw = extractXmlAttr(el.attrs, 'numFmtId')
          if (idRaw) {
            const id = Number.parseInt(idRaw, 10)
            if (Number.isInteger(id) && id >= 0) {
              const kind = customKinds.get(id) ?? classifyBuiltinExcelDateFormat(id)
              if (kind) {
                styleDateKinds.set(idx, kind)
              }
            }
          }
          idx += 1
          return true
        },
        MAX_CELL_XFS
      )
      return false
    },
    2
  )

  return { date1904, styleDateKinds }
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

function pad4(n: number): string {
  return String(n).padStart(4, '0')
}

/** Converts an Excel numeric serial value to a deterministic UTC ISO-like string (`YYYY-MM-DD`, `HH:MM`, etc.). */
export function formatExcelSerialDate(
  serial: number,
  kind: ExcelDateStyleKind,
  date1904: boolean
): string | null {
  if (!Number.isFinite(serial) || serial < 0 || serial > MAX_EXCEL_SERIAL) {
    return null
  }
  const wholeDays = Math.floor(serial)
  const fracDay = serial - wholeDays
  const totalSeconds = Math.round(fracDay * 86_400)
  const carryDays = totalSeconds >= 86_400 ? 1 : 0
  const secOfDay = totalSeconds % 86_400
  const hours = Math.floor(secOfDay / 3_600)
  const minutes = Math.floor((secOfDay % 3_600) / 60)
  const seconds = secOfDay % 60
  const timeStr =
    seconds > 0
      ? `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`
      : `${pad2(hours)}:${pad2(minutes)}`

  if (kind === 'time') {
    return timeStr
  }

  let dayNum = wholeDays + carryDays
  let baseUtcMs: number
  if (date1904) {
    baseUtcMs = Date.UTC(1904, 0, 1)
  } else {
    // 1900 date system: Lotus 1-2-3 leap-year quirk assigns serial 60 to non-existent 1900-02-29.
    if (dayNum === 0) {
      return secOfDay > 0 ? timeStr : null
    }
    if (dayNum === 60) {
      return kind === 'datetime' || (kind === 'date' && secOfDay > 0)
        ? `1900-02-29 ${timeStr}`
        : '1900-02-29'
    }
    baseUtcMs = dayNum > 60 ? Date.UTC(1899, 11, 30) : Date.UTC(1899, 11, 31)
  }

  const dt = new Date(baseUtcMs + dayNum * MS_PER_DAY)
  const dateStr = `${pad4(dt.getUTCFullYear())}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`
  if (kind === 'datetime' || (kind === 'date' && secOfDay > 0)) {
    return `${dateStr} ${timeStr}`
  }
  return dateStr
}
