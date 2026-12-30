// PivotTable refusal guards and OOXML Table (xl/tables/tableN.xml) shifting & header syncing.
import { decodeXmlEntities, extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { escapeOfficeXml, OfficeInputError } from './pelago-office-xml'
import { parseA1Bounds } from './pelago-xlsx-edit-cols'
import { shiftA1Range, shiftFormulaReferences, type RefShiftOp } from './pelago-xlsx-ref-shift'
import { parsePartRelationships, relsPathForPart } from './pelago-xlsx-xml-rels'
import {
  applyXmlSplices,
  findAllElementSpans,
  findDirectChildSpans,
  findRootElementSpan,
  setXmlAttr,
  type XmlSplice
} from './pelago-xlsx-xml-splice'

export type PivotTableGuard = {
  pivotPath: string
  hostSheet: string
  locationRef: string | null
  sourceSheet: string | null
  sourceRef: string | null
  sourceName: string | null
}

const WS_SOURCE_TAGS = new Set(['worksheetSource'])
const LOCATION_TAGS = new Set(['location'])
const TABLE_COL_TAGS = new Set(['tableColumn'])
const TABLE_COLS_TAGS = new Set(['tableColumns'])
const TABLE_AF_TAGS = new Set(['autoFilter'])
const TABLE_FORMULA_TAGS = new Set(['calculatedColumnFormula', 'totalsRowFormula'])

/** Scans pivotTables and pivotCacheDefinitions linked from worksheets to protect them from unsafe edits. */
export function collectPivotTableGuards(
  sheets: readonly { name: string; path: string }[],
  readXml: (path: string) => string | null
): PivotTableGuard[] {
  const guards: PivotTableGuard[] = []
  for (const sheet of sheets) {
    const rels = parsePartRelationships(readXml(relsPathForPart(sheet.path)), sheet.path)
    for (const rel of rels) {
      if (!rel.type.toLowerCase().endsWith('/pivottable') || !rel.resolvedPath) { continue }
      const ptXml = readXml(rel.resolvedPath)
      if (!ptXml) { continue }
      const locEl = findAllElementSpans(ptXml, LOCATION_TAGS)[0]
      const locationRef = locEl ? extractXmlAttr(locEl.attrs, 'ref')?.trim() ?? null : null
      const ptRels = parsePartRelationships(readXml(relsPathForPart(rel.resolvedPath)), rel.resolvedPath)
      let sourceSheet: string | null = null
      let sourceRef: string | null = null
      let sourceName: string | null = null
      for (const pRel of ptRels) {
        if (!pRel.type.toLowerCase().includes('pivotcachedefinition') || !pRel.resolvedPath) { continue }
        const cacheXml = readXml(pRel.resolvedPath)
        if (!cacheXml) { continue }
        const wsSrc = findAllElementSpans(cacheXml, WS_SOURCE_TAGS)[0]
        if (wsSrc) {
          sourceSheet = extractXmlAttr(wsSrc.attrs, 'sheet')?.trim() ?? null
          sourceRef = extractXmlAttr(wsSrc.attrs, 'ref')?.trim() ?? null
          sourceName = extractXmlAttr(wsSrc.attrs, 'name')?.trim() ?? null
        }
      }
      guards.push({ pivotPath: rel.resolvedPath, hostSheet: sheet.name, locationRef, sourceSheet, sourceRef, sourceName })
    }
  }
  return guards
}

function rangesOverlap(
  a: { top: number; bottom: number; left: number; right: number },
  b: { top: number; bottom: number; left: number; right: number }
): boolean {
  return a.top <= b.bottom && a.bottom >= b.top && a.left <= b.right && a.right >= b.left
}

/** Refuses structural edits, renames, or overlapping cell writes that touch any PivotTable source or output. */
export function assertNotBlockedByPivot(
  guards: readonly PivotTableGuard[],
  targetSheet: string,
  kind: 'structural' | 'rename' | 'cells',
  cellBox?: { top: number; bottom: number; left: number; right: number }
): void {
  const low = targetSheet.toLowerCase()
  for (const g of guards) {
    const hitsSource = g.sourceSheet !== null && g.sourceSheet.toLowerCase() === low
    const hitsHost = g.hostSheet.toLowerCase() === low
    if (kind === 'rename' && (hitsSource || hitsHost)) {
      throw new OfficeInputError(
        `Cannot rename sheet "${targetSheet}" because a PivotTable on "${g.hostSheet}" references it. Edit a copy without PivotTables, or update the PivotTable in Excel.`
      )
    }
    if (kind === 'structural' && (hitsSource || hitsHost)) {
      const detail = hitsSource
        ? `reads its data from "${g.sourceSheet}"${g.sourceRef ? ` (${g.sourceRef})` : ''}`
        : `sits on "${g.hostSheet}"${g.locationRef ? ` (${g.locationRef})` : ''}`
      throw new OfficeInputError(
        `Cannot insert or delete rows/columns on sheet "${targetSheet}" because a PivotTable ${detail}.`
      )
    }
    if (kind === 'cells' && cellBox) {
      if (hitsHost && g.locationRef) {
        const loc = parseA1Bounds(g.locationRef)
        if (loc && rangesOverlap(cellBox, loc)) {
          throw new OfficeInputError(
            `Cannot write into ${g.locationRef} on sheet "${targetSheet}" because a PivotTable occupies that area.`
          )
        }
      }
      if (hitsSource && g.sourceRef) {
        const src = parseA1Bounds(g.sourceRef)
        if (src && rangesOverlap(cellBox, src)) {
          throw new OfficeInputError(
            `Cannot edit ${g.sourceRef} on sheet "${targetSheet}" because a PivotTable on "${g.hostSheet}" uses it as its data source (Excel PivotCaches cannot be safely refreshed offline).`
          )
        }
      }
    }
  }
}

/** Shifts an OOXML Table part (`xl/tables/tableN.xml`) ref, autoFilter, columns, and table formulas. */
export function shiftTablePartXml(
  tableXml: string,
  sheetName: string,
  op: RefShiftOp,
  sheetOrder: readonly string[],
  options: { insertedColHeader?: string; expandRightAt?: number } = {}
): { xml: string; changed: boolean; refErrors: string[] } {
  const root = findRootElementSpan(tableXml)
  if (!root || root.inner === null) { return { xml: tableXml, changed: false, refErrors: [] } }
  const tableName = extractXmlAttr(root.attrs, 'name') ?? 'Table'
  const oldRef = extractXmlAttr(root.attrs, 'ref')?.trim()
  const isSelf = op.kind !== 'rename_sheet' && op.sheet.toLowerCase() === sheetName.toLowerCase()
  let nextRootAttrs = root.attrs
  let inner = root.inner
  let changed = false
  const refErrors: string[] = []

  if (isSelf && oldRef) {
    const oldBounds = parseA1Bounds(oldRef)
    const effectiveOp =
      op.kind === 'insert_col' && options.expandRightAt !== undefined && oldBounds && oldBounds.right === options.expandRightAt
        ? { ...op, expandEndCol: options.expandRightAt }
        : op
    const shifted = shiftA1Range(oldRef, effectiveOp, { forceExpandRange: true })
    if (!shifted.ref) {
      throw new OfficeInputError(`This edit would delete the entire Excel Table "${tableName}" (${oldRef}) on sheet "${sheetName}".`)
    }
    if (shifted.changed) { nextRootAttrs = setXmlAttr(nextRootAttrs, 'ref', shifted.ref); changed = true }
    const afSpan = findDirectChildSpans(inner, TABLE_AF_TAGS)[0]
    if (afSpan) {
      const afRef = extractXmlAttr(afSpan.attrs, 'ref')?.trim()
      if (afRef) {
        const afShift = shiftA1Range(afRef, effectiveOp, { forceExpandRange: true })
        if (afShift.changed && afShift.ref) {
          const nextAfAttrs = setXmlAttr(afSpan.attrs, 'ref', afShift.ref)
          const rep = afSpan.inner === null ? `<${afSpan.tagName}${nextAfAttrs}/>` : `<${afSpan.tagName}${nextAfAttrs}>${afSpan.inner}</${afSpan.tagName}>`
          inner = `${inner.slice(0, afSpan.start)}${rep}${inner.slice(afSpan.end)}`
          changed = true
        }
      }
    }
    if (oldBounds && (op.kind === 'insert_col' || op.kind === 'delete_col')) {
      const colsSpan = findDirectChildSpans(inner, TABLE_COLS_TAGS)[0]
      const newBounds = parseA1Bounds(shifted.ref)
      if (colsSpan?.inner && newBounds) {
        const colItems = findDirectChildSpans(colsSpan.inner, TABLE_COL_TAGS).map((c) => colsSpan.inner!.slice(c.start, c.end))
        const oldWidth = oldBounds.right - oldBounds.left + 1
        const newWidth = newBounds.right - newBounds.left + 1
        if (op.kind === 'insert_col' && newWidth === oldWidth + 1) {
          const relPos = Math.max(0, Math.min(colItems.length, op.at - oldBounds.left))
          let maxId = 0
          const usedNames = new Set<string>()
          for (const item of colItems) {
            const s = findRootElementSpan(item)
            if (!s) { continue }
            const id = Number.parseInt(extractXmlAttr(s.attrs, 'id') ?? '', 10)
            if (Number.isInteger(id) && id > maxId) { maxId = id }
            const nm = extractXmlAttr(s.attrs, 'name')
            if (nm) { usedNames.add(nm.toLowerCase()) }
          }
          let colTitle = (options.insertedColHeader ?? '').trim() || `Column${maxId + 1}`
          let suffix = 2
          while (usedNames.has(colTitle.toLowerCase())) { colTitle = `${colTitle}${suffix}`; suffix += 1 }
          colItems.splice(relPos, 0, `<tableColumn id="${maxId + 1}" name="${escapeOfficeXml(colTitle)}"/>`)
          const nextColsAttrs = setXmlAttr(colsSpan.attrs, 'count', String(colItems.length))
          inner = `${inner.slice(0, colsSpan.start)}<${colsSpan.tagName}${nextColsAttrs}>${colItems.join('')}</${colsSpan.tagName}>${inner.slice(colsSpan.end)}`
          changed = true
        } else if (op.kind === 'delete_col' && newWidth === oldWidth - 1 && op.col >= oldBounds.left && op.col <= oldBounds.right) {
          const relPos = op.col - oldBounds.left
          if (relPos >= 0 && relPos < colItems.length) {
            colItems.splice(relPos, 1)
            const nextColsAttrs = setXmlAttr(colsSpan.attrs, 'count', String(colItems.length))
            inner = `${inner.slice(0, colsSpan.start)}<${colsSpan.tagName}${nextColsAttrs}>${colItems.join('')}</${colsSpan.tagName}>${inner.slice(colsSpan.end)}`
            changed = true
          }
        }
      }
    }
  }

  const fSplices: XmlSplice[] = []
  for (const f of findAllElementSpans(inner, TABLE_FORMULA_TAGS)) {
    if (!f.inner) { continue }
    const raw = decodeXmlEntities(f.inner)
    const res = shiftFormulaReferences(raw, sheetName, op, sheetOrder)
    if (res.changed) {
      changed = true
      fSplices.push({ start: f.openEnd, end: f.closeStart, replacement: escapeOfficeXml(res.formula) })
      if (res.refError) { refErrors.push(`table "${tableName}" formula (${raw} -> ${res.formula})`) }
    }
  }
  if (fSplices.length > 0) { inner = applyXmlSplices(inner, fSplices) }
  if (!changed) { return { xml: tableXml, changed: false, refErrors: [] } }
  return {
    xml: `${tableXml.slice(0, root.start)}<${root.tagName}${nextRootAttrs}>${inner}</${root.tagName}>${tableXml.slice(root.end)}`,
    changed: true,
    refErrors
  }
}

/** Keeps `<tableColumn name="..."/>` in sync when a cell edit changes a Table's header row cell. */
export function syncTableHeaderNameXml(
  tableXml: string,
  row1: number,
  col0: number,
  newHeaderText: string
): { xml: string; changed: boolean } {
  const root = findRootElementSpan(tableXml)
  if (!root?.inner) { return { xml: tableXml, changed: false } }
  const headerRowCount = Number.parseInt(extractXmlAttr(root.attrs, 'headerRowCount') ?? '1', 10)
  if (headerRowCount === 0) { return { xml: tableXml, changed: false } }
  const ref = extractXmlAttr(root.attrs, 'ref')?.trim()
  const bounds = ref ? parseA1Bounds(ref) : null
  if (!bounds || row1 !== bounds.top || col0 < bounds.left || col0 > bounds.right) {
    return { xml: tableXml, changed: false }
  }
  const colsSpan = findDirectChildSpans(root.inner, TABLE_COLS_TAGS)[0]
  if (!colsSpan?.inner) { return { xml: tableXml, changed: false } }
  const items = findDirectChildSpans(colsSpan.inner, TABLE_COL_TAGS)
  const target = items[col0 - bounds.left]
  if (!target) { return { xml: tableXml, changed: false } }
  const cleanName = newHeaderText.trim() || `Column${col0 - bounds.left + 1}`
  if (extractXmlAttr(target.attrs, 'name') === cleanName) { return { xml: tableXml, changed: false } }
  const nextAttrs = setXmlAttr(target.attrs, 'name', cleanName)
  const rep = target.inner === null ? `<${target.tagName}${nextAttrs}/>` : `<${target.tagName}${nextAttrs}>${target.inner}</${target.tagName}>`
  const nextColsInner = `${colsSpan.inner.slice(0, target.start)}${rep}${colsSpan.inner.slice(target.end)}`
  const absStart = root.openEnd + colsSpan.openEnd
  const absEnd = root.openEnd + colsSpan.closeStart
  return { xml: `${tableXml.slice(0, absStart)}${nextColsInner}${tableXml.slice(absEnd)}`, changed: true }
}
