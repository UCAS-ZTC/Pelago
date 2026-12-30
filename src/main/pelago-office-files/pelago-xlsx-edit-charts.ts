// Chart <c:f> reference shifting, chart cache refresh, workbook XML & definedNames updating.
import { decodeXmlEntities, extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { escapeOfficeXml } from './pelago-office-xml'
import { columnIndex } from './pelago-xlsx-cells'
import type { EditableSheet } from './pelago-xlsx-edit-sheet'
import type { EditableStyleSheet } from './pelago-xlsx-edit-styles'
import { shiftFormulaReferences, type RefShiftOp } from './pelago-xlsx-ref-shift'
import { ExcelError } from './pelago-xlsx-values'
import {
  applyXmlSplices,
  findAllElementSpans,
  findDirectChildSpans,
  findRootElementSpan,
  insertBySchemaOrder,
  setXmlAttr,
  WORKBOOK_CHILD_ORDER,
  type XmlSplice
} from './pelago-xlsx-xml-splice'

const F_TAGS = new Set(['f'])
const REF_TAGS = new Set(['numRef', 'strRef'])
const CACHE_TAGS = new Set(['numCache', 'strCache'])
const DEFINED_NAMES_TAGS = new Set(['definedNames'])
const DEFINED_NAME_TAGS = new Set(['definedName'])
const SHEETS_TAGS = new Set(['sheets'])
const SHEET_TAGS = new Set(['sheet'])
const CALC_PR_TAGS = new Set(['calcPr'])
const CHART_RANGE_RE =
  /^(?:'((?:[^']|'')+)'|([^'!]+))!\$?([A-Za-z]{1,3})\$?(\d{1,7})(?::\$?([A-Za-z]{1,3})\$?(\d{1,7}))?$/

/** Shifts all `<c:f>` formulas inside a chart XML (`xl/charts/chartN.xml`). */
export function shiftChartFormulasXml(
  chartXml: string,
  op: RefShiftOp,
  sheetOrder: readonly string[]
): { xml: string; changed: boolean; refErrors: string[] } {
  const fSpans = findAllElementSpans(chartXml, F_TAGS)
  const splices: XmlSplice[] = []
  const refErrors: string[] = []
  for (const f of fSpans) {
    if (!f.inner) { continue }
    const raw = decodeXmlEntities(f.inner).trim()
    const res = shiftFormulaReferences(raw, null, op, sheetOrder)
    if (res.changed) {
      splices.push({ start: f.openEnd, end: f.closeStart, replacement: escapeOfficeXml(res.formula) })
      if (res.refError) { refErrors.push(`chart reference (${raw} -> ${res.formula})`) }
    }
  }
  if (splices.length === 0) { return { xml: chartXml, changed: false, refErrors: [] } }
  return { xml: applyXmlSplices(chartXml, splices), changed: true, refErrors }
}

