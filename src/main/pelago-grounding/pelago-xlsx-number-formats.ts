// Pure-TS Excel styles.xml number/percentage/currency formatter & worksheet <mergeCells> re-export.
import { decodeXmlEntities, extractXmlAttr, scanXmlElements } from './pelago-ooxml-xml-scan'
import type { ExcelDateStyleKind } from './pelago-xlsx-dates'
export { parseWorksheetMergeCells, type WorksheetMergeMap } from './pelago-xlsx-workbook-meta'

export type ExcelNumberFormatStyle =
  | { kind: 'percent'; decimals: number }
  | { kind: 'currency'; symbol: string; decimals: number; useGrouping: boolean }
  | { kind: 'decimal'; decimals: number; useGrouping: boolean; suffix?: string }

const NUM_FMTS_TAGS = new Set(['numFmts'])
const NUM_FMT_TAGS = new Set(['numFmt'])
const CELL_XFS_TAGS = new Set(['cellXfs'])
const XF_TAGS = new Set(['xf'])

const MAX_NUM_FMTS = 2_048
const MAX_CELL_XFS = 8_192

function classifyBuiltinNumberFormat(numFmtId: number): ExcelNumberFormatStyle | null {
  if (numFmtId === 1) {
    return { kind: 'decimal', decimals: 0, useGrouping: false }
  }
  if (numFmtId === 2) {
    return { kind: 'decimal', decimals: 2, useGrouping: false }
  }
  if (numFmtId === 3 || numFmtId === 37 || numFmtId === 38 || numFmtId === 41) {
    return { kind: 'decimal', decimals: 0, useGrouping: true }
  }
  if (numFmtId === 4 || numFmtId === 39 || numFmtId === 40 || numFmtId === 43) {
    return { kind: 'decimal', decimals: 2, useGrouping: true }
  }
  if (numFmtId === 9) {
    return { kind: 'percent', decimals: 0 }
  }
  if (numFmtId === 10) {
    return { kind: 'percent', decimals: 2 }
  }
  if (numFmtId === 5 || numFmtId === 6 || numFmtId === 42) {
    return { kind: 'currency', symbol: '$', decimals: 0, useGrouping: true }
  }
  if (numFmtId === 7 || numFmtId === 8 || numFmtId === 44) {
    return { kind: 'currency', symbol: '$', decimals: 2, useGrouping: true }
  }
  return null
}

function normalizeCurrencySymbol(raw: string): string | null {
  if (raw.includes('¥') || raw.includes('￥')) {
    return '¥'
  }
  if (raw.includes('€')) {
    return '€'
  }
  if (raw.includes('£')) {
    return '£'
  }
  if (raw.includes('$')) {
    return '$'
  }
  return null
}

