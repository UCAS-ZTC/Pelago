import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { formatHelp } from '../../cli/discovery/help'
import { COMMAND_SPECS } from '../../cli/specs'
import { parseXlsxSheetsForPreview } from '../../renderer/src/components/pelago-evidence/pelago-office-preview-model'
import { buildCompactIrTool } from '../pelago-direct/pelago-direct-compact-tool-catalog'
import { execDirectReadFile } from '../pelago-direct/pelago-direct-read-doc'
import { executeDirectSandboxedTool } from '../pelago-direct/pelago-direct-tool-runner'
import { extractXlsxGroundingSource } from '../pelago-grounding/pelago-ooxml-source-parser'
import { readOfficeParts } from './office-test-package'
import { PELAGO_DIRECT_OFFICE_TOOLS } from './pelago-office-tool-defs'
import { buildXlsxFromSheets } from './pelago-xlsx-writer'

const tempDirs: string[] = []
function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-xlsx-finished-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('finished Excel workbook options', () => {
  it('stays byte-for-byte identical to the legacy format when no new options are passed', () => {
    const now = new Date('2026-12-29T00:00:00Z')
    const legacy = buildXlsxFromSheets(
      [
        {
          name: 'Sales',
          rows: [
            ['Shop', 'Amount'],
            ['North', 1200.5],
            ['Total', '=SUM(B2:B2)']
          ],
          number_formats: [{ column: 'B', format: '#,##0.00' }]
        }
      ],
      { now }
    )
    const part = readOfficeParts(legacy.bytes)
    const sheetXml = part('xl/worksheets/sheet1.xml')
    const workbookXml = part('xl/workbook.xml')
    const stylesXml = part('xl/styles.xml')

    expect(sheetXml).toBe(
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:B3"/>' +
        '<sheetViews><sheetView tabSelected="1" workbookViewId="0">' +
        '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>' +
        '<selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews>' +
        '<sheetFormatPr defaultRowHeight="16.5"/>' +
        '<cols><col min="1" max="1" width="8" customWidth="1"/><col min="2" max="2" width="10" customWidth="1"/></cols>' +
        '<sheetData>' +
        '<row r="1"><c r="A1" s="1" t="s"><v>0</v></c><c r="B1" s="1" t="s"><v>1</v></c></row>' +
        '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2" s="2"><v>1200.5</v></c></row>' +
        '<row r="3"><c r="A3" s="3" t="s"><v>3</v></c><c r="B3" s="4"><f>SUM(B2:B2)</f><v>1200.5</v></c></row>' +
        '</sheetData>' +
        '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>' +
        '<pageSetup paperSize="9" fitToHeight="0" orientation="portrait"/></worksheet>'
    )
    expect(workbookXml).not.toContain('<definedNames>')
    expect(stylesXml).toContain('<fonts count="2">')
    expect(part('[Content_Types].xml')).not.toContain('drawing')
    expect(part('[Content_Types].xml')).not.toContain('chart')
    // Determinism check with identical timestamp.
    expect(
      buildXlsxFromSheets(
        [
          {
            name: 'Sales',
            rows: [
              ['Shop', 'Amount'],
              ['North', 1200.5],
              ['Total', '=SUM(B2:B2)']
            ],
            number_formats: [{ column: 'B', format: '#,##0.00' }]
          }
        ],
        { now }
      ).bytes.equals(legacy.bytes)
    ).toBe(true)
  })

  it('supports multi-line title with merged cells, shifted header/freeze/formats, and final row formulas', () => {
    const built = buildXlsxFromSheets([
      {
        name: '营业额',
        title: ['2026年12月每日营业额', '单位：人民币（元）'],
        rows: [
          ['日期', '门店', '营业额'],
          ['2026-12-01', '旗舰店', 15000],
          ['2026-12-02', '旗舰店', 18000],
          ['合计', null, '=SUM(C4:C5)']
        ],
        number_formats: [{ column: '营业额', format: '\u00a5#,##0.00' }]
      }
    ])
    const part = readOfficeParts(built.bytes)
    const sheet = part('xl/worksheets/sheet1.xml')
    const styles = part('xl/styles.xml')
    const wb = part('xl/workbook.xml')

    expect(sheet).toContain('<mergeCells count="2"><mergeCell ref="A1:C1"/><mergeCell ref="A2:C2"/></mergeCells>')
    expect(sheet).toContain('<pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/>')
    expect(sheet).toContain('<row r="1" ht="28" customHeight="1">')
    expect(sheet).toContain('<row r="2" ht="20" customHeight="1">')
    expect(styles).toContain('<fonts count="4">')
    expect(styles).toContain('<b/><sz val="14"/>')
    expect(wb).toContain(
      '<definedName name="_xlnm.Print_Titles" localSheetId="0">&apos;营业额&apos;!$3:$3</definedName>'
    )
    expect(built.formulas[0]).toMatchObject({ cell: 'C6', value: '33000', isError: false })
    expect(built.formulaRefWarnings).toEqual([])
    expect(built.sheets[0]).toMatchObject({
      titleRows: [1, 2],
      headerRow: 3,
      dataRows: [4, 5],
      totalRows: [6, 6]
    })
    // Full-column SUM in another column skips title and header rows without false text warnings.
    const fullCol = buildXlsxFromSheets([
      {
        name: 'S',
        title: 'Report',
        rows: [
          ['Item', 'Val', 'All'],
          ['A', 10, '=SUM(B:B)']
        ]
      }
    ])
    expect(fullCol.formulas[0]?.value).toBe('10')
    expect(fullCol.formulaRefWarnings).toEqual([])
  })

  it('adds autoFilter and _xlnm._FilterDatabase excluding total rows', () => {
    const built = buildXlsxFromSheets([
      {
        name: 'Data',
        title: 'Sales Report',
        rows: [
          ['Shop', 'Revenue'],
          ['North', 100],
          ['South', 200],
          ['Subtotal', '=SUM(B3:B4)'],
          ['Average', '=AVERAGE(B3:B4)']
        ],
        filter: true,
        total_rows: 2
      }
    ])
    const part = readOfficeParts(built.bytes)
    const sheet = part('xl/worksheets/sheet1.xml')
    const wb = part('xl/workbook.xml')

    expect(sheet).toContain('<autoFilter ref="A2:B4"/>')
    expect(sheet.indexOf('<autoFilter')).toBeLessThan(sheet.indexOf('<mergeCells'))
    expect(wb).toContain(
      '<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">&apos;Data&apos;!$A$2:$B$4</definedName>'
    )
    expect(built.sheets[0]).toMatchObject({
      filterRange: 'A2:B4',
      totalRows: [5, 6]
    })
    // Both trailing total rows carry bold + top-border style.
    const styles = part('xl/styles.xml')
    const xfs = /<cellXfs[^>]*>(.*)<\/cellXfs>/.exec(styles)![1]!.match(/<xf .*?(?:\/>|<\/xf>)/g)!
    for (const ref of ['A5', 'B5', 'A6', 'B6']) {
      const styleIdx = Number(new RegExp(`<c r="${ref}" s="(\\d+)"`).exec(sheet)![1])
      expect(xfs[styleIdx]).toContain('fontId="1"')
      expect(xfs[styleIdx]).toContain('borderId="2"')
    }
  })

  it('respects column_widths and wrap_columns (top-aligned) and rejects invalid widths/columns', () => {
    const built = buildXlsxFromSheets([
      {
        name: 'Notes',
        rows: [
          ['ID', 'Remark'],
          ['001', 'Long multi-sentence note about store operations and staffing.']
        ],
        column_widths: [{ column: 'A', width: 14 }, { column: 'Remark', width: 36 }],
        wrap_columns: ['Remark']
      }
    ])
    const part = readOfficeParts(built.bytes)
    const sheet = part('xl/worksheets/sheet1.xml')
    const styles = part('xl/styles.xml')

    expect(sheet).toContain('<col min="1" max="1" width="14" customWidth="1"/>')
    expect(sheet).toContain('<col min="2" max="2" width="36" customWidth="1"/>')
    const styleIdx = Number(/<c r="B2" s="(\d+)"/.exec(sheet)![1])
    const xfs = /<cellXfs[^>]*>(.*)<\/cellXfs>/.exec(styles)![1]!.match(/<xf .*?(?:\/>|<\/xf>)/g)!
    expect(xfs[styleIdx]).toContain('<alignment vertical="top" wrapText="1"/>')

    expect(() =>
      buildXlsxFromSheets([{ name: 'S', rows: [['A']], column_widths: [{ column: 'A', width: 2 }] }])
    ).toThrow(/between 4 and 120/)
    expect(() =>
      buildXlsxFromSheets([{ name: 'S', rows: [['A']], column_widths: [{ column: 'A', width: 200 }] }])
    ).toThrow(/between 4 and 120/)
    expect(() =>
      buildXlsxFromSheets([{ name: 'S', rows: [['A']], column_widths: [{ column: 'Z', width: 12 }] }])
    ).toThrow(/no column "Z"/)
    expect(() =>
      buildXlsxFromSheets([{ name: 'S', rows: [['A']], wrap_columns: ['Missing'] }])
    ).toThrow(/no column "Missing"/)
  })

  it('writes real Excel date serials only when the column has a date number_format and supports WEEKDAY/TEXT', () => {
    const built = buildXlsxFromSheets([
      {
        name: 'Dates',
        rows: [
          ['ISO', 'CNDate', 'Short', 'PlainTextDate', 'Weekday', 'TextFmt'],
          ['2026-12-01', '2026年12月1日', '2026/12/01', '2026-12-01', '=WEEKDAY(A2,2)', '=TEXT(A2,"ddd")'],
          ['合计', '2026-02-29', '待定', '2026-12-02', '=COUNT(A2:A2)', 'ok']
        ],
        number_formats: [
          { column: 'A', format: 'yyyy-mm-dd' },
          { column: 'B', format: 'yyyy年m月d日' },
          { column: 'C', format: 'm/d' }
        ]
      }
    ])
    const part = readOfficeParts(built.bytes)
    const sheet = part('xl/worksheets/sheet1.xml')
    const styles = part('xl/styles.xml')

    // 2026-12-01 is Excel serial 46357, stored as numeric (no t="s").
    expect(sheet).toMatch(/<c r="A2" s="\d+"><v>46357<\/v><\/c>/)
    expect(sheet).toMatch(/<c r="B2" s="\d+"><v>46357<\/v><\/c>/)
    expect(sheet).toMatch(/<c r="C2" s="\d+"><v>46357<\/v><\/c>/)
    // Column D has no date format -> remains shared string.
    expect(sheet).toMatch(/<c r="D2" t="s"><v>\d+<\/v><\/c>/)
    // Non-date or invalid leap date in date columns stays text.
    expect(sheet).toMatch(/<c r="A3" s="\d+" t="s"><v>\d+<\/v><\/c>/)
    expect(sheet).toMatch(/<c r="B3" s="\d+" t="s"><v>\d+<\/v><\/c>/)
    // 2026-12-01 is a Tuesday -> WEEKDAY(..., 2) = 2; TEXT delegates to Excel (fullCalcOnLoad=1).
    expect(built.formulas.find((f) => f.cell === 'E2')?.value).toBe('2')
    expect(built.formulas.find((f) => f.cell === 'F2')?.value).toBeUndefined()
    expect(built.formulas.find((f) => f.cell === 'E3')?.value).toBe('1')
    expect(part('xl/workbook.xml')).toContain('fullCalcOnLoad="1"')
    // Date column auto-widths are wide enough to never display ####.
    expect(Number(/<col min="1" max="1" width="(\d+)"/.exec(sheet)![1])).toBeGreaterThanOrEqual(12)
    expect(Number(/<col min="2" max="2" width="(\d+)"/.exec(sheet)![1])).toBeGreaterThanOrEqual(16)
    expect(styles).toContain('formatCode="yyyy-mm-dd"')

    const readBack = extractXlsxGroundingSource(built.bytes, 'dates.xlsx')
    expect(readBack.text).toContain('2\t2026-12-01\t2026-12-01\t2026-12-01\t2026-12-01\t2 (=WEEKDAY(A2,2))')
  })

  it('builds column, bar, line, and pie DrawingML charts with proper axes, legends, caches, and strict validation', () => {
    const built = buildXlsxFromSheets([
      {
        name: 'Metrics',
        rows: [
          ['Month', 'Sales', 'Profit', 'Label'],
          ['Jan', 100, 30, 'text1'],
          ['Feb', 150, 45, 'text2'],
          ['Mar', 180, 60, 'text3']
        ],
        charts: [
          {
            type: 'line',
            title: 'Single Line',
            categories: 'A2:A4',
            series: [{ name: 'Sales', values: 'B2:B4' }]
          },
          {
            type: 'bar',
            title: 'Dual Bar',
            categories: 'A2:A4',
            series: [
              { name: 'Sales', values: 'B2:B4' },
              { name: 'Profit', values: 'C2:C4' }
            ]
          },
          {
            type: 'pie',
            title: 'Share',
            categories: 'A2:A4',
            series: [{ name: 'Sales', values: 'B2:B4' }],
            place: 'N2'
          }
        ]
      }
    ])
    const part = readOfficeParts(built.bytes)
    const sheet = part('xl/worksheets/sheet1.xml')
    const drawing = part('xl/drawings/drawing1.xml')
    const lineXml = part('xl/charts/chart1.xml')
    const barXml = part('xl/charts/chart2.xml')
    const pieXml = part('xl/charts/chart3.xml')

    // Worksheet drawing element appears after pageSetup.
    expect(sheet.indexOf('<pageSetup')).toBeLessThan(sheet.indexOf('<drawing r:id="rId1"/>'))
    expect(part('xl/worksheets/_rels/sheet1.xml.rels')).toContain('../drawings/drawing1.xml')
    expect(part('xl/drawings/_rels/drawing1.xml.rels')).toContain('../charts/chart3.xml')
    expect(part('[Content_Types].xml')).toContain('/xl/drawings/drawing1.xml')
    expect(part('[Content_Types].xml')).toContain('/xl/charts/chart3.xml')

    // Default place: 4 cols (A-D) -> blank col E -> chart 1 at F1, chart 2 stacked at F19; explicit N2 for chart 3.
    expect(built.sheets[0]!.charts.map((c) => c.place)).toEqual(['F1', 'F19', 'N2'])
    expect(drawing).toContain('<xdr:col>5</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row>')

    // Single-series line chart omits legend; multi-series bar has legend and swapped axes; pie shows percent.
    expect(lineXml).toContain('<c:lineChart>')
    expect(lineXml).not.toContain('<c:legend>')
    expect(lineXml).toContain('<c:v>150</c:v>')
    expect(barXml).toContain('<c:barDir val="bar"/>')
    expect(barXml).toContain('<c:legend>')
    expect(barXml).toMatch(/<c:catAx>.*<c:axPos val="l"\/>/)
    expect(barXml).toMatch(/<c:valAx>.*<c:axPos val="b"\/>/)
    expect(pieXml).toContain('<c:pieChart><c:varyColors val="1"/>')
    expect(pieXml).toContain('<c:showPercent val="1"/>')

    // Invalid chart references fail loudly with clear cause.
    const badChart = (chart: unknown) => () =>
      buildXlsxFromSheets([
        {
          name: 'M',
          rows: [
            ['Cat', 'Val', 'Note'],
            ['A', 10, 'x'],
            ['B', 20, 'y']
          ],
          charts: [chart]
        }
      ])
    expect(badChart({ type: 'line', categories: 'A2:A9', series: [{ name: 'V', values: 'B2:B9' }] })).toThrow(
      /does not exist/
    )
    expect(badChart({ type: 'line', categories: 'A2:A3', series: [{ name: 'V', values: 'B2:B2' }] })).toThrow(
      /same length/
    )
    expect(badChart({ type: 'column', categories: 'A2:A3', series: [{ name: 'N', values: 'C2:C3' }] })).toThrow(
      /only text/
    )
    expect(badChart({ type: 'radar', categories: 'A2:A3', series: [{ name: 'V', values: 'B2:B3' }] })).toThrow(
      /column, bar, line, pie/
    )
    expect(
      badChart({
        type: 'pie',
        categories: 'A2:A3',
        series: [
          { name: 'V1', values: 'B2:B3' },
          { name: 'V2', values: 'B2:B3' }
        ]
      })
    ).toThrow(/pie chart takes 1 series/)
  })

  it('rejects unknown sheet and nested options instead of silently ignoring typos', () => {
    expect(() =>
      buildXlsxFromSheets([{ name: 'S', rows: [['A'], [1]], auto_filter: true }])
    ).toThrow(/unknown option "auto_filter"/)
    expect(() =>
      buildXlsxFromSheets([{ name: 'S', rows: [['A'], [1]], chart: [] }])
    ).toThrow(/unknown option "chart"/)
    expect(() =>
      buildXlsxFromSheets([{ name: 'S', rows: [['A'], [1]], column_widths: [{ column: 'A', w: 12 }] }])
    ).toThrow(/unknown option "w"/)
    expect(() =>
      buildXlsxFromSheets([
        {
          name: 'S',
          rows: [['A', 'B'], ['x', 1]],
          charts: [{ type: 'line', categories: 'A2:A2', series: [{ name: 'B', values: 'B2:B2' }], pos: 'D2' }]
        }
      ])
    ).toThrow(/unknown option "pos"/)
  })

  it('builds a full 2-sheet 31-row shareholder workbook and exposes layout/charts on write, read_file, and UI preview', async () => {
    const dir = makeDir()
    const ctx = { launchDirectory: dir, sessionId: 'xlsx-combo-1' }
    const dailyRows: unknown[][] = [
      ['日期', '星期', '订单数', '客单价', '营业额', '备注'],
      ...Array.from({ length: 31 }, (_, i) => {
        const day = String(i + 1).padStart(2, '0')
        const r = i + 4 // 2 title rows + 1 header row => data starts at row 4
        const orders = 40 + (i % 7) * 5
        const avg = 88.5 + (i % 5) * 3
        return [`2026-12-${day}`, `=WEEKDAY(A${r},2)`, orders, avg, `=C${r}*D${r}`, i === 0 ? '开业活动 & 会员日' : '常规营业']
      }),
      ['合计', null, '=SUM(C4:C34)', '=AVERAGE(D4:D34)', '=SUM(E4:E34)', '12月汇总']
    ]
    const storeRows: unknown[][] = [
      ['门店', '营业额', '占比'],
      ['东区旗舰店', 182000, '=B3/SUM($B$3:$B$5)'],
      ['西区中心店', 146500, '=B4/SUM($B$3:$B$5)'],
      ['南区社区店', 98500, '=B5/SUM($B$3:$B$5)'],
      ['合计', '=SUM(B3:B5)', '=SUM(C3:C5)']
    ]

    const created = await executeDirectSandboxedTool(
      'create_spreadsheet',
      {
        path: 'shareholder-dec-2026.xlsx',
        sheets: [
          {
            name: '每日营业额',
            title: ['2026年12月每日营业额报表', '数据区间：2026-12-01 至 2026-12-31'],
            rows: dailyRows,
            filter: true,
            total_rows: 1,
            number_formats: [
              { column: 'A', format: 'yyyy-mm-dd' },
              { column: 'C', format: '#,##0' },
              { column: 'D', format: '\u00a5#,##0.00' },
              { column: 'E', format: '\u00a5#,##0.00' }
            ],
            wrap_columns: ['F'],
            charts: [
              {
                type: 'line',
                title: '12月每日营业额趋势',
                categories: 'A4:A34',
                series: [{ name: '营业额', values: 'E4:E34' }]
              }
            ]
          },
          {
            name: '门店汇总',
            title: '各门店12月营业额对比',
            rows: storeRows,
            filter: true,
            total_rows: 1,
            number_formats: [
              { column: 'B', format: '\u00a5#,##0.00' },
              { column: 'C', format: '0.0%' }
            ],
            charts: [
              {
                type: 'column',
                title: '门店营业额柱状图',
                categories: 'A3:A5',
                series: [{ name: '营业额', values: 'B3:B5' }]
              },
              {
                type: 'pie',
                title: '门店占比',
                categories: 'A3:A5',
                series: [{ name: '占比', values: 'B3:B5' }]
              }
            ]
          }
        ]
      },
      ctx
    )
    expect(created.isError).toBe(false)
    expect(created.text).toContain('title rows 1-2, header row 3, data rows 4-34, total row 35, filter A3:F34')
    expect(created.text).toContain('Chart 1 (line "12月每日营业额趋势") at H3: categories A4:A34; series "营业额"=E4:E34')
    expect(created.text).toContain('title row 1, header row 2, data rows 3-5, total row 6, filter A2:C5')
    expect(created.text).toContain('Chart 1 (column "门店营业额柱状图") at E2')
    expect(created.text).toContain('Chart 2 (pie "门店占比") at E20')

    const read = await execDirectReadFile({ path: 'shareholder-dec-2026.xlsx' }, ctx)
    expect(read.isError).toBe(false)
    expect(read.text).toContain('Merges: A1:F1, A2:F2 | Filter: A3:F34 | Frozen: rows 1-3')
    expect(read.text).toContain('Charts (1): [1] line "12月每日营业额趋势" at H3')
    expect(read.text).toContain('Merges: A1:C1 | Filter: A2:C5 | Frozen: rows 1-2')
    expect(read.text).toContain('Charts (2): [1] column "门店营业额柱状图" at E2')
    expect(read.text).toContain('[2] pie "门店占比" at E20')
    expect(read.text).toContain('4\t2026-12-01\t2 (=WEEKDAY(A4,2))')
    expect(read.text).toContain('35\t合计')

    // Preview model parses the extracted workbook cleanly without crashing on merges or charts.
    const { readFileSync } = await import('node:fs')
    const rawExtracted = extractXlsxGroundingSource(
      readFileSync(join(dir, 'shareholder-dec-2026.xlsx')),
      'shareholder-dec-2026.xlsx'
    )
    const preview = parseXlsxSheetsForPreview(rawExtracted.text)
    expect(preview.sheets).toHaveLength(2)
    expect(preview.sheets[0]!.rows.length).toBeGreaterThanOrEqual(31)
    expect(preview.sheets[1]!.name).toBe('门店汇总')
  })

  it('handles Chinese & XML-special text, 300 rows, single-column sheets, and empty sheets cleanly', () => {
    const rows300: unknown[][] = [
      ['序号', '名称 & <标签>', '金额'],
      ...Array.from({ length: 300 }, (_, i) => [i + 1, `商品 "A${i + 1}" <x&y>`, (i + 1) * 10]),
      ['合计', '', '=SUM(C3:C302)']
    ]
    const built = buildXlsxFromSheets([
      {
        name: 'A&B <明细>',
        title: '季度报告 & <复核> "2026"',
        rows: rows300,
        filter: true,
        total_rows: 1,
        charts: [
          {
            type: 'line',
            title: '趋势 & <对比> "300行"',
            categories: 'A3:A302',
            series: [{ name: '金额 <¥>', values: 'C3:C302' }]
          }
        ]
      },
      {
        name: '单列表',
        title: '唯一列标题',
        rows: [['项目'], ['甲'], ['乙'], ['合计']],
        filter: true,
        total_rows: 1
      },
      { name: '空表', rows: [] }
    ])
    const part = readOfficeParts(built.bytes)
    // Single-column sheet with title must NOT emit an invalid A1:A1 merge.
    expect(part('xl/worksheets/sheet2.xml')).not.toContain('<mergeCells')
    expect(part('xl/worksheets/sheet2.xml')).toContain('<autoFilter ref="A2:A4"/>')
    expect(part('xl/charts/chart1.xml')).toContain('趋势 &amp; &lt;对比&gt; &quot;300行&quot;')
    expect(part('xl/charts/chart1.xml')).toContain('<c:symbol val="none"/>')
    expect(built.formulas[0]?.value).toBe('451500')

    const parsed = extractXlsxGroundingSource(built.bytes, 'edge.xlsx')
    expect(parsed.documentMap).toContain('"A&B <明细>"')
    expect(parsed.documentMap).toContain('趋势 & <对比> "300行"')
    expect(parsed.documentMap).toContain('"空表" (0 row(s) × 0 col(s))')
    expect(parseXlsxSheetsForPreview(parsed.text).sheets).toHaveLength(3)
  })

  it('documents all options with a working row-consistent example across tool schema, compact catalog, and CLI --help', () => {
    const tool = PELAGO_DIRECT_OFFICE_TOOLS.find((t) => t.name === 'create_spreadsheet')!
    const compact = buildCompactIrTool(tool)
    const cliHelp = formatHelp(COMMAND_SPECS, ['bot', 'doc', 'write'])

    for (const option of ['title', 'header', 'filter', 'total_rows', 'number_formats', 'column_widths', 'wrap_columns', 'charts']) {
      expect(JSON.stringify(tool.inputSchema), `schema ${option}`).toContain(option)
      expect(cliHelp, `cli help ${option}`).toContain(option)
    }
    expect(compact.description).toContain('total_rows')
    expect(compact.description).toContain('charts')

    // The example JSON embedded in CLI --help executes directly with zero warnings and accurate SUM.
    const exampleMatch = /Example: (\[\{.+\}\])\. Returns/.exec(cliHelp)
    expect(exampleMatch).not.toBeNull()
    const exampleSheets = JSON.parse(exampleMatch![1]!) as unknown
    const built = buildXlsxFromSheets(exampleSheets)
    expect(built.formulas).toEqual([
      {
        sheet: 'Sales',
        cell: 'B5',
        label: 'Total',
        formula: '=SUM(B3:B4)',
        value: '2700',
        isError: false
      }
    ])
    expect(built.formulaRefWarnings).toEqual([])
    expect(built.sheets[0]).toMatchObject({
      titleRows: [1, 1],
      headerRow: 2,
      dataRows: [3, 4],
      totalRows: [5, 5],
      filterRange: 'A2:B4'
    })
  })
})

it('takes the column names under header too, once, and says what header may be', () => {
  const names = ['Day', 'Sales']
  const rows = [['Mon', 3], ['Tue', 4]]
  const byName = buildXlsxFromSheets([{ name: 'S', title: 'Week', header: names, rows }])
  const byRow = buildXlsxFromSheets([{ name: 'S', title: 'Week', header: true, rows: [names, ...rows] }])
  const both = buildXlsxFromSheets([{ name: 'S', title: 'Week', header: names, rows: [names, ...rows] }])
  expect(byName.sheets).toEqual(byRow.sheets)
  expect(both.sheets).toEqual(byRow.sheets)
  expect(byName.sheets[0]).toMatchObject({ headerRow: 2, dataRows: [3, 4] })
  expect(() => buildXlsxFromSheets([{ name: 'S', header: 'Day', rows }])).toThrow('list of column names')
})
