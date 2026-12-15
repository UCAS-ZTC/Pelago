// Pure-TS zero-dependency XLSX workbook extractor for Pelago 0-Token Source Grounding (linear O(N) XML scan).
import { posix } from 'node:path'
import { PELAGO_ARTIFACT_MAX_SOURCE_BYTES } from '../../shared/ztc-bots/pelago-verified-artifact-contract'
import { sha256Buffer } from './pelago-document-source-constants'
import { cleanInlineCell } from './pelago-ooxml-source-parser'
import {
  decodeXmlEntities,
  extractXmlAttr,
  scanXmlElements,
  stripXmlElements
} from './pelago-ooxml-xml-scan'
import {
  formatExcelSerialDate,
  parseExcelWorkbookDateStyles,
  type ExcelWorkbookDateStyles
} from './pelago-xlsx-dates'
import { openOoxmlZipArchive } from './pelago-ooxml-zip'

export const XLSX_MEDIA_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const MAX_XLSX_SHEETS = 32
const MAX_XLSX_ROWS_PER_SHEET = 2_000
const MAX_XLSX_COLS = 64
const MAX_XLSX_CELLS_PER_ROW = 512
const MAX_XLSX_SHARED_STRINGS = 100_000

const SI_TAGS = new Set(['si'])
const T_TAGS = new Set(['t'])
const RPH_TAGS = new Set(['rPh'])
const REL_TAGS = new Set(['Relationship'])
const SHEET_TAGS = new Set(['sheet'])
const ROW_TAGS = new Set(['row'])
const CELL_TAGS = new Set(['c'])
const VAL_TAGS = new Set(['v'])

function parseSharedStrings(xml: string | null): string[] {
  if (!xml) {
    return []
  }
  const strings: string[] = []
  scanXmlElements(
    xml,
    SI_TAGS,
    (si) => {
      if (strings.length >= MAX_XLSX_SHARED_STRINGS) {
        return false
      }
      if (!si.inner) {
        strings.push('')
        return true
      }
      // Strip Excel CJK phonetic guide runs (`<rPh>...</rPh>`) so furigana/ruby text never corrupts cell values.
      const cleanInner = stripXmlElements(si.inner, RPH_TAGS)
      let val = ''
      scanXmlElements(cleanInner, T_TAGS, (t) => {
        if (t.inner) {
          val += decodeXmlEntities(t.inner)
        }
      })
      strings.push(val)
      return true
    },
    MAX_XLSX_SHARED_STRINGS
  )
  return strings
}

function colLettersToZeroIndex(ref: string): number {
  let idx = 0
  let len = 0
  for (let i = 0; i < ref.length; i += 1) {
    const code = ref.charCodeAt(i)
    const upper = code >= 97 && code <= 122 ? code - 32 : code
    if (upper < 65 || upper > 90) {
      break
    }
    idx = idx * 26 + (upper - 64)
    len += 1
  }
  return len === 0 ? -1 : idx - 1
}

function normalizeWorkbookRelTarget(rawTarget: string): string | null {
  const slashed = rawTarget.replace(/\\/g, '/').trim()
  if (!slashed) {
    return null
  }
  const joined = slashed.startsWith('/') ? slashed.slice(1) : posix.join('xl', slashed)
  const normalized = posix.normalize(joined).replace(/^\/+/, '')
  if (!normalized || normalized === '.' || normalized.startsWith('..')) {
    return null
  }
  return normalized
}

function sheetFallbackNumericKey(entryPath: string): number {
  const m = /sheet(\d+)\.xml$/i.exec(entryPath)
  return m ? Number.parseInt(m[1]!, 10) : Number.MAX_SAFE_INTEGER
}

