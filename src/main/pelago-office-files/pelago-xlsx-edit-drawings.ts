// Comments (legacy/threaded/VML) and DrawingML anchor shifting for XLSX row/column mutations.
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { shiftA1Range, type RefShiftOp } from './pelago-xlsx-ref-shift'
import {
  applyXmlSplices,
  findAllElementSpans,
  findDirectChildSpans,
  findRootElementSpan,
  setXmlAttr,
  type XmlSplice
} from './pelago-xlsx-xml-splice'

const COMMENT_TAGS = new Set(['comment'])
const THREADED_COMMENT_TAGS = new Set(['threadedComment'])
const ANCHOR_TAGS = new Set(['twoCellAnchor', 'oneCellAnchor'])
const FROM_TO_TAGS = new Set(['from', 'to'])
const COL_ROW_TAGS = new Set(['col', 'row'])
const VML_SHAPE_TAGS = new Set(['shape'])
const VML_ROW_COL_TAGS = new Set(['Row', 'Column', 'Anchor'])

/** Shifts `<comment ref="..."/>` or `<threadedComment ref="..."/>` positions on row/column changes. */
export function shiftCommentsPartXml(
  xml: string,
  op: Exclude<RefShiftOp, { kind: 'rename_sheet' }>,
  threaded = false
): { xml: string; changed: boolean } {
  const tags = threaded ? THREADED_COMMENT_TAGS : COMMENT_TAGS
  const splices: XmlSplice[] = []
  for (const el of findAllElementSpans(xml, tags)) {
    const ref = extractXmlAttr(el.attrs, 'ref')?.trim()
    if (!ref) { continue }
    const s = shiftA1Range(ref, op)
    if (!s.changed) { continue }
    if (!s.ref) {
      splices.push({ start: el.start, end: el.end, replacement: '' })
    } else {
      const nextAttrs = setXmlAttr(el.attrs, 'ref', s.ref)
      const rep = el.inner === null ? `<${el.tagName}${nextAttrs}/>` : `<${el.tagName}${nextAttrs}>${el.inner}</${el.tagName}>`
      splices.push({ start: el.start, end: el.end, replacement: rep })
    }
  }
  if (splices.length === 0) { return { xml, changed: false } }
  return { xml: applyXmlSplices(xml, splices), changed: true }
}

function shiftZeroBasedIndex(
  idx: number,
  op: Exclude<RefShiftOp, { kind: 'rename_sheet' }>,
  axis: 'row' | 'col'
): { next: number; deleted: boolean } {
  if (axis === 'row' && (op.kind === 'insert_rows' || op.kind === 'delete_rows')) {
    if (op.kind === 'insert_rows') { return { next: idx >= op.at - 1 ? idx + op.count : idx, deleted: false } }
    let before = 0
    for (const r1 of op.rows) {
      if (r1 - 1 === idx) { return { next: Math.max(0, idx - before), deleted: true } }
      if (r1 - 1 < idx) { before += 1 }
    }
    return { next: idx - before, deleted: false }
  }
  if (axis === 'col' && (op.kind === 'insert_col' || op.kind === 'delete_col')) {
    if (op.kind === 'insert_col') { return { next: idx >= op.at ? idx + 1 : idx, deleted: false } }
    if (idx === op.col) { return { next: Math.max(0, idx), deleted: true } }
    return { next: idx > op.col ? idx - 1 : idx, deleted: false }
  }
  return { next: idx, deleted: false }
}

/** Shifts legacy VML comment note `<x:Row>` / `<x:Column>` / `<x:Anchor>` shapes. */
export function shiftVmlCommentsXml(
  vmlXml: string,
  op: Exclude<RefShiftOp, { kind: 'rename_sheet' }>
): { xml: string; changed: boolean } {
  const splices: XmlSplice[] = []
  for (const shape of findAllElementSpans(vmlXml, VML_SHAPE_TAGS)) {
    if (!shape.inner || !shape.inner.includes('ObjectType="Note"')) { continue }
    const innerSplices: XmlSplice[] = []
    let deleteShape = false
    for (const el of findAllElementSpans(shape.inner, VML_ROW_COL_TAGS)) {
      if (!el.inner) { continue }
      if (el.localName === 'Row' || el.localName === 'Column') {
        const val = Number.parseInt(el.inner.trim(), 10)
        if (!Number.isInteger(val)) { continue }
        const shifted = shiftZeroBasedIndex(val, op, el.localName === 'Row' ? 'row' : 'col')
        if (shifted.deleted) { deleteShape = true; break }
        if (shifted.next !== val) {
          innerSplices.push({ start: el.openEnd, end: el.closeStart, replacement: String(shifted.next) })
        }
      } else if (el.localName === 'Anchor') {
        const nums = el.inner.split(',').map((s) => Number.parseInt(s.trim(), 10))
        if (nums.length === 8 && nums.every(Number.isInteger)) {
          const c1 = shiftZeroBasedIndex(nums[0]!, op, 'col').next
          const r1 = shiftZeroBasedIndex(nums[2]!, op, 'row').next
          const c2 = shiftZeroBasedIndex(nums[4]!, op, 'col').next
          const r2 = shiftZeroBasedIndex(nums[6]!, op, 'row').next
          if (c1 !== nums[0] || r1 !== nums[2] || c2 !== nums[4] || r2 !== nums[6]) {
            const next = [c1, nums[1], r1, nums[3], c2, nums[5], r2, nums[7]].join(', ')
            innerSplices.push({ start: el.openEnd, end: el.closeStart, replacement: next })
          }
        }
      }
    }
    if (deleteShape) {
      splices.push({ start: shape.start, end: shape.end, replacement: '' })
    } else if (innerSplices.length > 0) {
      splices.push({ start: shape.openEnd, end: shape.closeStart, replacement: applyXmlSplices(shape.inner, innerSplices) })
    }
  }
  if (splices.length === 0) { return { xml: vmlXml, changed: false } }
  return { xml: applyXmlSplices(vmlXml, splices), changed: true }
}

