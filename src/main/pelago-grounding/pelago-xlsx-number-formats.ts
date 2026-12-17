// Pure-TS Excel styles.xml percentage/currency formatter & worksheet <mergeCells> re-export.
import { decodeXmlEntities, extractXmlAttr, scanXmlElements } from './pelago-ooxml-xml-scan'
export { parseWorksheetMergeCells, type WorksheetMergeMap } from './pelago-xlsx-workbook-meta'

export type ExcelNumberFormatStyle =
  | { kind: 'percent'; decimals: number }
  | { kind: 'currency'; symbol: string; decimals: number; useGrouping: boolean }

const NUM_FMTS_TAGS = new Set(['numFmts'])
const NUM_FMT_TAGS = new Set(['numFmt'])
const CELL_XFS_TAGS = new Set(['cellXfs'])
const XF_TAGS = new Set(['xf'])

const MAX_NUM_FMTS = 2_048
const MAX_CELL_XFS = 8_192

function classifyBuiltinNumberFormat(numFmtId: number): ExcelNumberFormatStyle | null {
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
        currencySymbol ??= normalizeCurrencySymbol(quoteBuf)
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
  const raw = decimals > 0 ? rounded.toFixed(decimals) : String(rounded)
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
    const pct = Number((num * 100).toFixed(6))
    return `${Object.is(pct, -0) ? '0' : String(pct)}%`
  }
  const neg = num < 0
  const formatted = formatGroupedNumber(Math.abs(num), style.decimals, style.useGrouping)
  return `${neg ? '-' : ''}${style.symbol}${formatted}`
}
