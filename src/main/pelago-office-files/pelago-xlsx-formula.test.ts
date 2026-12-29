import { describe, expect, it } from 'vitest'
import { buildXlsxFromSheets } from './pelago-xlsx-writer'

const DATA = [
  ['shop', 'sales', 'code', 'ok'],
  ['North', 10, '5', true],
  ['South', 20.25, 'x', false],
  ['north', 0.1, '', null],
  ['No*th', 0.2, '1\u6708', true]
]

/** The value of one formula in F1, next to DATA in A1:D5. */
function value(formula: string): string | undefined {
  const rows = DATA.map((row, index) => [...row, null, index === 0 ? formula : null])
  return buildXlsxFromSheets([{ name: 'Data', header: false, rows }]).formulas[0]?.value
}

function refusal(formula: string): string {
  try {
    value(formula)
  } catch (error) {
    return error instanceof Error ? error.message : ''
  }
  throw new Error(`${formula} was not refused`)
}

describe('formulas', () => {
  it.each([
    ['=1+2*3', '7'],
    ['=-2^2', '4'],
    ['=2^3^2', '64'],
    ['=10%*50', '5'],
    ['=(1+2)*3', '9'],
    ['=0.1+0.2=0.3', 'TRUE'],
    ['=1-0.9-0.1', '0'],
    ['="a"&B2&TRUE', 'a10TRUE'],
    ['="A"="a"', 'TRUE'],
    ['=A2<>"South"', 'TRUE'],
    ['=E9', '0'],
    ['=E9=""', 'TRUE'],
    ['="5"+1', '6'],
    ['=A2+1', '#VALUE!'],
    ['=1/0', '#DIV/0!'],
    ['=SUM(B2:B5)', '30.55'],
    ['=sum($B$2:B3, 5, "2")', '37.25'],
    ['=SUM(B:B)', '30.55'],
    ["=SUM(Data!B2,'data'!B3)", '30.25'],
    ['=SUM(C2:C5)', '0'],
    ['=AVERAGE(B2:B3)', '15.125'],
    ['=AVERAGE(A2:A3)', '#DIV/0!'],
    ['=COUNT(A1:D5)', '4'],
    ['=COUNTA(A2:D5)', '14'],
    ['=MIN(B2:B5)&"/"&MAX(B2:B5)', '0.1/20.25'],
    ['=ROUND(1.005,2)', '1.01'],
    ['=ROUND(-2.5,0)', '-3'],
    ['=ROUND(1234,-2)', '1200'],
    ['=ABS(-3)', '3'],
    ['=IF(B2>5,"big","small")', 'big'],
    ['=IF(B2>50,1)', 'FALSE'],
    ['=IF(TRUE,1,1/0)', '1'],
    ['=IFERROR(1/0,"-")', '-'],
    ['=AND(D2,B2=10)', 'TRUE'],
    ['=AND(D2:D5)', 'FALSE'],
    ['=OR(FALSE,NOT(D2))', 'FALSE'],
    ['=SUMIF(A2:A5,"north",B2:B5)', '10.1'],
    ['=SUMIF(A2:A5,"n*",B2)', '10.3'],
    ['=SUMIF(A2:A5,"no~*th",B2:B5)', '0.2'],
    ['=SUMIF(B2:B5,">=10")', '30.25'],
    ['=SUMIF(B:B,"<"&1)', '0.3'],
    ['=COUNTIF(A2:A5,"<>North")', '2'],
    ['=COUNTIF(C2:C5,5)', '1'],
    ['=COUNTIF(C2:C5,"1\u6708")', undefined],
    ['=COUNTIF(C3:C5,"1\u6708")', '1'],
    ['=COUNTIF(D2:D5,TRUE)', '2'],
    ['=SUMIFS(B2:B5,A2:A5,"n?rth",B2:B5,">1")', '10'],
    ['=SUMIFS(B2:B5,A2:A4,"x")', '#VALUE!'],
    ['=COUNTIFS(A2:A5,"N*",D2:D5,TRUE)', '2'],
    ['=COUNTIF(A:A,"")', undefined],
    ['=A2<"Z"', undefined]
  ])('%s gives %s', (formula, expected) => {
    expect(value(formula)).toBe(expected)
  })

  it.each([
    ['=HYPERLINK("https://example.com","x")', /HYPERLINK is not available.*plain text or Markdown/],
    ['=WEBSERVICE("https://example.com")', /WEBSERVICE is not available/],
    ['=INDIRECT("A1")', /INDIRECT is not available/],
    ['=_xlfn.WEBSERVICE("x")', /not available/],
    ["=cmd|'/c calc'!A0", /cannot be used here|was refused/],
    ['=[1]Sheet1!A1', /"\[" cannot be used here/],
    ["='C:\\x\\[a.xlsx]S'!A1", /other files cannot be read/],
    ['=Other!A1', /no sheet "Other"/],
    ['=A1:A3*2', /range A1:A3 is used where one value is needed/],
    ['=B2:B5', /range B2:B5/],
    ['=SUM(A1:A2', /closing bracket of SUM is missing/],
    ['=SUM(A1;A2)', /";" cannot be used/],
    ['=ROUND(1)', /wrong number of arguments/],
    ['=SUMIFS(B1:B2,A1:A2)', /wrong number/],
    ['=COUNTIF("x","x")', /argument 1 of COUNTIF must be a range/],
    ['=total', /not a cell/],
    ['="open', /not closed/],
    ['=1 2', /not expected/],
    ['=1+', /not complete/],
    ['=ZZZ1', /outside an Excel sheet/],
    ['=A0', /outside an Excel sheet/],
    ['=ABS', /not a cell/]
  ])('refuses %s', (formula, reason) => {
    expect(refusal(formula)).toMatch(reason)
    expect(refusal(formula)).toContain('sheet "Data" cell F1')
  })

  it('refuses a formula without end', () => {
    expect(refusal(`=${'('.repeat(100)}1${')'.repeat(100)}`)).toMatch(/nested too deeply/)
    expect(refusal(`=${'1+'.repeat(5000)}1`)).toMatch(/longer than/)
  })

  it('refuses a formula that adds up itself', () => {
    expect(refusal('=SUM(F1:F5)')).toMatch(/refers to itself/)
    expect(() => buildXlsxFromSheets([{ name: 'S', rows: [['=B1', '=A1']] }])).toThrow(
      /refers to itself/
    )
  })

  it('follows long chains and other sheets', () => {
    const rows: unknown[][] = [[1]]
    for (let row = 2; row <= 3000; row += 1) {
      rows.push([`=A${row - 1}+1`])
    }
    const { formulas } = buildXlsxFromSheets([
      { name: 'My sheet', rows: [['x'], ["='N 1'!A3000"]] },
      { name: 'N 1', rows, header: false }
    ])
    expect(formulas.at(-1)?.value).toBe('3000')
    expect(formulas[0]?.value).toBe('3000')
    expect(formulas[0]?.formula).toBe("='N 1'!A3000")
    const upwards = buildXlsxFromSheets([
      {
        name: 'S',
        rows: [...rows.slice(1).map((_, row) => [`=A${row + 2}+1`]), [1]],
        header: false
      }
    ])
    expect(upwards.formulas[0]?.value).toBe('3000')
  })

  it('stays fast on a large table with many conditions', () => {
    const rows = Array.from({ length: 5000 }, (_, index) => [
      `k${index % 50}`,
      1,
      `=SUMIF(A:A,A${index + 1},B:B)`
    ])
    const started = Date.now()
    const { formulas } = buildXlsxFromSheets([{ name: 'S', rows, header: false }])
    expect(formulas[0]?.value).toBe('100')
    expect(formulas.at(-1)?.value).toBeUndefined()
    expect(Date.now() - started).toBeLessThan(20_000)
  })

  it('points out numbers that were sent as text', () => {
    const { textNumbers, formulas } = buildXlsxFromSheets([
      {
        name: 'S',
        rows: [
          ['shop', 'sales'],
          ['a', '10'],
          ['b', '20'],
          ['all', '=SUM(B2:B3)']
        ]
      }
    ])
    expect(formulas[0]?.value).toBe('0')
    expect(textNumbers).toEqual([{ sheet: 'S', cell: 'B3' }])
  })
})
