// Paragraph & run-segment indexer for Word (.docx) XML parts, shared by replace, delete, insert and layout.
import { decodeXmlEntities, extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { findDirectChildSpans, findElementSpans, type XmlSpan } from './pelago-docx-xml-span'

const SKIP_PARA_INLINE = new Set([
  'pPr', 'del', 'drawing', 'pict', 'Fallback', 'sdtPr', 'proofErr',
  'bookmarkStart', 'bookmarkEnd', 'commentRangeStart', 'commentRangeEnd', 'moveFrom', 'permStart', 'permEnd'
])
const SKIP_DOC_WALK = new Set(['Fallback', 'del', 'moveFrom'])
const INLINE_CONTAINERS = new Set(['ins', 'hyperlink', 'sdt', 'sdtContent', 'smartTag', 'fldSimple', 'moveTo'])

export type RunTextPiece = {
  textStart: number
  textEnd: number
  text: string
  xmlStart: number
  xmlEnd: number
  runStart: number
  runEnd: number
  rPrXml: string
}

export type IndexedParagraph = {
  partPath: string
  partKind: 'body' | 'header' | 'footer'
  location: string
  span: XmlSpan
  pPrSpan: XmlSpan | null
  text: string
  pieces: RunTextPiece[]
  inTable: boolean
  tableRowSpan: XmlSpan | null
  tableSpan: XmlSpan | null
  tableRowCount: number
  tableParentKind: 'body' | 'tc' | 'txbx' | 'sdt' | 'hf'
  tableParentBlockCount: number
  parentContainerKind: 'body' | 'tc' | 'txbx' | 'sdt' | 'hf'
  containerParagraphCount: number
  enclosingSingleParaSdt: XmlSpan | null
  cellWidthTwips?: number
}

type TableFrame = {
  tbl: XmlSpan
  rowCount: number
  parentKind: IndexedParagraph['parentContainerKind']
  parentBlockCount: number
  row: XmlSpan
  rowNum: number
  colNum: number
  cellWidth?: number
}

type WalkContext = {
  partPath: string
  partKind: 'body' | 'header' | 'footer'
  tableIndex: number
  bodyParaCount: number
  tableStack: TableFrame[]
  inTextbox: boolean
}

function collectRunPieces(
  xml: string,
  runSpan: XmlSpan,
  pieces: RunTextPiece[],
  offsetRef: { len: number }
): void {
  const children = findDirectChildSpans(xml, runSpan.openEnd, runSpan.closeStart)
  const rPrSpan = children.find((c) => c.localName === 'rPr')
  const rPrXml = rPrSpan ? xml.slice(rPrSpan.start, rPrSpan.end) : ''
  const push = (text: string, child: XmlSpan): void => {
    pieces.push({
      textStart: offsetRef.len,
      textEnd: offsetRef.len + text.length,
      text,
      xmlStart: child.start,
      xmlEnd: child.end,
      runStart: runSpan.start,
      runEnd: runSpan.end,
      rPrXml
    })
    offsetRef.len += text.length
  }
  for (const child of children) {
    if (child.localName === 't') {
      const text = child.selfClosing ? '' : decodeXmlEntities(xml.slice(child.openEnd, child.closeStart))
      if (text.length > 0) {
        push(text, child)
      }
    } else if (child.localName === 'tab') {
      push('\t', child)
    } else if (child.localName === 'br' || child.localName === 'cr') {
      const brType = extractXmlAttr(child.attrs, 'w:type') ?? extractXmlAttr(child.attrs, 'type')
      if (!(child.localName === 'br' && brType === 'page')) {
        push('\n', child)
      }
    } else if (child.localName === 'noBreakHyphen') {
      push('-', child)
    }
  }
}

function collectParagraphInline(
  xml: string,
  rangeStart: number,
  rangeEnd: number,
  pieces: RunTextPiece[],
  offsetRef: { len: number }
): void {
  for (const child of findDirectChildSpans(xml, rangeStart, rangeEnd)) {
    if (SKIP_PARA_INLINE.has(child.localName)) {
      continue
    }
    if (child.localName === 'r') {
      collectRunPieces(xml, child, pieces, offsetRef)
    } else if (INLINE_CONTAINERS.has(child.localName)) {
      collectParagraphInline(xml, child.openEnd, child.closeStart, pieces, offsetRef)
    }
  }
}

function extractCellWidth(xml: string, cellSpan: XmlSpan): number | undefined {
  const tcPr = findDirectChildSpans(xml, cellSpan.openEnd, cellSpan.closeStart).find((c) => c.localName === 'tcPr')
  if (!tcPr) {
    return undefined
  }
  const tcW = findDirectChildSpans(xml, tcPr.openEnd, tcPr.closeStart).find((c) => c.localName === 'tcW')
  if (!tcW) {
    return undefined
  }
  const type = extractXmlAttr(tcW.attrs, 'w:type') ?? extractXmlAttr(tcW.attrs, 'type')
  if (type && type !== 'dxa') {
    return undefined
  }
  const w = Number.parseInt(extractXmlAttr(tcW.attrs, 'w:w') ?? extractXmlAttr(tcW.attrs, 'w') ?? '', 10)
  return Number.isFinite(w) && w > 0 ? w : undefined
}

function buildLocation(ctx: WalkContext): string {
  const partBase = ctx.partPath.split('/').pop() ?? ctx.partPath
  if (ctx.partKind !== 'body') {
    return `${ctx.partKind} (${partBase})`
  }
  if (ctx.inTextbox) {
    return 'text box'
  }
  if (ctx.tableStack.length > 0) {
    const inner = ctx.tableStack.at(-1)!
    return ctx.tableStack.length > 1
      ? `table #${ctx.tableIndex} (nested table row ${inner.rowNum} col ${inner.colNum})`
      : `table #${ctx.tableIndex} row ${inner.rowNum} col ${inner.colNum}`
  }
  return `paragraph #${ctx.bodyParaCount}`
}

function walkContainer(
  xml: string,
  rangeStart: number,
  rangeEnd: number,
  containerKind: IndexedParagraph['parentContainerKind'],
  ctx: WalkContext,
  out: IndexedParagraph[],
  enclosingSingleParaSdt: XmlSpan | null = null
): void {
  const children = findDirectChildSpans(xml, rangeStart, rangeEnd)
  const directParaCount = children.filter((c) => c.localName === 'p').length
  const directBlockCount = children.filter((c) => c.localName === 'p' || c.localName === 'tbl').length
  for (const child of children) {
    if (SKIP_DOC_WALK.has(child.localName)) {
      continue
    }
    if (child.localName === 'p') {
      if (ctx.partKind === 'body' && ctx.tableStack.length === 0 && !ctx.inTextbox) {
        ctx.bodyParaCount += 1
      }
      const pPrSpan = findDirectChildSpans(xml, child.openEnd, child.closeStart).find((c) => c.localName === 'pPr') ?? null
      const pieces: RunTextPiece[] = []
      collectParagraphInline(xml, child.openEnd, child.closeStart, pieces, { len: 0 })
      const topTable = ctx.tableStack.at(-1) ?? null
      out.push({
        partPath: ctx.partPath,
        partKind: ctx.partKind,
        location: buildLocation(ctx),
        span: child,
        pPrSpan,
        text: pieces.map((p) => p.text).join(''),
        pieces,
        inTable: topTable !== null,
        tableRowSpan: topTable?.row ?? null,
        tableSpan: topTable?.tbl ?? null,
        tableRowCount: topTable?.rowCount ?? 0,
        tableParentKind: topTable?.parentKind ?? containerKind,
        tableParentBlockCount: topTable?.parentBlockCount ?? directBlockCount,
        parentContainerKind: containerKind,
        containerParagraphCount: directParaCount,
        enclosingSingleParaSdt,
        ...(topTable?.cellWidth ? { cellWidthTwips: topTable.cellWidth } : {})
      })
      for (const txbx of findElementSpans(xml, new Set(['txbxContent']), {
        rangeStart: child.openEnd,
        rangeEnd: child.closeStart,
        skipLocalNames: SKIP_DOC_WALK
      })) {
        const prevTxbx = ctx.inTextbox
        ctx.inTextbox = true
        walkContainer(xml, txbx.openEnd, txbx.closeStart, 'txbx', ctx, out)
        ctx.inTextbox = prevTxbx
      }
    } else if (child.localName === 'tbl') {
      if (ctx.tableStack.length === 0 && ctx.partKind === 'body' && !ctx.inTextbox) {
        ctx.tableIndex += 1
      }
      const rows = findDirectChildSpans(xml, child.openEnd, child.closeStart).filter((c) => c.localName === 'tr')
      let rowNum = 0
      for (const row of rows) {
        rowNum += 1
        const cells = findDirectChildSpans(xml, row.openEnd, row.closeStart).filter((c) => c.localName === 'tc')
        let colNum = 0
        for (const cell of cells) {
          colNum += 1
          ctx.tableStack.push({
            tbl: child,
            rowCount: rows.length,
            parentKind: containerKind,
            parentBlockCount: directBlockCount,
            row,
            rowNum,
            colNum,
            cellWidth: extractCellWidth(xml, cell)
          })
          walkContainer(xml, cell.openEnd, cell.closeStart, 'tc', ctx, out)
          ctx.tableStack.pop()
        }
      }
    } else if (child.localName === 'sdt') {
      const sdtContent = findDirectChildSpans(xml, child.openEnd, child.closeStart).find((c) => c.localName === 'sdtContent')
      if (sdtContent) {
        const sdtChildren = findDirectChildSpans(xml, sdtContent.openEnd, sdtContent.closeStart)
        const isSinglePara = sdtChildren.length === 1 && sdtChildren[0]!.localName === 'p' && containerKind !== 'tc'
        walkContainer(xml, sdtContent.openEnd, sdtContent.closeStart, 'sdt', ctx, out, isSinglePara ? child : null)
      }
    } else if (child.localName === 'customXml' || child.localName === 'ins') {
      walkContainer(xml, child.openEnd, child.closeStart, containerKind, ctx, out)
    }
  }
}

/** Indexes all visible paragraphs in a Word XML part (`word/document.xml`, header, or footer). */
export function indexPartParagraphs(
  xml: string,
  partPath: string,
  partKind: 'body' | 'header' | 'footer'
): IndexedParagraph[] {
  const rootTag = partKind === 'body' ? 'body' : partKind === 'header' ? 'hdr' : 'ftr'
  const root = findElementSpans(xml, new Set([rootTag]))[0]
  if (!root) {
    return []
  }
  const out: IndexedParagraph[] = []
  walkContainer(
    xml,
    root.openEnd,
    root.closeStart,
    partKind === 'body' ? 'body' : 'hf',
    { partPath, partKind, tableIndex: 0, bodyParaCount: 0, tableStack: [], inTextbox: false },
    out
  )
  return out
}
