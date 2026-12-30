// Worksheet <cols> interval manipulation and <mergeCells> / A1 bounds helpers.
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { escapeOfficeXml } from './pelago-office-xml'
import { columnIndex } from './pelago-xlsx-cells'
import { findDirectChildSpans, setXmlAttr } from './pelago-xlsx-xml-splice'

export type ColSpanDef = { min: number; max: number; attrs: string }

const COL_TAGS = new Set(['col'])
const MERGE_CELL_TAGS = new Set(['mergeCell'])
const A1_BOUNDS_RE = /^([A-Za-z]{1,3})(\d{1,7})(?::([A-Za-z]{1,3})(\d{1,7}))?$/

export function parseA1Bounds(
  ref: string
): { top: number; bottom: number; left: number; right: number } | null {
  const m = A1_BOUNDS_RE.exec(ref.trim())
  if (!m) { return null }
  const c1 = columnIndex(m[1]!)
  const r1 = Number.parseInt(m[2]!, 10)
  const c2 = m[3] ? columnIndex(m[3]) : c1
  const r2 = m[4] ? Number.parseInt(m[4], 10) : r1
  return {
    top: Math.min(r1, r2),
    bottom: Math.max(r1, r2),
    left: Math.min(c1, c2),
    right: Math.max(c1, c2)
  }
}

export function parseColsXml(colsInner: string | null): ColSpanDef[] {
  if (!colsInner) { return [] }
  const out: ColSpanDef[] = []
  for (const el of findDirectChildSpans(colsInner, COL_TAGS)) {
    const min = Number.parseInt(extractXmlAttr(el.attrs, 'min') ?? '', 10)
    const max = Number.parseInt(extractXmlAttr(el.attrs, 'max') ?? '', 10)
    if (Number.isInteger(min) && Number.isInteger(max) && min >= 1 && max >= min) {
      out.push({ min, max, attrs: el.attrs })
    }
  }
  return out
}

export function serializeColsXml(cols: readonly ColSpanDef[]): string {
  if (cols.length === 0) { return '' }
  const sorted = [...cols].sort((a, b) => a.min - b.min || a.max - b.max)
  return `<cols>${sorted
    .map((c) => {
      const a = setXmlAttr(setXmlAttr(c.attrs, 'min', String(c.min)), 'max', String(c.max))
      return `<col${a}/>`
    })
    .join('')}</cols>`
}

export function setColWidthInList(cols: ColSpanDef[], col1: number, width: number): ColSpanDef[] {
  const next: ColSpanDef[] = []
  let placed = false
  const makeEntry = (baseAttrs: string): ColSpanDef => ({
    min: col1,
    max: col1,
    attrs: setXmlAttr(
      setXmlAttr(setXmlAttr(setXmlAttr(baseAttrs, 'min', String(col1)), 'max', String(col1)), 'width', String(width)),
      'customWidth',
      '1'
    )
  })
  for (const c of cols) {
    if (col1 < c.min || col1 > c.max) { next.push(c); continue }
    if (c.min < col1) { next.push({ min: c.min, max: col1 - 1, attrs: c.attrs }) }
    next.push(makeEntry(c.attrs))
    placed = true
    if (col1 < c.max) { next.push({ min: col1 + 1, max: c.max, attrs: c.attrs }) }
  }
  if (!placed) { next.push(makeEntry('')) }
  return next.sort((a, b) => a.min - b.min)
}

export function shiftColsOnInsert(cols: ColSpanDef[], col1: number, width?: number): ColSpanDef[] {
  const next: ColSpanDef[] = []
  for (const c of cols) {
    if (c.max < col1) {
      next.push(c)
    } else if (c.min >= col1) {
      const nMin = c.min + 1
      const nMax = Math.min(16_384, c.max + 1)
      if (nMin <= 16_384) { next.push({ min: nMin, max: nMax, attrs: c.attrs }) }
    } else {
      next.push({ min: c.min, max: col1 - 1, attrs: c.attrs })
      const nMax = Math.min(16_384, c.max + 1)
      if (col1 + 1 <= nMax) { next.push({ min: col1 + 1, max: nMax, attrs: c.attrs }) }
    }
  }
  return width !== undefined ? setColWidthInList(next, col1, width) : next
}

export function shiftColsOnDelete(cols: ColSpanDef[], col1: number): ColSpanDef[] {
  const next: ColSpanDef[] = []
  for (const c of cols) {
    if (c.max < col1) {
      next.push(c)
    } else if (c.min > col1) {
      next.push({ min: c.min - 1, max: c.max - 1, attrs: c.attrs })
    } else if (c.min < c.max) {
      next.push({ min: c.min, max: c.max - 1, attrs: c.attrs })
    }
  }
  return next
}

export function parseMergesXml(mergeCellsInner: string | null): string[] {
  if (!mergeCellsInner) { return [] }
  const out: string[] = []
  for (const el of findDirectChildSpans(mergeCellsInner, MERGE_CELL_TAGS)) {
    const ref = extractXmlAttr(el.attrs, 'ref')?.trim()
    if (ref) { out.push(ref) }
  }
  return out
}

export function serializeMergesXml(merges: readonly string[]): string {
  if (merges.length === 0) { return '' }
  return `<mergeCells count="${merges.length}">${merges
    .map((ref) => `<mergeCell ref="${escapeOfficeXml(ref)}"/>`)
    .join('')}</mergeCells>`
}