/** Shifts DrawingML `<xdr:twoCellAnchor>` and `<xdr:oneCellAnchor>` `<xdr:from>` / `<xdr:to>` coordinates. */
export function shiftDrawingAnchorsXml(
  drawingXml: string,
  op: Exclude<RefShiftOp, { kind: 'rename_sheet' }>
): { xml: string; changed: boolean } {
  const root = findRootElementSpan(drawingXml)
  if (!root?.inner) { return { xml: drawingXml, changed: false } }
  const splices: XmlSplice[] = []
  for (const anchor of findDirectChildSpans(root.inner, ANCHOR_TAGS)) {
    if (!anchor.inner) { continue }
    const editAs = extractXmlAttr(anchor.attrs, 'editAs') ?? 'twoCell'
    if (editAs === 'absolute') { continue }
    const ftSpans = findDirectChildSpans(anchor.inner, FROM_TO_TAGS)
    const fromSpan = ftSpans.find((s) => s.localName === 'from')
    const toSpan = ftSpans.find((s) => s.localName === 'to')
    const readRC = (span: typeof fromSpan): { col?: number; row?: number } => {
      if (!span?.inner) { return {} }
      const out: { col?: number; row?: number } = {}
      for (const rc of findDirectChildSpans(span.inner, COL_ROW_TAGS)) {
        const n = Number.parseInt(rc.inner?.trim() ?? '', 10)
        if (Number.isInteger(n)) { if (rc.localName === 'col') { out.col = n } else { out.row = n } }
      }
      return out
    }
    const fRC = readRC(fromSpan)
    const tRC = readRC(toSpan)
    if (fRC.col === undefined || fRC.row === undefined) { continue }
    const nextFCol = shiftZeroBasedIndex(fRC.col, op, 'col').next
    const nextFRow = shiftZeroBasedIndex(fRC.row, op, 'row').next
    const dCol = nextFCol - fRC.col
    const dRow = nextFRow - fRC.row
    const nextTCol =
      tRC.col === undefined
        ? undefined
        : editAs === 'oneCell'
          ? Math.max(nextFCol, tRC.col + dCol)
          : Math.max(nextFCol, shiftZeroBasedIndex(tRC.col, op, 'col').next)
    const nextTRow =
      tRC.row === undefined
        ? undefined
        : editAs === 'oneCell'
          ? Math.max(nextFRow, tRC.row + dRow)
          : Math.max(nextFRow, shiftZeroBasedIndex(tRC.row, op, 'row').next)
    if (nextFCol === fRC.col && nextFRow === fRC.row && nextTCol === tRC.col && nextTRow === tRC.row) {
      continue
    }
    const innerSplices: XmlSplice[] = []
    const patchSpan = (span: typeof fromSpan, col: number | undefined, row: number | undefined): void => {
      if (!span?.inner) { return }
      for (const rc of findDirectChildSpans(span.inner, COL_ROW_TAGS)) {
        const targetVal = rc.localName === 'col' ? col : row
        if (targetVal !== undefined && rc.inner?.trim() !== String(targetVal)) {
          innerSplices.push({ start: span.openEnd + rc.openEnd, end: span.openEnd + rc.closeStart, replacement: String(targetVal) })
        }
      }
    }
    patchSpan(fromSpan, nextFCol, nextFRow)
    patchSpan(toSpan, nextTCol, nextTRow)
    if (innerSplices.length > 0) {
      splices.push({
        start: root.openEnd + anchor.openEnd,
        end: root.openEnd + anchor.closeStart,
        replacement: applyXmlSplices(anchor.inner, innerSplices)
      })
    }
  }
  if (splices.length === 0) { return { xml: drawingXml, changed: false } }
  return { xml: applyXmlSplices(drawingXml, splices), changed: true }
}
