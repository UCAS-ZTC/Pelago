// DrawingML (<a:p>) recursive slide & notes paragraph indexer (textboxes, groups, tables).
import { decodeXmlEntities, extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import {
  findDirectChildSpans,
  findElementSpans,
  type XmlSpan
} from '../pelago-office-files/pelago-docx-xml-span'

export {
  buildDrawingParagraphXml,
  buildListParagraphsXml,
  buildDrawingRunsXml,
  extractTxBodyTemplate,
  replaceTxBodyParagraphs,
  type DrawingParagraphTemplate
} from './pelago-pptx-edit-txbody'

const SKIP_SCAN = new Set(['Fallback'])
const NOTES_SKIP_PH_TYPES = new Set(['sldNum', 'sldImg', 'hdr', 'ftr', 'dt'])

export type DrawingRunPiece = {
  kind: 'r' | 'br' | 'fld'
  textStart: number
  textEnd: number
  text: string
  xmlStart: number
  xmlEnd: number
  rPrXml: string
}

export type PptxIndexedParagraph = {
  partPath: string
  slideNum: number
  isNotes: boolean
  location: string
  span: XmlSpan
  pPrXml: string
  endParaRPrXml: string
  text: string
  pieces: DrawingRunPiece[]
}

function indexParagraphSpan(
  xml: string,
  pSpan: XmlSpan,
  partPath: string,
  slideNum: number,
  isNotes: boolean,
  location: string
): PptxIndexedParagraph {
  const children = findDirectChildSpans(xml, pSpan.openEnd, pSpan.closeStart)
  const pPr = children.find((c) => c.localName === 'pPr')
  const endPara = children.find((c) => c.localName === 'endParaRPr')
  const pieces: DrawingRunPiece[] = []
  let offset = 0
  for (const child of children) {
    if (child.localName === 'r' || child.localName === 'fld') {
      const sub = findDirectChildSpans(xml, child.openEnd, child.closeStart)
      const rPr = sub.find((s) => s.localName === 'rPr')
      const t = sub.find((s) => s.localName === 't')
      const text = t && !t.selfClosing ? decodeXmlEntities(xml.slice(t.openEnd, t.closeStart)) : ''
      if (text.length > 0) {
        pieces.push({
          kind: child.localName === 'fld' ? 'fld' : 'r',
          textStart: offset,
          textEnd: offset + text.length,
          text,
          xmlStart: child.start,
          xmlEnd: child.end,
          rPrXml: rPr ? xml.slice(rPr.start, rPr.end) : ''
        })
        offset += text.length
      }
    } else if (child.localName === 'br') {
      const rPr = child.selfClosing
        ? undefined
        : findDirectChildSpans(xml, child.openEnd, child.closeStart).find((s) => s.localName === 'rPr')
      pieces.push({
        kind: 'br',
        textStart: offset,
        textEnd: offset + 1,
        text: '\n',
        xmlStart: child.start,
        xmlEnd: child.end,
        rPrXml: rPr ? xml.slice(rPr.start, rPr.end) : ''
      })
      offset += 1
    }
  }
  return {
    partPath,
    slideNum,
    isNotes,
    location,
    span: pSpan,
    pPrXml: pPr ? xml.slice(pPr.start, pPr.end) : '',
    endParaRPrXml: endPara ? xml.slice(endPara.start, endPara.end) : '',
    text: pieces.map((p) => p.text).join(''),
    pieces
  }
}

function walkSpTreeParagraphs(
  xml: string,
  rangeStart: number,
  rangeEnd: number,
  ctx: { partPath: string; slideNum: number; isNotes: boolean; inGroup: boolean; tableIndex: number },
  out: PptxIndexedParagraph[]
): void {
  const children = findDirectChildSpans(xml, rangeStart, rangeEnd)
  for (const child of children) {
    if (SKIP_SCAN.has(child.localName)) {
      continue
    }
    if (child.localName === 'AlternateContent') {
      const choice = findDirectChildSpans(xml, child.openEnd, child.closeStart).find(
        (c) => c.localName === 'Choice'
      )
      if (choice) {
        walkSpTreeParagraphs(xml, choice.openEnd, choice.closeStart, ctx, out)
      }
      continue
    }
    if (child.localName === 'sp') {
      const sub = findDirectChildSpans(xml, child.openEnd, child.closeStart)
      const nvSpPr = sub.find((c) => c.localName === 'nvSpPr')
      let shapeName = ''
      if (nvSpPr) {
        const cNvPr = findElementSpans(xml, new Set(['cNvPr']), {
          rangeStart: nvSpPr.openEnd,
          rangeEnd: nvSpPr.closeStart
        })[0]
        shapeName = (cNvPr ? extractXmlAttr(cNvPr.attrs, 'name') : null) ?? ''
        if (ctx.isNotes) {
          const ph = findElementSpans(xml, new Set(['ph']), {
            rangeStart: nvSpPr.openEnd,
            rangeEnd: nvSpPr.closeStart
          })[0]
          const phType = ph ? extractXmlAttr(ph.attrs, 'type') : null
          if (phType && NOTES_SKIP_PH_TYPES.has(phType)) {
            continue
          }
        }
      }
      const txBody = sub.find((c) => c.localName === 'txBody')
      if (!txBody) {
        continue
      }
      const loc = ctx.isNotes
        ? `slide ${ctx.slideNum} notes`
        : ctx.inGroup
          ? `slide ${ctx.slideNum} group${shapeName ? ` (${shapeName})` : ''}`
          : `slide ${ctx.slideNum}${shapeName ? ` (${shapeName})` : ''}`
      for (const p of findDirectChildSpans(xml, txBody.openEnd, txBody.closeStart)) {
        if (p.localName === 'p') {
          out.push(indexParagraphSpan(xml, p, ctx.partPath, ctx.slideNum, ctx.isNotes, loc))
        }
      }
    } else if (child.localName === 'grpSp') {
      walkSpTreeParagraphs(xml, child.openEnd, child.closeStart, { ...ctx, inGroup: true }, out)
    } else if (child.localName === 'graphicFrame') {
      const tbl = findElementSpans(xml, new Set(['tbl']), {
        rangeStart: child.openEnd,
        rangeEnd: child.closeStart,
        skipLocalNames: SKIP_SCAN
      })[0]
      if (!tbl) {
        continue
      }
      ctx.tableIndex += 1
      const tIdx = ctx.tableIndex
      const rows = findDirectChildSpans(xml, tbl.openEnd, tbl.closeStart).filter((c) => c.localName === 'tr')
      rows.forEach((row, rIdx) => {
        const cells = findDirectChildSpans(xml, row.openEnd, row.closeStart).filter((c) => c.localName === 'tc')
        cells.forEach((cell, cIdx) => {
          const txBody = findDirectChildSpans(xml, cell.openEnd, cell.closeStart).find(
            (c) => c.localName === 'txBody'
          )
          if (!txBody) {
            return
          }
          const loc = `slide ${ctx.slideNum} table #${tIdx} R${rIdx + 1}C${cIdx + 1}`
          for (const p of findDirectChildSpans(xml, txBody.openEnd, txBody.closeStart)) {
            if (p.localName === 'p') {
              out.push(indexParagraphSpan(xml, p, ctx.partPath, ctx.slideNum, ctx.isNotes, loc))
            }
          }
        })
      })
    }
  }
}

/** Indexes every visible DrawingML `<a:p>` in a slide or notesSlide part (textboxes, groups, tables). */
export function indexSlideTextParagraphs(
  xml: string,
  partPath: string,
  slideNum: number,
  isNotes: boolean
): PptxIndexedParagraph[] {
  const spTree = findElementSpans(xml, new Set(['spTree']), { skipLocalNames: SKIP_SCAN })[0]
  if (!spTree) {
    return []
  }
  const out: PptxIndexedParagraph[] = []
  walkSpTreeParagraphs(
    xml,
    spTree.openEnd,
    spTree.closeStart,
    { partPath, slideNum, isNotes, inGroup: false, tableIndex: 0 },
    out
  )
  return out
}
