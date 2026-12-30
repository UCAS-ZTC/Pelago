// Table cell editor (`{"slide": 3, "table": 1, "cell": "B2", "value": "..."}`) preserving cell & run formatting.
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { clipText } from '../pelago-office-files/pelago-docx-text-match'
import {
  findDirectChildSpans,
  findElementSpans,
  type XmlSpan
} from '../pelago-office-files/pelago-docx-xml-span'
import { OfficeInputError } from '../pelago-office-files/pelago-office-xml'
import type { PptxPackage } from './pelago-pptx-edit-package'
import {
  buildDrawingParagraphXml,
  extractTxBodyTemplate,
  replaceTxBodyParagraphs
} from './pelago-pptx-edit-text'

const SKIP_SCAN = new Set(['Fallback'])
const CELL_REF_RE = /^([A-Za-z]{1,3})([1-9]\d*)$/

export type PptxTableCellChange = {
  slide: number
  table?: number
  cell: string
  value: string
}

function columnLettersToIndex(letters: string): number {
  let idx = 0
  const upper = letters.toUpperCase()
  for (let i = 0; i < upper.length; i += 1) {
    idx = idx * 26 + (upper.charCodeAt(i) - 64)
  }
  return idx
}

function indexToColumnLetters(col1Based: number): string {
  let n = col1Based
  let out = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    out = String.fromCharCode(65 + rem) + out
    n = Math.floor((n - 1) / 26)
  }
  return out
}

function parseCellAddress(raw: string, changeNumber: number): { col: number; row: number; norm: string } {
  const m = CELL_REF_RE.exec(raw.trim())
  if (!m) {
    throw new OfficeInputError(
      `Change #${changeNumber} (table): invalid cell address "${raw}". Use A1 notation like "B2".`
    )
  }
  const col = columnLettersToIndex(m[1]!)
  const row = Number.parseInt(m[2]!, 10)
  return { col, row, norm: `${m[1]!.toUpperCase()}${row}` }
}

function findSlideTableSpans(xml: string): XmlSpan[] {
  const spTree = findElementSpans(xml, new Set(['spTree']), { skipLocalNames: SKIP_SCAN })[0]
  if (!spTree) {
    return []
  }
  const out: XmlSpan[] = []
  const walk = (rangeStart: number, rangeEnd: number): void => {
    for (const child of findDirectChildSpans(xml, rangeStart, rangeEnd)) {
      if (SKIP_SCAN.has(child.localName)) {
        continue
      }
      if (child.localName === 'AlternateContent') {
        const choice = findDirectChildSpans(xml, child.openEnd, child.closeStart).find(
          (c) => c.localName === 'Choice'
        )
        if (choice) {
          walk(choice.openEnd, choice.closeStart)
        }
        continue
      }
      if (child.localName === 'grpSp') {
        walk(child.openEnd, child.closeStart)
      } else if (child.localName === 'graphicFrame') {
        const tbl = findElementSpans(xml, new Set(['tbl']), {
          rangeStart: child.openEnd,
          rangeEnd: child.closeStart,
          skipLocalNames: SKIP_SCAN
        })[0]
        if (tbl) {
          out.push(tbl)
        }
      }
    }
  }
  walk(spTree.openEnd, spTree.closeStart)
  return out
}

function findMergeAnchor(
  xml: string,
  rows: readonly XmlSpan[],
  rowIdx0: number,
  colIdx0: number
): string | null {
  let r = rowIdx0
  let c = colIdx0
  for (let steps = 0; steps < rows.length + 50; steps += 1) {
    const rowSpan = rows[r]
    if (!rowSpan) {
      break
    }
    const cells = findDirectChildSpans(xml, rowSpan.openEnd, rowSpan.closeStart).filter(
      (x) => x.localName === 'tc'
    )
    const tc = cells[c]
    if (!tc) {
      break
    }
    const hMerge = extractXmlAttr(tc.attrs, 'hMerge') === '1' || extractXmlAttr(tc.attrs, 'hMerge') === 'true'
    const vMerge = extractXmlAttr(tc.attrs, 'vMerge') === '1' || extractXmlAttr(tc.attrs, 'vMerge') === 'true'
    if (!hMerge && !vMerge) {
      return `${indexToColumnLetters(c + 1)}${r + 1}`
    }
    if (hMerge && c > 0) {
      c -= 1
    } else if (vMerge && r > 0) {
      r -= 1
    } else {
      break
    }
  }
  return null
}