/** Rebuilds or drops stale `<c:numCache>` / `<c:strCache>` inside a chart when referenced sheets changed. */
export function refreshChartCachesXml(
  chartXml: string,
  sheets: readonly EditableSheet[],
  styles: EditableStyleSheet,
  modifiedSheetNames: ReadonlySet<string>
): { xml: string; changed: boolean } {
  const refSpans = findAllElementSpans(chartXml, REF_TAGS)
  const splices: XmlSplice[] = []
  for (const refEl of refSpans) {
    if (!refEl.inner) { continue }
    const fEl = findDirectChildSpans(refEl.inner, F_TAGS)[0]
    if (!fEl?.inner) { continue }
    const formula = decodeXmlEntities(fEl.inner).trim()
    const m = CHART_RANGE_RE.exec(formula)
    const cacheEl = findDirectChildSpans(refEl.inner, CACHE_TAGS)[0]
    if (!m) {
      if (formula.includes('#REF!') && cacheEl) {
        splices.push({ start: refEl.openEnd + cacheEl.start, end: refEl.openEnd + cacheEl.end, replacement: '' })
      }
      continue
    }
    const targetName = (m[1]?.replaceAll("''", "'") ?? m[2]!).trim()
    if (!modifiedSheetNames.has(targetName.toLowerCase())) { continue }
    const sheet = sheets.find((s) => s.name.toLowerCase() === targetName.toLowerCase())
    if (!sheet) { continue }
    const c1 = columnIndex(m[3]!)
    const r1 = Number.parseInt(m[4]!, 10)
    const c2 = m[5] ? columnIndex(m[5]) : c1
    const r2 = m[6] ? Number.parseInt(m[6], 10) : r1
    const top = Math.min(r1, r2)
    const bottom = Math.max(r1, r2)
    const left = Math.min(c1, c2)
    const right = Math.max(c1, c2)
    const total = (bottom - top + 1) * (right - left + 1)
    if (total <= 0 || total > 10_000) { continue }

    let hasUncalculated = false
    const pts: { idx: number; val: string; isNum: boolean; fmt?: string }[] = []
    let idx = 0
    for (let r = top; r <= bottom; r += 1) {
      for (let c = left; c <= right; c += 1) {
        const cell = sheet.getCell(r, c)
        if (cell && cell.kind === 'formula' && cell.value === undefined) {
          hasUncalculated = true
        } else if (cell && cell.kind !== 'blank' && cell.value !== undefined) {
          const valStr =
            cell.value instanceof ExcelError
              ? cell.value.code
              : typeof cell.value === 'boolean'
                ? String(cell.value).toUpperCase()
                : String(cell.value)
          pts.push({
            idx,
            val: valStr,
            isNum: typeof cell.value === 'number' && Number.isFinite(cell.value),
            fmt: styles.formatCodeOf(cell.styleIdx)
          })
        }
        idx += 1
      }
    }

    if (hasUncalculated) {
      if (cacheEl) {
        splices.push({ start: refEl.openEnd + cacheEl.start, end: refEl.openEnd + cacheEl.end, replacement: '' })
      }
      continue
    }
    const isNumRef = refEl.localName === 'numRef'
    const prefix = refEl.tagName.includes(':') ? `${refEl.tagName.split(':')[0]}:` : ''
    let nextCache: string
    if (isNumRef) {
      const fmt = pts.find((p) => p.fmt)?.fmt ?? 'General'
      const body = pts
        .filter((p) => p.isNum)
        .map((p) => `<${prefix}pt idx="${p.idx}"><${prefix}v>${p.val}</${prefix}v></${prefix}pt>`)
        .join('')
      nextCache = `<${prefix}numCache><${prefix}formatCode>${escapeOfficeXml(fmt)}</${prefix}formatCode><${prefix}ptCount val="${total}"/>${body}</${prefix}numCache>`
    } else {
      const body = pts
        .filter((p) => p.val.length > 0)
        .map((p) => `<${prefix}pt idx="${p.idx}"><${prefix}v>${escapeOfficeXml(p.val)}</${prefix}v></${prefix}pt>`)
        .join('')
      nextCache = `<${prefix}strCache><${prefix}ptCount val="${total}"/>${body}</${prefix}strCache>`
    }
    if (cacheEl) {
      const orig = refEl.inner.slice(cacheEl.start, cacheEl.end)
      if (orig !== nextCache) {
        splices.push({ start: refEl.openEnd + cacheEl.start, end: refEl.openEnd + cacheEl.end, replacement: nextCache })
      }
    } else {
      splices.push({ start: refEl.closeStart, end: refEl.closeStart, replacement: nextCache })
    }
  }
  if (splices.length === 0) { return { xml: chartXml, changed: false } }
  return { xml: applyXmlSplices(chartXml, splices), changed: true }
}

export type DefinedNameEntry = {
  attrs: string
  name: string
  localSheetId?: number
  expr: string
  introducedRefError?: boolean
}

export function parseWorkbookDefinedNames(wbXml: string): DefinedNameEntry[] {
  const root = findRootElementSpan(wbXml)
  if (!root?.inner) { return [] }
  const block = findDirectChildSpans(root.inner, DEFINED_NAMES_TAGS)[0]
  if (!block?.inner) { return [] }
  const out: DefinedNameEntry[] = []
  for (const el of findDirectChildSpans(block.inner, DEFINED_NAME_TAGS)) {
    const name = extractXmlAttr(el.attrs, 'name') ?? ''
    const localRaw = extractXmlAttr(el.attrs, 'localSheetId')
    const localId = localRaw !== null ? Number.parseInt(localRaw, 10) : Number.NaN
    out.push({
      attrs: el.attrs,
      name,
      ...(Number.isInteger(localId) ? { localSheetId: localId } : {}),
      expr: el.inner ? decodeXmlEntities(el.inner) : ''
    })
  }
  return out
}

/** Shifts all `<definedName>` expressions (Print_Area, Print_Titles, _FilterDatabase, user named ranges). */
export function shiftDefinedNames(
  entries: DefinedNameEntry[],
  op: RefShiftOp,
  sheetOrder: readonly string[],
  options: { expandFilterRightAt?: number } = {}
): { entries: DefinedNameEntry[]; changed: boolean; refErrors: string[] } {
  const next: DefinedNameEntry[] = []
  let changed = false
  const refErrors: string[] = []
  for (const entry of entries) {
    const isFilterDb = entry.name === '_xlnm._FilterDatabase'
    const isPrintBuiltin = entry.name === '_xlnm.Print_Area' || entry.name === '_xlnm.Print_Titles'
    const defaultSheet =
      entry.localSheetId !== undefined ? (sheetOrder[entry.localSheetId] ?? null) : null
    // A new last column belongs to what is filtered and to what is printed.
    const isWidened = isFilterDb || entry.name === '_xlnm.Print_Area'
    const effectiveOp =
      isWidened && op.kind === 'insert_col' && options.expandFilterRightAt !== undefined
        ? { ...op, expandEndCol: options.expandFilterRightAt }
        : op
    const res = shiftFormulaReferences(entry.expr, defaultSheet, effectiveOp, sheetOrder)
    if (res.changed) {
      changed = true
      if (res.refError && (isFilterDb || isPrintBuiltin)) {
        // Drop dead built-in print/filter area when its entire region is deleted.
        continue
      }
      if (res.refError) {
        entry.introducedRefError = true
        refErrors.push(`definedName "${entry.name}" (${entry.expr} -> ${res.formula})`)
      }
      next.push({ ...entry, expr: res.formula })
    } else {
      next.push(entry)
    }
  }
  return { entries: next, changed, refErrors }
}

