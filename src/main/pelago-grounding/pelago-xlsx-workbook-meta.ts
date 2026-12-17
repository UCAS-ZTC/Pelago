// Workbook sheet-list & sharedStrings.xml metadata readers for pure-TS XLSX parsing.
import { posix } from 'node:path'
import { cleanInlineCell } from './pelago-ooxml-source-parser'
import {
  decodeXmlEntities,
  extractXmlAttr,
  scanXmlElements,
  stripXmlElements
} from './pelago-ooxml-xml-scan'
import type { OoxmlZipReader } from './pelago-ooxml-zip'

export const MAX_XLSX_SHEETS = 32
const MAX_XLSX_SHARED_STRINGS = 100_000

const SI_TAGS = new Set(['si'])
const T_TAGS = new Set(['t'])
const RPH_TAGS = new Set(['rPh'])
const REL_TAGS = new Set(['Relationship'])
const SHEET_TAGS = new Set(['sheet'])
const MERGE_CELLS_TAGS = new Set(['mergeCells'])
const MERGE_CELL_TAGS = new Set(['mergeCell'])
const MAX_MERGE_RANGES = 2_000
const MAX_CELLS_PER_MERGE = 256

export type WorksheetMergeMap = {
  anchorKeys: ReadonlySet<string>
  followersByRow: ReadonlyMap<number, readonly { col: number; anchorKey: string }[]>
}

export function parseXlsxSharedStrings(xml: string | null): string[] {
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

export function resolveXlsxWorkbookSheets(
  zip: OoxmlZipReader,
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

function parseCellRef(ref: string): { row: number; col: number } | null {
  const m = /^([A-Za-z]{1,3})(\d{1,7})$/.exec(ref.trim())
  if (!m) { return null }
  const letters = m[1]!.toUpperCase()
  let col = 0
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64)
  }
  const row = Number.parseInt(m[2]!, 10)
  return col > 0 && row > 0 ? { row, col: col - 1 } : null
}

/** Parses bounded `<mergeCells><mergeCell ref="A1:C2"/></mergeCells>` ranges for value propagation. */
export function parseWorksheetMergeCells(
  sheetXml: string,
  maxRows: number,
  maxCols: number
): WorksheetMergeMap {
  const anchorKeys = new Set<string>()
  const followersByRow = new Map<number, { col: number; anchorKey: string }[]>()
  if (!sheetXml.includes('mergeCell')) { return { anchorKeys, followersByRow } }
  scanXmlElements(
    sheetXml,
    MERGE_CELLS_TAGS,
    (block) => {
      if (!block.inner) { return false }
      scanXmlElements(
        block.inner,
        MERGE_CELL_TAGS,
        (el) => {
          const ref = extractXmlAttr(el.attrs, 'ref')
          if (!ref) { return true }
          const [startRaw, endRaw] = ref.split(':')
          if (!startRaw || !endRaw) { return true }
          const start = parseCellRef(startRaw)
          const end = parseCellRef(endRaw)
          if (!start || !end || end.row < start.row || end.col < start.col) { return true }
          const clampedEndRow = Math.min(end.row, maxRows)
          const clampedEndCol = Math.min(end.col, maxCols - 1)
          if (start.row > maxRows || start.col >= maxCols) { return true }
          const cellCount = (clampedEndRow - start.row + 1) * (clampedEndCol - start.col + 1)
          if (cellCount <= 1 || cellCount > MAX_CELLS_PER_MERGE) { return true }
          const anchorKey = `${start.row}:${start.col}`
          anchorKeys.add(anchorKey)
          for (let r = start.row; r <= clampedEndRow; r += 1) {
            for (let c = start.col; c <= clampedEndCol; c += 1) {
              if (r === start.row && c === start.col) { continue }
              const list = followersByRow.get(r)
              if (list) { list.push({ col: c, anchorKey }) }
              else { followersByRow.set(r, [{ col: c, anchorKey }]) }
            }
          }
          return true
        },
        MAX_MERGE_RANGES
      )
      return false
    },
    2
  )
  return { anchorKeys, followersByRow }
}