function resolveWorkbookSheets(
  zip: ReturnType<typeof openOoxmlZipArchive>,
  wbXml: string | null
): { name: string; path: string }[] {
  const relsXml = zip.readXmlEntry('xl/_rels/workbook.xml.rels')
  const relTargets = new Map<string, string>()
  if (relsXml) {
    scanXmlElements(relsXml, REL_TAGS, (el) => {
      const id = extractXmlAttr(el.attrs, 'Id')
      const target = extractXmlAttr(el.attrs, 'Target')
      if (id && target) {
        const norm = normalizeWorkbookRelTarget(target)
        if (norm) {
          relTargets.set(id, norm)
        }
      }
    })
  }
  const sheets: { name: string; path: string }[] = []
  if (wbXml) {
    scanXmlElements(
      wbXml,
      SHEET_TAGS,
      (el) => {
        if (sheets.length >= MAX_XLSX_SHEETS) {
          return false
        }
        const name = cleanInlineCell(
          extractXmlAttr(el.attrs, 'name') || `Sheet${sheets.length + 1}`
        )
        const rId = extractXmlAttr(el.attrs, 'r:id') ?? extractXmlAttr(el.attrs, 'id')
        const path = (rId && relTargets.get(rId)) || `xl/worksheets/sheet${sheets.length + 1}.xml`
        if (zip.hasEntry(path)) {
          sheets.push({ name: name.slice(0, 64), path })
        }
        return true
      },
      MAX_XLSX_SHEETS
    )
  }
  if (sheets.length === 0) {
    const fallback = zip
      .listEntries()
      .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e))
      .sort((a, b) => sheetFallbackNumericKey(a) - sheetFallbackNumericKey(b))
      .slice(0, MAX_XLSX_SHEETS)
    for (let i = 0; i < fallback.length; i += 1) {
      sheets.push({ name: `Sheet${i + 1}`, path: fallback[i]! })
    }
  }
  return sheets
}

function readCellText(
  cellAttrs: string,
  cellBody: string | null,
  sharedStrings: readonly string[],
  dateStyles: ExcelWorkbookDateStyles
): string {
  if (!cellBody) {
    return ''
  }
  const type = extractXmlAttr(cellAttrs, 't') ?? ''
  if (type === 'inlineStr') {
    const cleanBody = stripXmlElements(cellBody, RPH_TAGS)
    let out = ''
    scanXmlElements(cleanBody, T_TAGS, (t) => {
      if (t.inner) {
        out += decodeXmlEntities(t.inner)
      }
    })
    return cleanInlineCell(out)
  }
  const found: { value: string | null } = { value: null }
  scanXmlElements(cellBody, VAL_TAGS, (v) => {
    found.value = v.inner ? decodeXmlEntities(v.inner) : ''
    return false
  })
  const trimmedRaw = found.value?.trim() ?? ''
  if (trimmedRaw.length === 0) {
    return ''
  }
  if (type === 's') {
    const idx = Number.parseInt(trimmedRaw, 10)
    return Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length
      ? cleanInlineCell(sharedStrings[idx]!)
      : ''
  }
  if (type === 'b') {
    return trimmedRaw === '1' ? 'TRUE' : 'FALSE'
  }
  if ((type === '' || type === 'n') && dateStyles.styleDateKinds.size > 0) {
    const styleRaw = extractXmlAttr(cellAttrs, 's')
    const styleIdx = styleRaw ? Number.parseInt(styleRaw, 10) : Number.NaN
    const dateKind = Number.isInteger(styleIdx)
      ? dateStyles.styleDateKinds.get(styleIdx)
      : undefined
    const formatted = dateKind
      ? formatExcelSerialDate(Number(trimmedRaw), dateKind, dateStyles.date1904)
      : null
    if (formatted) {
      return formatted
    }
  }
  return cleanInlineCell(found.value!)
}

function sanitizeSheetRowLine(line: string): string {
  // Prevent a cell value from spoofing a `=== Sheet: ... ===` delimiter parsed by `buildXlsxCellIndex`.
  return /^=== Sheet: .+ ===$/.test(line) ? line.replace(/^===/, '= ==') : line
}

