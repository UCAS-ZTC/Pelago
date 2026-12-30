import { describe, expect, it } from 'vitest'
import { extractXlsxGroundingSource } from '../pelago-grounding/pelago-ooxml-source-parser'
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import { readOfficeParts } from './office-test-package'
import {
  buildMacroWorkbookBytes,
  buildPivotWorkbookXlsx,
  buildThirdPartyComplexXlsx
} from './pelago-xlsx-edit-test-fixtures'
import { editXlsxWorkbook } from './pelago-xlsx-editor'
import { buildXlsxFromSheets } from './pelago-xlsx-writer'

function cellXml(sheetXml: string, ref: string): string {
  return new RegExp(`<c r="${ref}"(?:\\s+[^/>]*)?(?:\\/>|>.*?<\\/c>)`).exec(sheetXml)?.[0] ?? ''
}

function readCellStyleNumFmt(stylesXml: string, cell: string): number {
  const sMatch = /\bs="(\d+)"/.exec(cell)
  if (!sMatch) { return 0 }
  const idx = Number.parseInt(sMatch[1]!, 10)
  const xfs = [...(stylesXml.split('<cellXfs')[1]?.split('</cellXfs>')[0] ?? '').matchAll(/<xf\b[^>]*>/g)]
  const xf = xfs[idx]?.[0] ?? ''
  const fmt = /\bnumFmtId="(\d+)"/.exec(xf)
  return fmt ? Number.parseInt(fmt[1]!, 10) : 0
}

