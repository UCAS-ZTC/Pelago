// @vitest-environment happy-dom
// Regression tests for Pelago v0.1.20 P2-48 Editor Reveal precision fixes (Office, CSV, PDF).
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { PelagoOfficeSpreadsheetGrid } from './PelagoOfficeSpreadsheetGrid'
import { applyCsvPagedRevealToDom } from './PelagoCsvRevealBridge'
import {
  parseDelimitedTableForPreview,
  parseDocxBlocksForPreview,
  parsePptxSlidesForPreview,
  parseXlsxSheetsForPreview
} from './pelago-office-preview-model'
import {
  clearPdfRevealHighlights,
  highlightPdfPageMatchedText
} from './pelago-pdf-text-highlight'

afterEach(cleanup)

describe('Pelago v0.1.20 P2-48 Editor Reveal Precision Fixes', () => {
  it('disambiguates duplicate column headers in XLSX grid using reveal.colStart', () => {
    // Row 2 has two identical "Q1" columns with identical value "100": col 1 starts at char 1, col 2 at char 6, col 3 at char 10.
    const { sheets } = parseXlsxSheetsForPreview(
      ['=== Sheet: PnL ===', 'Item\tQ1\tQ1', 'Rev\t100\t100'].join('\n')
    )
    const { container } = render(
      <PelagoOfficeSpreadsheetGrid
        sheets={sheets}
        spans={[]}
        reveal={{
          rowNumber: 2,
          columnName: 'PnL · Q1',
          colStart: 9,
          matchedText: '100'
        }}
        maxHeightClass="max-h-60"
      />
    )
    const cells = Array.from(container.querySelectorAll('tbody tr td'))
    // cells[0] is row number "#", cells[1] is "Rev", cells[2] is first "Q1", cells[3] is second "Q1".
    expect(cells[2]?.className).not.toContain('ring-annotation-highlight')
    expect(cells[3]?.className).toContain('ring-annotation-highlight')
  })

  it('auto-expands XLSX/CSV (>500 rows) and DOCX/PPTX (>1500 lines) preview windows to cover reveal targets', () => {
    const xlsxLines = ['=== Sheet: Big ===', 'ID\tVal']
    for (let r = 2; r <= 700; r += 1) {
      xlsxLines.push(`Row${r}\t${r * 10}`)
    }
    const xlsxRes = parseXlsxSheetsForPreview(xlsxLines.join('\n'), { revealRowNumber: 650 })
    expect(xlsxRes.sheets[0]?.rows.some((r) => r.rowNumber === 650 && r.cells[1] === '6500')).toBe(true)

    const csvLines = ['ID,Val']
    for (let r = 2; r <= 700; r += 1) {
      csvLines.push(`Row${r},${r * 10}`)
    }
    const csvRes = parseDelimitedTableForPreview(csvLines.join('\n'), ',', 'big.csv', {
      revealRowNumber: 680
    })
    expect(csvRes.sheets[0]?.rows.some((r) => r.rowNumber === 680 && r.cells[1] === '6800')).toBe(true)

    const docxLines = Array.from({ length: 1800 }, (_, i) => `Paragraph line ${i + 1}`)
    const docxRes = parseDocxBlocksForPreview(docxLines.join('\n'), { revealLineNumber: 1750 })
    expect(docxRes.blocks.some((b) => b.kind === 'paragraph' && b.lineNumber === 1750)).toBe(true)

    const pptxLines: string[] = []
    for (let s = 1; s <= 40; s += 1) {
      pptxLines.push(`--- Slide ${s} ---`)
      for (let k = 1; k <= 45; k += 1) {
        pptxLines.push(`Slide ${s} bullet ${k}`)
      }
    }
    const pptxRes = parsePptxSlidesForPreview(pptxLines.join('\n'), { revealPageNumber: 38 })
    expect(pptxRes.slides.some((s) => s.slideNumber === 38)).toBe(true)
  })

  it('scrolls and highlights the revealed row/cell inside CsvPagedViewer DOM bridge', () => {
    const root = document.createElement('div')
    const scroll = document.createElement('div')
    scroll.setAttribute('data-testid', 'csv-scroll')
    Object.defineProperty(scroll, 'clientHeight', { value: 280 })
    const row = document.createElement('div')
    row.setAttribute('role', 'row')
    row.setAttribute('aria-rowindex', '120')
    const cell = document.createElement('div')
    cell.setAttribute('data-csv-column', '2')
    cell.textContent = '18.5%'
    row.appendChild(cell)
    scroll.appendChild(row)
    root.appendChild(scroll)

    const res = applyCsvPagedRevealToDom(root, {
      filePath: '/tmp/data.csv',
      line: 120,
      column: 1,
      matchLength: 5,
      rowNumber: 120,
      columnName: 'Margin',
      matchedText: '18.5%'
    })
    expect(res.scrolled).toBe(true)
    expect(res.highlighted).toBe(true)
    expect(scroll.scrollTop).toBeGreaterThan(2000)
    expect(row.getAttribute('data-pelago-csv-reveal')).toBe('row')
    expect(cell.getAttribute('data-pelago-csv-reveal')).toBe('cell')
  })

  it('highlights matchedText across adjacent pdf.js .textLayer spans on the target page only', () => {
    const viewerDiv = document.createElement('div')
    viewerDiv.innerHTML = `
      <div class="page" data-page-number="1">
        <div class="textLayer"><span>Operating margin reached 18.5%</span></div>
      </div>
      <div class="page" data-page-number="2">
        <div class="textLayer">
          <span>Operating margin </span><span>reached 18.5% in Q4.</span>
        </div>
      </div>
    `
    const ok = highlightPdfPageMatchedText(viewerDiv, 2, 'margin reached 18.5%')
    expect(ok).toBe(true)
    // Page 1 must remain untouched while page 2 spans carry highlight marks!
    expect(viewerDiv.querySelectorAll('.page[data-page-number="1"] mark').length).toBe(0)
    const p2Marks = Array.from(viewerDiv.querySelectorAll('.page[data-page-number="2"] mark'))
    expect(p2Marks.length).toBeGreaterThanOrEqual(2)
    expect(p2Marks.map((m) => m.textContent).join('')).toContain('margin')
    expect(p2Marks.map((m) => m.textContent).join('')).toContain('18.5%')

    clearPdfRevealHighlights(viewerDiv)
    expect(viewerDiv.querySelectorAll('mark').length).toBe(0)
  })
})
