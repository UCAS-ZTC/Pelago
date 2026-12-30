import { describe, expect, it } from 'vitest'
import { extractXlsxGroundingSource } from '../pelago-grounding/pelago-ooxml-source-parser'
import { readOfficeParts } from './office-test-package'
import { buildXlsxFromSheets } from './pelago-xlsx-writer'

const SALES = [
  ['店铺', '销售额', '编号'],
  ['东店', 1200.5, '00123'],
  ['西店', 800, '110101199001011234'],
  ['东店', 99.5, '7'],
  ['合计', '=SUM(B2:B4)']
]

function cell(xml: string, ref: string): string {
  return new RegExp(`<c r="${ref}"[^>]*(?:/>|>.*?</c>)`).exec(xml)?.[0] ?? ''
}

describe('buildXlsxFromSheets', () => {
  it('stores numbers as numbers, text as text, and a formula with its value', () => {
    const written = buildXlsxFromSheets([{ name: '销售', rows: SALES }])
    const part = readOfficeParts(written.bytes)
    const sheet = part('xl/worksheets/sheet1.xml')
    expect(cell(sheet, 'B2')).toBe('<c r="B2"><v>1200.5</v></c>')
    expect(cell(sheet, 'C2')).toMatch(/t="s"><v>\d+<\/v>/)
    expect(part('xl/sharedStrings.xml')).toContain('>00123<')
    expect(part('xl/sharedStrings.xml')).toContain('>110101199001011234<')
    expect(cell(sheet, 'B5')).toMatch(/^<c r="B5" s="\d+"><f>SUM\(B2:B4\)<\/f><v>2100<\/v><\/c>$/)
    expect(part('xl/workbook.xml')).toContain('<sheet name="销售" sheetId="1" r:id="rId1"/>')
    expect(part('xl/workbook.xml')).not.toContain('fullCalcOnLoad')
    expect(written.formulas).toEqual([
      {
        sheet: '销售',
        cell: 'B5',
        label: '合计',
        formula: '=SUM(B2:B4)',
        value: '2100',
        isError: false
      }
    ])
  })

  it('makes the row of totals bold and prints every column on one page', () => {
    const sheetOf = (rows: unknown[][]) => {
      const part = readOfficeParts(buildXlsxFromSheets([{ name: 'A', rows }]).bytes)
      return { sheet: part('xl/worksheets/sheet1.xml'), styles: part('xl/styles.xml') }
    }
    const { sheet, styles } = sheetOf(SALES)
    const style = Number(/s="(\d+)"/.exec(cell(sheet, 'A5'))?.[1])
    const looks = [...styles.split('<cellXfs')[1]!.matchAll(/<xf [^>]*>/g)].map(([xf]) => xf)
    expect(looks[style]).toContain('fontId="1"')
    expect(cell(sheet, 'A4')).not.toContain(' s=')
    expect(sheet).toContain('<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension')
    expect(sheet).toMatch(/<\/sheetData><pageMargins [^>]*\/><pageSetup paperSize="9" fitToHeight="0" orientation="portrait"\/><\/worksheet>$/)

    const wide = Array.from({ length: 12 }, (_, index) => `column number ${index}`)
    expect(sheetOf([wide, wide]).sheet).toContain('orientation="landscape"')
    // A shop called "Total Fitness" is no total.
    expect(cell(sheetOf([['shop'], ['Totally Fit']]).sheet, 'A2')).not.toContain(' s=')
  })

  it('freezes a bold header and fits the columns, Chinese counting double', () => {
    const part = readOfficeParts(
      buildXlsxFromSheets([
        {
          name: 'A',
          rows: [
            ['名称', 'x'],
            ['一二三四五六七八九十', 'abcdefghij']
          ]
        },
        { name: 'B', rows: [['x']], header: false }
      ]).bytes
    )
    const sheet = part('xl/worksheets/sheet1.xml')
    expect(sheet).toContain(
      '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>'
    )
    expect(sheet).toContain('<col min="1" max="1" width="22" customWidth="1"/>')
    expect(sheet).toContain('<col min="2" max="2" width="12" customWidth="1"/>')
    const style = Number(/ s="(\d+)"/.exec(cell(sheet, 'A1'))![1])
    const looks = /<cellXfs[^>]*>(.*)<\/cellXfs>/
      .exec(part('xl/styles.xml'))![1]!
      .match(/<xf .*?(?:\/>|<\/xf>)/g)!
    expect(looks[style]).toContain('fontId="1"')
    expect(part('xl/worksheets/sheet2.xml')).not.toContain('<pane')
    expect(cell(part('xl/worksheets/sheet2.xml'), 'A1')).not.toContain(' s=')
  })

  it('formats columns by letter or by header text', () => {
    const rows = [
      ['Shop', 'Total', 'Share'],
      ['N', 1234.5, 0.25]
    ]
    const part = readOfficeParts(
      buildXlsxFromSheets([
        {
          name: 'S',
          rows,
          number_formats: [
            { column: 'B', format: '\u00a5#,##0.00' },
            { column: 'Share', format: '0.0%' }
          ]
        }
      ]).bytes
    )
    expect(part('xl/styles.xml')).toContain('formatCode="\u00a5#,##0.00"')
    expect(cell(part('xl/worksheets/sheet1.xml'), 'B2')).toMatch(/ s="\d"><v>1234.5</)
    const withFormat = (column: string, format: string) => () =>
      buildXlsxFromSheets([{ name: 'S', rows, number_formats: [{ column, format }] }])
    expect(withFormat('Z', '0')).toThrow(/no column "Z"/)
    expect(withFormat('B', '[Red]0;;;"x')).toThrow(/not supported/)
  })

  it('leaves the value to Excel when only Excel can know it', () => {
    const written = buildXlsxFromSheets([
      { name: 'S', header: false, rows: [['b', 'a', '=IF(A1<B1,1,2)', '=C1+1', '=1+1']] }
    ])
    const part = readOfficeParts(written.bytes)
    const sheet = part('xl/worksheets/sheet1.xml')
    expect(cell(sheet, 'C1')).toBe('<c r="C1"><f>IF(A1&lt;B1,1,2)</f></c>')
    expect(cell(sheet, 'D1')).toBe('<c r="D1"><f>C1+1</f></c>')
    expect(cell(sheet, 'E1')).toContain('<v>2</v>')
    expect(part('xl/workbook.xml')).toContain('fullCalcOnLoad="1"')
    expect(written.formulas.map((formula) => formula.value)).toEqual([undefined, undefined, '2'])
  })

  it('keeps an escaped "=" as text, and refuses it as a formula otherwise', () => {
    const part = readOfficeParts(
      buildXlsxFromSheets([{ name: 'S', rows: [["'=HYPERLINK(1)", '-5', '+1', '@x', '=']] }]).bytes
    )
    const strings = part('xl/sharedStrings.xml')
    expect(strings).toContain('>=HYPERLINK(1)<')
    expect(strings).toContain('>-5<')
    expect(part('xl/worksheets/sheet1.xml')).not.toContain('<f>')
    expect(part('xl/styles.xml')).toContain('quotePrefix="1"')
  })

  it('writes line breaks, booleans, errors and odd characters', () => {
    const part = readOfficeParts(
      buildXlsxFromSheets([
        {
          name: "O'Neil & <Co>",
          header: false,
          rows: [['a\r\nb', true, '=1/0', 'x\u0002_x0041_y', null, '']]
        }
      ]).bytes
    )
    const sheet = part('xl/worksheets/sheet1.xml')
    expect(part('xl/sharedStrings.xml')).toContain('>a\nb<')
    expect(part('xl/sharedStrings.xml')).toContain('>x_x005F_x0041_y<')
    expect(cell(sheet, 'B1')).toBe('<c r="B1" t="b"><v>1</v></c>')
    expect(cell(sheet, 'C1')).toBe('<c r="C1" t="e"><f>1/0</f><v>#DIV/0!</v></c>')
    expect(cell(sheet, 'E1')).toBe('')
    expect(part('xl/workbook.xml')).toContain('name="O&apos;Neil &amp; &lt;Co&gt;"')
  })

  it('checks sheet names, shapes and limits', () => {
    const named =
      (...names: string[]) =>
      () =>
        buildXlsxFromSheets(names.map((name) => ({ name, rows: [['a']] })))
    expect(named('x'.repeat(32))).toThrow(/32 characters/)
    expect(named('a/b')).toThrow(/does not allow/)
    expect(named("'a")).toThrow(/apostrophe/)
    expect(named('Data', 'data')).toThrow(/used twice/)
    expect(named('')).not.toThrow()
    expect(() => buildXlsxFromSheets('x')).toThrow(/must be a list/)
    expect(() => buildXlsxFromSheets([])).toThrow(/must be a list/)
    expect(() => buildXlsxFromSheets([{ name: 'a' }])).toThrow(/needs "rows"/)
    const rows = (value: unknown) => () => buildXlsxFromSheets([{ name: 'a', rows: value }])
    expect(rows([{ a: 1 }])).toThrow(/row 1 must be a list/)
    expect(rows([[{}]])).toThrow(/cell A1 must be text/)
    expect(rows([[1234567890123456]])).toThrow(/as text/)
    expect(rows([['x'.repeat(32_768)]])).toThrow(/32767/)
    expect(rows([Array.from({ length: 257 }, () => 1)])).toThrow(/257 cells/)
    expect(rows(Array.from({ length: 20_001 }, () => []))).toThrow(/20001 rows/)
  })

  it('can be read back by Pelago', () => {
    const { bytes } = buildXlsxFromSheets([
      { name: '销售', rows: SALES },
      {
        name: '汇总',
        rows: [
          ['店铺', '合计'],
          ['东店', '=SUMIF(销售!A:A,A2,销售!B:B)']
        ]
      }
    ])
    expect(extractXlsxGroundingSource(bytes, 'x.xlsx').text).toBe(
      [
        '=== Sheet: 销售 ===',
        '\tA\tB\tC',
        '1\t店铺\t销售额\t编号',
        '2\t东店\t1200.5\t00123',
        '3\t西店\t800\t110101199001011234',
        '4\t东店\t99.5\t7',
        '5\t合计\t2100 (=SUM(B2:B4))',
        '=== Sheet: 汇总 ===',
        '\tA\tB',
        '1\t店铺\t合计',
        "2\t东店\t1300 (=SUMIF('销售'!A:A,A2,'销售'!B:B))"
      ].join('\n')
    )
  })
})