describe('editXlsxWorkbook on repo-generated workbooks', () => {
  it('Boss scenario 1: adds a Notes column on inventory, expands title banner & filter, keeps format clean', () => {
    const base = buildXlsxFromSheets([
      {
        name: '库存表',
        title: ['2026年12月库存盘点', '单位：件 / 元'],
        filter: true,
        number_formats: [
          { column: '数量', format: '#,##0' },
          { column: '金额', format: '¥#,##0.00' }
        ],
        rows: [
          ['商品', '数量', '金额'],
          ['拿铁豆', 40, 2400],
          ['燕麦奶', 25, 625],
          ['糖浆', 12, 360],
          ['合计', '=SUM(B4:B6)', '=SUM(C4:C6)']
        ]
      }
    ])

    const edited = editXlsxWorkbook(base.bytes, [
      { insert_column: 'D', header: '备注', values: ['优先补货', '正常', '偏少'] }
    ])
    const part = readOfficeParts(edited.bytes)
    const sheet1 = part('xl/worksheets/sheet1.xml')
    const styles = part('xl/styles.xml')

    expect(sheet1).toContain('<mergeCell ref="A1:D1"/>')
    expect(sheet1).toContain('<mergeCell ref="A2:D2"/>')
    expect(sheet1).toContain('<autoFilter ref="A3:D6"/>')
    expect(readCellStyleNumFmt(styles, cellXml(sheet1, 'D4'))).toBe(0)
    expect(readCellStyleNumFmt(styles, cellXml(sheet1, 'C4'))).not.toBe(0)
    expect(edited.formulas.find((f) => f.cell === 'C7')?.value).toBe('3385')

    const parsed = extractXlsxGroundingSource(edited.bytes, 'inv.xlsx')
    expect(parsed.text).toContain('商品\t数量\t金额\t备注')
    expect(parsed.text).toContain('优先补货')
    expect(parsed.text).toContain('¥3,385.00')
  })

  it('Boss scenario 2: appends Dec 30-31 rows before total row, writes real date serials, updates SUM/filter/chart', () => {
    const base = buildXlsxFromSheets([
      {
        name: '每日营收',
        title: '12月每日营收',
        filter: true,
        number_formats: [
          { column: '日期', format: 'yyyy-mm-dd' },
          { column: '营收', format: '¥#,##0.00' }
        ],
        charts: [
          {
            type: 'line',
            title: '营收趋势',
            categories: 'A3:A5',
            series: [{ name: '营收', values: 'B3:B5' }]
          }
        ],
        rows: [
          ['日期', '营收'],
          ['2026-12-27', 1200],
          ['2026-12-28', 1500],
          ['2026-12-29', 1800],
          ['合计', '=SUM(B3:B5)']
        ]
      }
    ])

    const edited = editXlsxWorkbook(base.bytes, [
      {
        append_rows: [
          ['2026-12-30', 3200],
          ['2026-12-31', 4100]
        ]
      }
    ])
    const part = readOfficeParts(edited.bytes)
    const sheet1 = part('xl/worksheets/sheet1.xml')
    const chart1 = part('xl/charts/chart1.xml')

    // Date strings became real Excel serial numbers (46386 = 2026-12-30, 46387 = 2026-12-31), not shared strings.
    const a6 = cellXml(sheet1, 'A6')
    const a7 = cellXml(sheet1, 'A7')
    expect(a6).not.toContain('t="s"')
    expect(a6).toContain('<v>46386</v>')
    expect(a7).toContain('<v>46387</v>')
    // Total moved from row 6 to row 8 and expanded to B3:B7.
    expect(cellXml(sheet1, 'B8')).toContain('<f>SUM(B3:B7)</f><v>11800</v>')
    expect(sheet1).toContain('<autoFilter ref="A2:B7"/>')
    // Chart references AND caches updated cleanly.
    expect(chart1).toContain('&apos;每日营收&apos;!$A$3:$A$7')
    expect(chart1).toContain('&apos;每日营收&apos;!$B$3:$B$7')
    expect(chart1).toContain('<c:ptCount val="5"/>')
    expect(chart1).toContain('<c:v>3200</c:v>')
    expect(chart1).toContain('<c:v>4100</c:v>')

    const parsed = extractXlsxGroundingSource(edited.bytes, 'daily.xlsx')
    expect(parsed.text).toContain('2026-12-30')
    expect(parsed.text).toContain('2026-12-31')
    expect(parsed.text).toContain('¥11,800.00')
  })

  it('tells that totals do not count a row put in above their first one, and gives it the look of the data', () => {
    const base = buildXlsxFromSheets([
      { name: 'Days', rows: [['Day', 'Cups'], ['Mon', 5], ['Tue', 7], ['Total', '=SUM(B2:B3)']], number_formats: [{ column: 'B', format: '#,##0.00' }] }
    ])
    const first = editXlsxWorkbook(base.bytes, [{ insert_rows: 2, values: [['Sun', 9]] }])
    expect(first.changeSummaries.join('\n')).toContain('B5 (=SUM(B3:B4)) start below the new row and do not count it')
    const sheet = readOfficeParts(first.bytes)('xl/worksheets/sheet1.xml')
    const styleOf = (cell: string) => /s="(\d+)"/.exec(cellXml(sheet, cell))?.[1]
    expect(styleOf('B2')).toBe(styleOf('B3'))
    expect(styleOf('B2')).not.toBe(styleOf('B1'))
    const between = editXlsxWorkbook(base.bytes, [{ insert_rows: 3, values: [['Sun', 9]] }])
    expect(between.changeSummaries.join('\n')).not.toContain('do not count')
    expect(editXlsxWorkbook(base.bytes, [{ insert_rows: 2 }]).changeSummaries.join('\n')).not.toContain('do not count')
  })

  it('supports cell, range, insert_rows, number_format, column_width, and title edits', () => {
    const base = buildXlsxFromSheets([
      {
        name: 'Sheet1',
        title: 'Old Title',
        rows: [
          ['Item', 'DateText', 'Qty', 'Price'],
          ['A', '2026-12-01', 2, 10],
          ['B', '2026-12-02', 3, 20]
        ]
      }
    ])

    const edited = editXlsxWorkbook(base.bytes, [
      { title: 'Updated Q4 Title' },
      { cell: 'C3', value: 5 },
      { cell: 'A4', value: "'=LITERAL" },
      { cell: 'D4', value: true },
      { cell: 'B4', value: null },
      { range: 'A5:D5', values: [['Total', '', '=SUM(C3:C4)', '=C3*D3']] },
      { insert_rows: 4, values: [['Inserted', '2026-12-05', 4, 15]] },
      { number_format: { column: 'DateText', format: 'yyyy-mm-dd' } },
      { number_format: { range: 'D3:D6', format: '$#,##0.00' } },
      { column_width: { column: 'Item', width: 24 } }
    ])

    const part = readOfficeParts(edited.bytes)
    const sheet1 = part('xl/worksheets/sheet1.xml')
    const styles = part('xl/styles.xml')
    expect(part('xl/sharedStrings.xml')).toContain('Updated Q4 Title')
    expect(cellXml(sheet1, 'A5')).toContain('t="s"')
    expect(styles).toContain('quotePrefix="1"')
    expect(cellXml(sheet1, 'D5')).toContain('t="b"><v>1</v>')
    expect(cellXml(sheet1, 'B5')).not.toContain('<v>')
    // DateText column strings converted to real serials when formatted as 'date'.
    expect(cellXml(sheet1, 'B3')).toContain('<v>46357</v>')
    expect(cellXml(sheet1, 'B4')).toContain('<v>46361</v>')
    // Row 5 became row 6 after inserting at row 4; SUM shifted from C3:C4 to C3:C5 (5 + 4 + 3 = 12).
    expect(cellXml(sheet1, 'C6')).toContain('<f>SUM(C3:C5)</f><v>12</v>')
    expect(sheet1).toContain('width="24"')

    // Refuses title edit when A1 is not a merged title banner, and refuses writing to merged follower cell.
    const noTitle = buildXlsxFromSheets([{ name: 'S', rows: [['a', 'b'], [1, 2]] }])
    expect(() => editXlsxWorkbook(noTitle.bytes, [{ title: 'Nope' }])).toThrow(/merged title/i)
    expect(() => editXlsxWorkbook(base.bytes, [{ cell: 'B1', value: 'bad' }])).toThrow(/merged range A1:D1/i)
  })

  it('refuses ambiguous append_rows and tells caller to use insert_rows', () => {
    const mergedFooter = buildXlsxFromSheets([
      {
        name: 'S',
        rows: [
          ['Item', 'Amount'],
          ['A', 100],
          ['备注：含税', '']
        ]
      }
    ])
    expect(() => editXlsxWorkbook(mergedFooter.bytes, [{ append_rows: [['B', 200]] }])).toThrow(
      /insert_rows/i
    )
    const doubleTotal = buildXlsxFromSheets([
      {
        name: 'S',
        rows: [
          ['Item', 'Amount'],
          ['A', 100],
          ['小计', '=SUM(B2:B2)'],
          ['总计', '=SUM(B3:B3)']
        ]
      }
    ])
    expect(() => editXlsxWorkbook(doubleTotal.bytes, [{ append_rows: [['B', 200]] }])).toThrow(
      /insert_rows/i
    )
  })

  it('enforces #REF! gate on delete_rows/delete_column, allows same-batch fix or allow_ref_errors', () => {
    const base = buildXlsxFromSheets([
      {
        name: 'Data',
        rows: [
          ['Name', 'Val', 'Formula'],
          ['Keep', 10, '=B2*2'],
          ['Drop', 20, '=B3*2'],
          ['RefDrop', 30, '=B3+1']
        ]
      }
    ])

    // Deleting row 3 breaks Formula in row 4 (=B3+1 -> =#REF!+1), so refused by default.
    expect(() => editXlsxWorkbook(base.bytes, [{ delete_rows: [3] }])).toThrow(/#REF!/)

    // Fixing the broken formula in the same batch succeeds with zero refErrors.
    const fixed = editXlsxWorkbook(base.bytes, [
      { delete_rows: [3] },
      { cell: 'C3', value: '=B2+1' }
    ])
    expect(fixed.refErrors).toEqual([])
    expect(fixed.formulas.find((f) => f.cell === 'C3')?.value).toBe('11')

    // Setting allow_ref_errors: true writes #REF! and reports it.
    const allowed = editXlsxWorkbook(base.bytes, [{ delete_rows: [3], allow_ref_errors: true }])
    expect(allowed.refErrors.length).toBe(1)
    expect(allowed.formulas.find((f) => f.cell === 'C3')?.value).toBe('#REF!')
    const sheetXml = readOfficeParts(allowed.bytes)('xl/worksheets/sheet1.xml')
    expect(cellXml(sheetXml, 'C3')).toContain('#REF!+1')

    // delete_column also blocks dangling references unless allowed.
    expect(() => editXlsxWorkbook(base.bytes, [{ delete_column: 'B' }])).toThrow(/#REF!/)
    const safeDelCol = editXlsxWorkbook(base.bytes, [{ delete_column: 'C' }])
    expect(safeDelCol.sheets[0]!.columns).toBe(2)
  })

  it('supports rename_sheet and add_sheet with cross-sheet formulas and charts', () => {
    const base = buildXlsxFromSheets([
      {
        name: 'Raw',
        rows: [
          ['Region', 'Sales'],
          ['East', 100],
          ['West', 250]
        ]
      }
    ])

    const edited = editXlsxWorkbook(base.bytes, [
      { rename_sheet: 'Raw', to: '2026 Sales' },
      {
        add_sheet: {
          name: 'Summary',
          title: 'Sales Summary',
          number_formats: [{ column: 'Amount', format: '$#,##0.00' }],
          charts: [
            {
              type: 'column',
              title: 'By Region',
              categories: 'A3:A4',
              series: [{ name: 'Amount', values: 'B3:B4' }]
            }
          ],
          rows: [
            ['Metric', 'Amount'],
            ['East', "='2026 Sales'!B2"],
            ['West', "='2026 Sales'!B3"],
            ['Total', '=SUM(B3:B4)']
          ]
        }
      },
      { cell: 'B2', sheet: '2026 Sales', value: 400 }
    ])

    const part = readOfficeParts(edited.bytes)
    expect(part('xl/workbook.xml')).toContain('name="2026 Sales"')
    expect(part('xl/workbook.xml')).toContain('name="Summary"')
    // Summary!B3 and B5 recalculated after Raw!B2 changed to 400, and chart cache reflects 400!
    expect(edited.formulas.find((f) => f.sheet === 'Summary' && f.cell === 'B3')?.value).toBe('400')
    expect(edited.formulas.find((f) => f.sheet === 'Summary' && f.cell === 'B5')?.value).toBe('650')
    expect(part('xl/charts/chart1.xml')).toContain('<c:v>400</c:v>')

    expect(() => editXlsxWorkbook(base.bytes, [{ rename_sheet: 'Raw', to: 'History' }])).toThrow(/reserved/i)
  })

  it('rejects disallowed or circular newly added formulas', () => {
    const base = buildXlsxFromSheets([{ name: 'S', rows: [['A', 'B'], [1, 2]] }])
    for (const bad of ['=WEBSERVICE("https://x.test")', '=HYPERLINK("https://x.test")', '=LET(x,1,x)', '=UNIQUE(A2:A2)']) {
      expect(() => editXlsxWorkbook(base.bytes, [{ cell: 'B2', value: bad }]), bad).toThrow()
    }
    expect(() => editXlsxWorkbook(base.bytes, [{ cell: 'B2', value: '=SUM(A2:B2)' }])).toThrow(/refers to itself/i)
  })
})

describe('editXlsxWorkbook on third-party complex .xlsx files', () => {
  it('preserves untouched parts byte-for-byte, preserves rich text/rPh/panes/headers, removes calcChain, recalculates mutual cross-sheet refs', () => {
    const orig = buildThirdPartyComplexXlsx()
    const origZip = openOoxmlZipArchive(orig, 'orig.xlsx')
    const edited = editXlsxWorkbook(orig, [{ sheet: 'Orders', cell: 'C2', value: 15 }])

    expect(edited.removedCalcChain).toBe(true)
    const nextZip = openOoxmlZipArchive(edited.bytes, 'edited.xlsx')
    const part = readOfficeParts(edited.bytes)

    // calcChain removed from ZIP, workbook.xml.rels, and [Content_Types].xml.
    expect(nextZip.listEntries()).not.toContain('xl/calcChain.xml')
    expect(part('xl/_rels/workbook.xml.rels')).not.toContain('calcChain')
    expect(part('[Content_Types].xml')).not.toContain('calcChain')

    // Untouched parts are strictly byte-for-byte identical!
    for (const untouched of [
      'xl/worksheets/sheet3.xml',
      'xl/theme/theme1.xml',
      'xl/media/logo.png',
      'xl/styles.xml',
      'xl/sharedStrings.xml'
    ]) {
      expect(Buffer.compare(origZip.readEntryBytes(untouched)!, nextZip.readEntryBytes(untouched)!), untouched).toBe(0)
    }

    // Shared formula D2:D3 expanded & recalculated (15*50=750, 20*50=1000 -> D4=1750); mutual ref Rates!C2 = 1750*2 = 3500!
    const sheet1 = part('xl/worksheets/sheet1.xml')
    const sheet2 = part('xl/worksheets/sheet2.xml')
    expect(cellXml(sheet1, 'D2')).toContain('<f>C2*Rates!$B$2</f><v>750</v>')
    expect(cellXml(sheet1, 'D3')).toContain('<f>C3*Rates!$B$2</f><v>1000</v>')
    expect(cellXml(sheet1, 'D4')).toContain('<f>SUM(D2:D3)</f><v>1750</v>')
    expect(cellXml(sheet2, 'C2')).toContain('<f>Orders!D4*2</f><v>3500</v>')

    // Pass-through formula SUBTOTAL(9,D2:D3) had stale <v>1500</v> stripped and fullCalcOnLoad="1" set.
    expect(cellXml(sheet1, 'D5')).toContain('<f>SUBTOTAL(9,D2:D3)</f>')
    expect(cellXml(sheet1, 'D5')).not.toContain('<v>1500</v>')
    expect(part('xl/workbook.xml')).toContain('fullCalcOnLoad="1"')

    // Frozen pane and headerFooter preserved untouched.
    expect(sheet1).toContain('state="frozen"')
    expect(sheet1).toContain('<headerFooter><oddHeader>&amp;CConfidential</oddHeader></headerFooter>')
  })

  it('shifts formulas, CF, DV, hyperlinks, comments, VML, tables, charts, drawings, definedNames, and keeps rich text/rPh', () => {
    const orig = buildThirdPartyComplexXlsx()
    const edited = editXlsxWorkbook(orig, [
      { sheet: 'Orders', insert_rows: 3, values: [['2026-12-03', 'Tea', 5, '=C3*Rates!$B$2']] },
      { sheet: 'Orders', insert_column: 'E', header: 'Note', values: ['a', 'b', 'c'] },
      { sheet: 'Orders', cell: 'A1', value: 'OrderDate' },
      { rename_sheet: 'Orders', to: 'Q1 Orders' }
    ])
    const part = readOfficeParts(edited.bytes)
    const sheet1 = part('xl/worksheets/sheet1.xml')
    const sheet2 = part('xl/worksheets/sheet2.xml')

    // Rich text + phonetic run in sharedStrings survived after appending new strings.
    expect(part('xl/sharedStrings.xml')).toContain('<r><rPr><b/></rPr><t>Coffee</t></r><r><t> Beans</t></r><rPh sb="0" eb="6"><t>kafei</t></rPh>')
    // Formulas & mutual cross-sheet refs shifted and renamed.
    expect(cellXml(sheet1, 'D4')).toContain('<f>C4*Rates!$B$2</f><v>1000</v>')
    expect(cellXml(sheet1, 'D5')).toContain('<f>SUM(D2:D4)</f><v>1750</v>')
    expect(cellXml(sheet1, 'D6')).toContain('<f>SUBTOTAL(9,D2:D4)</f>')
    expect(cellXml(sheet2, 'C2')).toContain('<f>&apos;Q1 Orders&apos;!D5*2</f><v>3500</v>')
    // Conditional formatting, data validation, hyperlink shifted.
    expect(sheet1).toContain('<conditionalFormatting sqref="D2:D4">')
    expect(sheet1).toContain('sqref="B2:B4"')
    expect(sheet1).toContain('<hyperlink ref="B2" location="Rates!A2"/>')
    // Comments & VML note shifted from C3 (row 2) -> C4 (row 3).
    expect(part('xl/comments1.xml')).toContain('ref="C4"')
    const editedZip = openOoxmlZipArchive(edited.bytes, 'edited-complex.xlsx')
    expect(editedZip.readXmlEntry('xl/drawings/vmlDrawing1.vml')).toContain('<x:Row>3</x:Row>')
    // Table ref, autoFilter, columns expanded & header A1 synced to OrderDate.
    const table1 = part('xl/tables/table1.xml')
    expect(table1).toContain('ref="A1:E4"')
    expect(table1).toContain('<autoFilter ref="A1:E4"/>')
    expect(table1).toContain('<tableColumns count="5">')
    expect(table1).toContain('name="OrderDate"')
    expect(table1).toContain('name="Note"')
    // Chart <c:f> shifted, sheet renamed, caches refreshed to 3 points.
    const chart1 = part('xl/charts/chart1.xml')
    expect(chart1).toContain('&apos;Q1 Orders&apos;!$B$2:$B$4')
    expect(chart1).toContain('&apos;Q1 Orders&apos;!$D$2:$D$4')
    expect(chart1).toContain('<c:ptCount val="3"/>')
    expect(chart1).toContain('<c:v>Tea</c:v>')
    expect(chart1).toContain('<c:v>250</c:v>')
    // DefinedNames shifted & renamed.
    const wb = part('xl/workbook.xml')
    expect(wb).toContain('&apos;Q1 Orders&apos;!$A$1:$E$5')
    expect(wb).toContain('&apos;Q1 Orders&apos;!$D$2:$D$4')
    // Drawing anchor shifts when inserting a column to the left of the drawing (col 5).
    const movedChart = editXlsxWorkbook(orig, [{ sheet: 'Orders', insert_column: 'B', header: 'Code' }])
    expect(readOfficeParts(movedChart.bytes)('xl/drawings/drawing1.xml')).toContain('<xdr:col>6</xdr:col>')
  })

  it('respects 1904 date system serials and defers 1904-sensitive date formulas to Excel', () => {
    const orig1904 = buildThirdPartyComplexXlsx({ date1904: true })
    const edited = editXlsxWorkbook(orig1904, [
      { sheet: 'Orders', cell: 'A2', value: '2026-12-10' },
      { sheet: 'Orders', cell: 'E2', value: '=YEAR(A2)' }
    ])
    const part = readOfficeParts(edited.bytes)
    expect(part('xl/workbook.xml')).toContain('date1904="1"')
    expect(part('xl/workbook.xml')).toContain('fullCalcOnLoad="1"')
    // 2026-12-10 in 1904 system = 44904 (1900 serial 46366 minus 1462).
    expect(cellXml(part('xl/worksheets/sheet1.xml'), 'A2')).toContain('<v>44904</v>')
    expect(cellXml(part('xl/worksheets/sheet1.xml'), 'E2')).not.toContain('<v>')
    expect(extractXlsxGroundingSource(edited.bytes, '1904.xlsx').text).toContain('2026-12-10')
  })

  it('refuses PivotTable conflicts, macros, encrypted, and corrupted files cleanly', () => {
    const pivot = buildPivotWorkbookXlsx()
    expect(() => editXlsxWorkbook(pivot, [{ sheet: 'PivotSheet', insert_rows: 2 }])).toThrow(/PivotTable/i)
    expect(() => editXlsxWorkbook(pivot, [{ sheet: 'RawData', insert_rows: 2 }])).toThrow(/PivotTable/i)
    expect(() => editXlsxWorkbook(pivot, [{ rename_sheet: 'RawData', to: 'NewRaw' }])).toThrow(/PivotTable/i)
    expect(() => editXlsxWorkbook(pivot, [{ sheet: 'RawData', cell: 'B2', value: 999 }])).toThrow(/PivotTable/i)
    // Unrelated cells outside PivotTable source/location remain editable.
    const unrelated = editXlsxWorkbook(pivot, [{ sheet: 'RawData', cell: 'D1', value: 'Note' }])
    const unrelatedParts = readOfficeParts(unrelated.bytes)
    expect(unrelatedParts('xl/sharedStrings.xml')).toContain('>Note</t>')
    expect(unrelatedParts('xl/worksheets/sheet1.xml')).toContain('<c r="D1" t="s"><v>0</v></c>')

    expect(() => editXlsxWorkbook(buildMacroWorkbookBytes(), [{ cell: 'A1', value: 2 }])).toThrow(/macro/i)
    const ole2 = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0, 0, 0])
    expect(() => editXlsxWorkbook(ole2, [{ cell: 'A1', value: 1 }])).toThrow()
    expect(() => editXlsxWorkbook(Buffer.from('not a zip file'), [{ cell: 'A1', value: 1 }])).toThrow()
  })
})