/** Surgically updates `<sheets>`, `<definedNames>`, and `<calcPr fullCalcOnLoad="1"/>` in `xl/workbook.xml`. */
export function patchWorkbookXml(args: {
  wbXml: string
  sheetRenames?: ReadonlyMap<string, string>
  addedSheets?: readonly { name: string; sheetId: number; rId: string }[]
  definedNames?: readonly DefinedNameEntry[]
  definedNamesDirty: boolean
  setFullCalcOnLoad: boolean
}): { xml: string; changed: boolean } {
  const root = findRootElementSpan(args.wbXml)
  if (!root || root.inner === null) { return { xml: args.wbXml, changed: false } }
  let inner = root.inner
  let changed = false

  if ((args.sheetRenames && args.sheetRenames.size > 0) || (args.addedSheets && args.addedSheets.length > 0)) {
    const sheetsSpan = findDirectChildSpans(inner, SHEETS_TAGS)[0]
    if (sheetsSpan?.inner !== null && sheetsSpan?.inner !== undefined) {
      let sheetsInner = sheetsSpan.inner
      if (args.sheetRenames && args.sheetRenames.size > 0) {
        const splices: XmlSplice[] = []
        for (const sEl of findDirectChildSpans(sheetsInner, SHEET_TAGS)) {
          const curName = extractXmlAttr(sEl.attrs, 'name') ?? ''
          const renamed = args.sheetRenames.get(curName.toLowerCase())
          if (renamed !== undefined && renamed !== curName) {
            const nextAttrs = setXmlAttr(sEl.attrs, 'name', renamed)
            const rep = sEl.inner === null ? `<${sEl.tagName}${nextAttrs}/>` : `<${sEl.tagName}${nextAttrs}>${sEl.inner}</${sEl.tagName}>`
            splices.push({ start: sEl.start, end: sEl.end, replacement: rep })
          }
        }
        if (splices.length > 0) { sheetsInner = applyXmlSplices(sheetsInner, splices); changed = true }
      }
      if (args.addedSheets && args.addedSheets.length > 0) {
        const extra = args.addedSheets
          .map((s) => `<sheet name="${escapeOfficeXml(s.name)}" sheetId="${s.sheetId}" r:id="${escapeOfficeXml(s.rId)}"/>`)
          .join('')
        sheetsInner += extra
        changed = true
      }
      if (changed) {
        inner = `${inner.slice(0, sheetsSpan.openEnd)}${sheetsInner}${inner.slice(sheetsSpan.closeStart)}`
      }
    }
  }

  if (args.definedNamesDirty && args.definedNames) {
    const dnSpan = findDirectChildSpans(inner, DEFINED_NAMES_TAGS)[0]
    const built =
      args.definedNames.length > 0
        ? `<definedNames>${args.definedNames
            .map((d) => `<definedName${d.attrs}>${escapeOfficeXml(d.expr)}</definedName>`)
            .join('')}</definedNames>`
        : ''
    if (dnSpan) { inner = `${inner.slice(0, dnSpan.start)}${built}${inner.slice(dnSpan.end)}` }
    else if (built) { inner = insertBySchemaOrder(inner, WORKBOOK_CHILD_ORDER, 'definedNames', built) }
    changed = true
  }

  if (args.setFullCalcOnLoad) {
    const calcSpan = findDirectChildSpans(inner, CALC_PR_TAGS)[0]
    if (calcSpan) {
      if (extractXmlAttr(calcSpan.attrs, 'fullCalcOnLoad') !== '1') {
        const nextAttrs = setXmlAttr(calcSpan.attrs, 'fullCalcOnLoad', '1')
        const rep = calcSpan.inner === null ? `<${calcSpan.tagName}${nextAttrs}/>` : `<${calcSpan.tagName}${nextAttrs}>${calcSpan.inner}</${calcSpan.tagName}>`
        inner = `${inner.slice(0, calcSpan.start)}${rep}${inner.slice(calcSpan.end)}`
        changed = true
      }
    } else {
      inner = insertBySchemaOrder(inner, WORKBOOK_CHILD_ORDER, 'calcPr', '<calcPr calcId="191029" fullCalcOnLoad="1"/>')
      changed = true
    }
  }

  if (!changed) { return { xml: args.wbXml, changed: false } }
  return { xml: `${args.wbXml.slice(0, root.openEnd)}${inner}${args.wbXml.slice(root.closeStart)}`, changed: true }
}
