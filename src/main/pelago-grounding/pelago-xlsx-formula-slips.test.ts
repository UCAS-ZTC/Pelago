// Formulas that are plainly off, first the one an owner got on 2027-01-02, and the tables that are right although they
// look unusual: those of our test companies, cut to what matters.
import { describe, expect, it } from 'vitest'
import { buildXlsxFromSheets } from '../pelago-office-files/pelago-xlsx-writer'
import { findFormulaSlips } from './pelago-xlsx-formula-slips'
import { formulaSlipLines, readXlsxWorksheets, slipSheetsOf } from './pelago-xlsx-worksheets'

type Cells = (string | number | null)[][]
const fileOf = (...sheets: Cells[]) =>
  buildXlsxFromSheets(sheets.map((rows, index) => ({ name: index === 0 ? '\u7269\u54c1\u6e05\u5355' : `\u8868${index}`, rows }))).bytes
const slips = (...sheets: Cells[]) => findFormulaSlips(slipSheetsOf(readXlsxWorksheets(fileOf(...sheets)))).map(({ cells, words }) => `${cells} | ${words}`)

const HEAD = ['\u7269\u54c1', '\u5355\u4f4d', '\u6570\u91cf', '\u5355\u4ef7', '\u91d1\u989d']
const ITEMS: Cells = [
  ['\u6905\u5b50', '\u628a', 64, 0],
  ['\u767d\u677f', '\u5757', 6, 50],
  ['\u7b14\u8bb0\u672c', '\u672c', 60, 6],
  ['\u7b14', '\u652f', 60, 2],
  ['\u996e\u7528\u6c34', '\u74f6', 66, 2]
]
/** The five items in rows 2 to 6, with these amounts. */
const table = (amounts: (string | number | null)[], ...rest: Cells): Cells => [HEAD, ...ITEMS.map((row, index) => [...row, amounts[index]!]), ...rest]
const RIGHT = [2, 3, 4, 5, 6].map((row) => `=C${row}*D${row}`)
const total = (formula: string, label = '\u603b\u8ba1'): Cells[number] => [label, null, null, null, formula]

describe('formulas that are off', () => {
  it('company119: every amount is that of the row above, and the total is 780 in place of 912', () => {
    const rows: Cells = [
      ['\u8bfb\u4e66\u65e5\u6d3b\u52a8\u7269\u54c1\u9884\u7b97\u6e05\u5355\uff0860 \u4eba\uff09', null, null, null, null],
      HEAD,
      ...ITEMS.map((row, index) => [...row, index === 0 ? 0 : `=C${index + 2}*D${index + 2}`]),
      total('=SUM(E3:E7)')
    ]
    expect(slips(rows)).toEqual(['E4:E7 | E4:E7 multiply the numbers of another row: E4 is =C3*D3, its own row would be =C4*D4'])
    expect(formulaSlipLines(fileOf(rows))[1]).toContain('E4:E7')
  })

  it.each([
    ['the last item is left out', table(RIGHT, total('=SUM(E2:E5)')), 'E7 | E7 =SUM(E2:E5) leaves out E6 (132)'],
    ['the first item is left out', table(RIGHT, total('=SUM(E3:E6)')), 'E7 | E7 =SUM(E3:E6) leaves out E2 (0)'],
    ['one item is left out of a written-out sum', table(RIGHT, total('=E2+E3+E4+E5')), 'E7 | E7 =E2+E3+E4+E5 leaves out E6 (132)'],
    ['the total adds the total', table(RIGHT, total('=SUM(E2:E6)'), total('=SUM(E2:E7)')), 'E8 | E8 =SUM(E2:E7) counts some cells twice: E7 in it is their sum already'],
    [
      'one formula in the middle points elsewhere',
      table([...RIGHT.slice(0, 2), '=C4*D3', ...RIGHT.slice(3)], total('=SUM(E2:E6)')),
      'E4 | E4 =C4*D3 takes other cells than the formulas above and below it (E3 =C3*D3)'
    ]
  ])('%s', (_what, rows, told) => {
    expect(slips(rows)).toEqual([told])
  })

  it('a cell that shows an error is told, but not once more by the tool that wrote the file', () => {
    const rows = table(RIGHT, total('=E1*2'))
    expect(slips(rows).join()).toContain('E7 =E1*2 shows #VALUE!')
    expect(formulaSlipLines(fileOf(rows))).toEqual([])
  })
})

describe('tables that are right', () => {
  it.each<[string, Cells[]]>([
    ['amounts of their own row', [table(RIGHT, total('=SUM(E2:E6)'))]],
    ['a budget typed below the total', [table(RIGHT, total('=SUM(E2:E6)'), ['\u9884\u7b97', null, null, null, 1000], ['\u7ed3\u4f59', null, null, null, '=E8-E7'])]],
    ['a total that says what it leaves out', [table(RIGHT, total('=SUM(E3:E6)', '\u5408\u8ba1\uff08\u4e0d\u542b\u6905\u5b50\uff09'))]],
    ['a price nobody knows yet', [table(['\u5f85\u5b9a', ...RIGHT.slice(1)], total('=SUM(E3:E6)'))]],
    ['two parts with a sum each, and one over both', [table(RIGHT, total('=SUM(E2:E4)', '\u7532'), total('=SUM(E5:E6)', '\u4e59'), total('=E7+E8'))]],
    [
      'quantities from parameters, each in its own way',
      [[
        ['\u7269\u54c1', '\u6570\u91cf', null, '\u4eba\u6570', 60],
        ['\u6905\u5b50', '=E1+E3', null, '\u7ec4\u6570', 6],
        ['\u767d\u677f', '=E2', null, '\u5907\u7528', 4],
        ['\u7b14\u8bb0\u672c', '=E1', null, null, null],
        ['\u7b14', '=E1', null, null, null],
        ['\u6c34', '=ROUNDUP(E1*1.1,0)', null, null, null]
      ]]
    ],
    ['a running balance', [[['\u6536', '\u652f', '\u4f59'], [5, 1, 4], [3, 1, '=C2+A3-B3'], [2, 1, '=C3+A4-B4'], [2, 1, '=C4+A5-B5']]]],
    ['last month times this rate', [[['\u6708', '\u91d1\u989d', '\u589e\u957f'], ['1', 100, 1], ['2', '=B2*C3', 1.1], ['3', '=B3*C4', 1.2]]]]
  ])('%s', (_what, sheets) => {
    expect(slips(...sheets)).toEqual([])
  })
})