/** Linear O(N) classifier for Excel percentage & currency custom format codes (positive section). */
export function classifyCustomExcelNumberFormat(formatCode: string): ExcelNumberFormatStyle | null {
  const decoded = decodeXmlEntities(formatCode)
  let unquoted = ''
  let currencySymbol: string | null = null
  let trailingQuoted = ''
  let inQuotes = false
  let quoteBuf = ''
  let bracketDepth = 0
  let bracketBuf = ''
  let escapeNext = false

  for (let i = 0; i < decoded.length; i += 1) {
    const ch = decoded[i]!
    if (escapeNext) {
      escapeNext = false
      continue
    }
    if (ch === '\\') {
      escapeNext = true
      continue
    }
    if (ch === '"') {
      if (inQuotes) {
        const sym = normalizeCurrencySymbol(quoteBuf)
        currencySymbol ??= sym
        if (!sym && /[#0?]/.test(unquoted)) {
          trailingQuoted = quoteBuf.trim()
        }
        quoteBuf = ''
      }
      inQuotes = !inQuotes
      continue
    }
    if (inQuotes) {
      quoteBuf += ch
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
        if (bracketDepth === 0 && bracketBuf.startsWith('$')) {
          const symPart = bracketBuf.slice(1).split('-')[0] ?? ''
          currencySymbol ??= normalizeCurrencySymbol(symPart)
        }
      }
      continue
    }
    if (bracketDepth > 0) {
      bracketBuf += ch
      continue
    }
    if (ch === '_' || ch === '*') {
      i += 1
      continue
    }
    unquoted += ch
  }

  const decMatch = /\.([0#?]+)/.exec(unquoted)
  const decimals = decMatch ? Math.min(6, decMatch[1]!.length) : 0
  if (unquoted.includes('%')) {
    return { kind: 'percent', decimals }
  }
  currencySymbol ??= normalizeCurrencySymbol(unquoted)
  if (currencySymbol && /[#0?]/.test(unquoted)) {
    return {
      kind: 'currency',
      symbol: currencySymbol,
      decimals,
      useGrouping: unquoted.includes(',')
    }
  }
  if (/[#0?]/.test(unquoted)) {
    return {
      kind: 'decimal',
      decimals,
      useGrouping: unquoted.includes(','),
      ...(trailingQuoted ? { suffix: trailingQuoted } : {})
    }
  }
  return null
}

/** Parses `xl/styles.xml` into a map from 0-based `cellXfs` index (`s` attr) to percentage/currency format. */
export function parseExcelWorkbookNumberFormats(
  stylesXml: string | null
): ReadonlyMap<number, ExcelNumberFormatStyle> {
  const styleNumberFormats = new Map<number, ExcelNumberFormatStyle>()
  if (!stylesXml) {
    return styleNumberFormats
  }
  const customFormats = new Map<number, ExcelNumberFormatStyle>()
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
          if (Number.isInteger(id) && id >= 0) {
            const fmt = classifyCustomExcelNumberFormat(code)
            if (fmt) {
              customFormats.set(id, fmt)
            }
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
              const fmt = customFormats.get(id) ?? classifyBuiltinNumberFormat(id)
              if (fmt) {
                styleNumberFormats.set(idx, fmt)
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
  return styleNumberFormats
}

function formatGroupedNumber(abs: number, decimals: number, useGrouping: boolean): string {
  const rounded = Number(abs.toFixed(Math.max(decimals, 6)))
  const raw = rounded.toFixed(decimals)
  const [intPart = '0', fracPart] = raw.split('.')
  const grouped = useGrouping ? intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : intPart
  return fracPart !== undefined ? `${grouped}.${fracPart}` : grouped
}

export function formatExcelStyledNumber(
  num: number,
  style: ExcelNumberFormatStyle
): string | null {
  if (!Number.isFinite(num)) {
    return null
  }
  if (style.kind === 'percent') {
    const scaled = Number((num * 100).toFixed(Math.max(style.decimals, 6)))
    const fixed = Math.abs(scaled).toFixed(style.decimals)
    const isZero = /^0(?:\.0+)?$/.test(fixed)
    return `${scaled < 0 && !isZero ? '-' : ''}${fixed}%`
  }
  const formatted = formatGroupedNumber(Math.abs(num), style.decimals, style.useGrouping)
  const isZero = /^0(?:,000)*(?:\.0+)?$/.test(formatted)
  const sign = num < 0 && !isZero ? '-' : ''
  if (style.kind === 'currency') {
    return `${sign}${style.symbol}${formatted}`
  }
  return `${sign}${formatted}${style.suffix ?? ''}`
}

/** Formats a column's numeric/date style into a concise, digit-free label for the `[Format]` row under headers. */
export function describeExcelColumnFormat(
  style: ExcelNumberFormatStyle | null | undefined,
  dateKind: ExcelDateStyleKind | null | undefined
): string | null {
  if (dateKind === 'date') { return 'date(YYYY-MM-DD)' }
  if (dateKind === 'datetime') { return 'datetime(YYYY-MM-DD HH:MM)' }
  if (dateKind === 'time') { return 'time(HH:MM)' }
  if (!style) { return null }
  const frac = style.decimals > 0 ? `.${'#'.repeat(style.decimals)}` : ''
  if (style.kind === 'percent') { return `percent(#${frac}%)` }
  const intPat = style.useGrouping ? '#,###' : '#'
  if (style.kind === 'currency') { return `currency(${style.symbol}, ${intPat}${frac})` }
  const suffix = style.suffix ? ` ${style.suffix}` : ''
  return style.decimals === 0
    ? `integer(${intPat})${suffix}`
    : `decimal(${intPat}${frac})${suffix}`
}