/** Extracts sheet-delimited TSV text from a local `.xlsx` workbook (0-token grounding & cell indexing ready). */
export function extractXlsxGroundingSource(
  data: Uint8Array,
  label = 'workbook.xlsx',
  maxTextBytes = PELAGO_ARTIFACT_MAX_SOURCE_BYTES
): { text: string; mediaType: string; pageCount: number; rawFileSha256: string } {
  const zip = openOoxmlZipArchive(data, label)
  const wbXml = zip.readXmlEntry('xl/workbook.xml')
  const sheets = resolveWorkbookSheets(zip, wbXml)
  if (sheets.length === 0) {
    throw new Error(`"${label}" is not a valid Excel .xlsx workbook (no worksheets found).`)
  }
  const dateStyles = parseExcelWorkbookDateStyles(wbXml, zip.readXmlEntry('xl/styles.xml'))
  const sharedStrings = parseSharedStrings(zip.readXmlEntry('xl/sharedStrings.xml'))
  const outLines: string[] = []
  let byteBudget = maxTextBytes
  const appendLine = (line: string): boolean => {
    const cost = Buffer.byteLength(line, 'utf8') + 1
    if (cost > byteBudget) {
      byteBudget = 0
      return false
    }
    outLines.push(line)
    byteBudget -= cost
    return true
  }

  for (const sheet of sheets) {
    if (byteBudget <= 0) {
      break
    }
    const xml = zip.readXmlEntry(sheet.path)
    if (!xml) {
      continue
    }
    const safeSheetName = sheet.name.replace(/===/g, '').trim() || 'Sheet'
    if (!appendLine(`=== Sheet: ${safeSheetName} ===`)) {
      break
    }
    let expectedRowNum = 1
    let rowCount = 0
    scanXmlElements(xml, ROW_TAGS, (row) => {
      if (rowCount >= MAX_XLSX_ROWS_PER_SHEET || byteBudget <= 0) {
        return false
      }
      const rawRowAttr = extractXmlAttr(row.attrs, 'r')
      const parsedRowNum = rawRowAttr ? Number.parseInt(rawRowAttr, 10) : Number.NaN
      const excelRowNum =
        Number.isInteger(parsedRowNum) && parsedRowNum >= expectedRowNum
          ? parsedRowNum
          : expectedRowNum
      if (!row.inner) {
        return true
      }
      const cols: string[] = []
      let fallbackCol = 0
      scanXmlElements(
        row.inner,
        CELL_TAGS,
        (cell) => {
          const ref = extractXmlAttr(cell.attrs, 'r')
          const colIdx = ref ? colLettersToZeroIndex(ref) : fallbackCol
          fallbackCol = colIdx >= 0 ? colIdx + 1 : fallbackCol + 1
          if (colIdx < 0 || colIdx >= MAX_XLSX_COLS) {
            return true
          }
          const val = readCellText(cell.attrs, cell.inner, sharedStrings, dateStyles)
          if (val) {
            while (cols.length <= colIdx) {
              cols.push('')
            }
            cols[colIdx] = val
          }
          return true
        },
        MAX_XLSX_CELLS_PER_ROW
      )
      if (cols.some(Boolean)) {
        if (excelRowNum > MAX_XLSX_ROWS_PER_SHEET) {
          return false
        }
        while (expectedRowNum < excelRowNum) {
          if (!appendLine('')) {
            return false
          }
          expectedRowNum += 1
          rowCount += 1
        }
        rowCount += 1
        expectedRowNum += 1
        if (!appendLine(sanitizeSheetRowLine(cols.join('\t')))) {
          return false
        }
      }
      return true
    })
  }

  return {
    text: outLines.join('\n'),
    mediaType: XLSX_MEDIA_TYPE,
    pageCount: sheets.length,
    rawFileSha256: sha256Buffer(data)
  }
}