/** Updates one cell (`B2`) of a table on a slide while preserving `<a:tcPr>`, paragraph, and run styles. */
export function applyPptxTableCell(
  pkg: PptxPackage,
  changeNumber: number,
  op: PptxTableCellChange
): string {
  const slideRef = pkg.getSlide(op.slide, changeNumber, 'table')
  const xml = pkg.readXml(slideRef.partPath) ?? ''
  const tables = findSlideTableSpans(xml)
  if (tables.length === 0) {
    throw new OfficeInputError(`Change #${changeNumber} (table): slide ${op.slide} has no tables.`)
  }
  let tableIdx = op.table
  if (tableIdx === undefined) {
    if (tables.length > 1) {
      throw new OfficeInputError(
        `Change #${changeNumber} (table): slide ${op.slide} has ${tables.length} tables; specify "table": 1..${tables.length}.`
      )
    }
    tableIdx = 1
  }
  if (!Number.isInteger(tableIdx) || tableIdx < 1 || tableIdx > tables.length) {
    throw new OfficeInputError(
      `Change #${changeNumber} (table): table #${tableIdx} is out of range on slide ${op.slide} (slide has ${tables.length} table${tables.length === 1 ? '' : 's'}).`
    )
  }

  const tbl = tables[tableIdx - 1]!
  const addr = parseCellAddress(op.cell, changeNumber)
  const rows = findDirectChildSpans(xml, tbl.openEnd, tbl.closeStart).filter((c) => c.localName === 'tr')
  if (addr.row > rows.length) {
    throw new OfficeInputError(
      `Change #${changeNumber} (table): cell ${addr.norm} row ${addr.row} exceeds table #${tableIdx} row count (${rows.length}) on slide ${op.slide}.`
    )
  }
  const targetRow = rows[addr.row - 1]!
  const cells = findDirectChildSpans(xml, targetRow.openEnd, targetRow.closeStart).filter(
    (c) => c.localName === 'tc'
  )
  if (addr.col > cells.length) {
    throw new OfficeInputError(
      `Change #${changeNumber} (table): cell ${addr.norm} column ${addr.col} exceeds table #${tableIdx} column count (${cells.length}) on slide ${op.slide}.`
    )
  }

  const tc = cells[addr.col - 1]!
  const isHMerge = extractXmlAttr(tc.attrs, 'hMerge') === '1' || extractXmlAttr(tc.attrs, 'hMerge') === 'true'
  const isVMerge = extractXmlAttr(tc.attrs, 'vMerge') === '1' || extractXmlAttr(tc.attrs, 'vMerge') === 'true'
  if (isHMerge || isVMerge) {
    const anchor = findMergeAnchor(xml, rows, addr.row - 1, addr.col - 1)
    throw new OfficeInputError(
      `Change #${changeNumber} (table): cell ${addr.norm} on slide ${op.slide} table #${tableIdx} is part of a merged cell${anchor ? ` (edit its top-left cell ${anchor} instead)` : ''}.`
    )
  }

  const tcChildren = findDirectChildSpans(xml, tc.openEnd, tc.closeStart)
  const txBody = tcChildren.find((c) => c.localName === 'txBody')
  const lines = op.value.length > 0 ? op.value.replace(/\r\n?/g, '\n').split('\n') : ['']

  let nextXml: string
  if (txBody) {
    const template = extractTxBodyTemplate(xml, txBody, false)
    const newParas = lines.map((ln) => buildDrawingParagraphXml(ln, template)).join('')
    nextXml = replaceTxBodyParagraphs(xml, txBody, newParas)
  } else {
    const newParas = lines
      .map((ln) => buildDrawingParagraphXml(ln, { pPrXml: '', rPrXml: '', endParaRPrXml: '' }))
      .join('')
    const newTxBody = `<a:txBody><a:bodyPr/><a:lstStyle/>${newParas}</a:txBody>`
    if (tc.selfClosing) {
      nextXml = `${xml.slice(0, tc.start)}<${tc.tagName}${tc.attrs}>${newTxBody}</${tc.tagName}>${xml.slice(tc.end)}`
    } else {
      const tcPr = tcChildren.find((c) => c.localName === 'tcPr')
      const insertAt = tcPr ? tcPr.start : tc.closeStart
      nextXml = xml.slice(0, insertAt) + newTxBody + xml.slice(insertAt)
    }
  }

  pkg.writeXml(slideRef.partPath, nextXml)
  return `Set slide ${op.slide} table #${tableIdx} cell ${addr.norm} to "${clipText(op.value, 50)}"`
}
