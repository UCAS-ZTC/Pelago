// Coverage for expanded Excel formula functions: normal cases, boundaries, error propagation, and Excel quirks.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { execDirectReadFile } from '../pelago-direct/pelago-direct-read-doc'
import { executeDirectSandboxedTool } from '../pelago-direct/pelago-direct-tool-runner'
import { readOfficeParts } from './office-test-package'
import { buildXlsxFromSheets } from './pelago-xlsx-writer'

const tempDirs: string[] = []
function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-xlsx-ext-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

// Reference fixture on sheet "Ref":
// Row 1: header
// Rows 2-7: lookup keys, numbers, text, booleans, dates, ascending/descending tables, holidays
// Rows 9-11: horizontal table for HLOOKUP
const REF_ROWS: unknown[][] = [
  ['Key', 'Num', 'Num2', 'Text', 'Bool', 'Date', 'TierKey', 'TierVal', 'DescKey', 'Holiday'],
  ['Alpha', 10, 2, '  hello   world  ', true, '2026-01-15', 0, 'D', 100, '2026-01-01'],
  ['Beta', 20, 3, 'AbC-123', false, '2026-01-31', 50, 'C', 80, '2026-01-05'],
  ['Gamma', 30, 4, '', true, '2026-02-28', 80, 'B', 50, '2026-01-06'],
  ['Delta', 20, 5, 'foo*bar', null, '2024-02-29', 90, 'A', 10, null],
  ['alpha', 40, 1, 'text', false, '2026-03-01', null, null, null, null],
  [null, '5', 0, null, null, null, null, null, null, null],
  [],
  ['HKey', 'Q1', 'Q2', 'Q3', 'Q4', 0, 50, 100],
  ['Sales', 100, 200, 300, 400, 'Low', 'Mid', 'High'],
  ['Cost', 60, 110, 150, 210, 1, 2, 3]
]

function evalOne(formula: string): { value: string | undefined; xmlFormula: string; wbXml: string; sheetXml: string } {
  const built = buildXlsxFromSheets([
    {
      name: 'Ref',
      rows: REF_ROWS,
      number_formats: [
        { column: 'F', format: 'yyyy-mm-dd' },
        { column: 'J', format: 'yyyy-mm-dd' }
      ]
    },
    { name: 'Calc', header: false, rows: [[formula]] }
  ])
  const part = readOfficeParts(built.bytes)
  return {
    value: built.formulas[0]?.value,
    xmlFormula: built.formulas[0]?.formula ?? '',
    wbXml: part('xl/workbook.xml'),
    sheetXml: part('xl/worksheets/sheet2.xml')
  }
}

describe('math, rounding, operators, and floating-point precision', () => {
  it.each([
    // ROUNDUP & float precision
    ['=ROUNDUP(10*1.3,0)', '13'],
    ['=ROUNDUP(7*1.3,0)', '10'],
    ['=ROUNDUP(1.1*10,0)', '11'],
    ['=ROUNDUP(1.1*100,0)', '110'],
    ['=ROUNDUP(700*1.1,0)', '770'],
    ['=ROUNDUP(0.1+0.2,1)', '0.3'],
    ['=ROUNDUP(-3.1,0)', '-4'],
    ['=ROUNDUP(-3.14159,1)', '-3.2'],
    ['=ROUNDUP(31415.926,-2)', '31500'],
    ['=ROUNDUP(0,2)', '0'],
    ['=ROUNDUP(Ref!A7,0)', '0'],
    ['=ROUNDUP("bad",0)', '#VALUE!'],
    ['=ROUNDUP(1/0,0)', '#DIV/0!'],
    // ROUNDDOWN
    ['=ROUNDDOWN(3.9,0)', '3'],
    ['=ROUNDDOWN(-3.9,0)', '-3'],
    ['=ROUNDDOWN(-3.19,1)', '-3.1'],
    ['=ROUNDDOWN(1.15*100,0)', '115'],
    ['=ROUNDDOWN(31415.926,-2)', '31400'],
    ['=ROUNDDOWN(0,0)', '0'],
    ['=ROUNDDOWN("x",0)', '#VALUE!'],
    // INT & TRUNC
    ['=INT(8.9)', '8'],
    ['=INT(-8.9)', '-9'],
    ['=INT(-3)', '-3'],
    ['=INT(29.9*100)', '2990'],
    ['=INT(Ref!A7)', '0'],
    ['=TRUNC(8.9)', '8'],
    ['=TRUNC(-8.9)', '-8'],
    ['=TRUNC(-3.19,1)', '-3.1'],
    ['=TRUNC(1234,-2)', '1200'],
    ['=TRUNC("x")', '#VALUE!'],
    // MOD (Excel sign matches divisor)
    ['=MOD(3,2)', '1'],
    ['=MOD(-3,2)', '1'],
    ['=MOD(3,-2)', '-1'],
    ['=MOD(-3,-2)', '-1'],
    ['=MOD(-4,2)', '0'],
    ['=MOD(0.3,0.1)', '0'],
    ['=MOD(6.2,0.2)', '0'],
    ['=MOD(0,5)', '0'],
    ['=MOD(5,0)', '#DIV/0!'],
    // CEILING & FLOOR classic sign rules
    ['=CEILING(2.5,1)', '3'],
    ['=CEILING(-2.5,2)', '-2'],
    ['=CEILING(-2.5,-2)', '-4'],
    ['=CEILING(2.5,-2)', '#NUM!'],
    ['=CEILING(5,0)', '0'],
    ['=CEILING(0.3,0.1)', '0.3'],
    ['=FLOOR(2.5,1)', '2'],
    ['=FLOOR(-2.5,-2)', '-2'],
    ['=FLOOR(-2.5,2)', '#NUM!'],
    ['=FLOOR(2.5,-2)', '#NUM!'],
    ['=FLOOR(5,0)', '#DIV/0!'],
    ['=FLOOR(0,0)', '#DIV/0!'],
    ['=FLOOR(0.3,0.1)', '0.3'],
    // CEILING.MATH & FLOOR.MATH (plain and _xlfn. input)
    ['=CEILING.MATH(24.3)', '25'],
    ['=CEILING.MATH(-5.5,2,0)', '-4'],
    ['=CEILING.MATH(-5.5,2,1)', '-6'],
    ['=_xlfn.CEILING.MATH(-5.5,-2,1)', '-6'],
    ['=CEILING.MATH(5,0)', '0'],
    ['=FLOOR.MATH(24.3)', '24'],
    ['=FLOOR.MATH(-5.5,2,0)', '-6'],
    ['=FLOOR.MATH(-5.5,2,1)', '-4'],
    ['=_xlfn.FLOOR.MATH(-5.5,-2,1)', '-4'],
    ['=FLOOR.MATH(5,0)', '0'],
    // POWER, SQRT, PRODUCT, PI, SIGN, EXP, LN, LOG, LOG10, ^, %
    ['=POWER(2,10)', '1024'],
    ['=POWER(-2,3)', '-8'],
    ['=POWER(-2,0.5)', '#NUM!'],
    ['=POWER(0,0)', '#NUM!'],
    ['=POWER(0,-1)', '#DIV/0!'],
    ['=-2^2', '4'],
    ['=2^3^2', '64'],
    ['=2^-2', '0.25'],
    ['=100*25%', '25'],
    ['=50%%', '0.005'],
    ['=SQRT(9)', '3'],
    ['=SQRT(0)', '0'],
    ['=SQRT(-4)', '#NUM!'],
    ['=PRODUCT(Ref!B2:B4)', '6000'],
    ['=PRODUCT(Ref!A2:A4)', '0'],
    ['=PRODUCT(Ref!C2:C7)', '0'],
    ['=ROUND(PI(),6)', '3.141593'],
    ['=SIGN(42)', '1'],
    ['=SIGN(0)', '0'],
    ['=SIGN(-0.5)', '-1'],
    ['=ROUND(EXP(1),6)', '2.718282'],
    ['=EXP(0)', '1'],
    ['=LN(EXP(2))', '2'],
    ['=LN(0)', '#NUM!'],
    ['=LN(-1)', '#NUM!'],
    ['=LOG(100)', '2'],
    ['=LOG(8,2)', '3'],
    ['=LOG(8,1)', '#DIV/0!'],
    ['=LOG(-1,10)', '#NUM!'],
    ['=LOG10(1000)', '3'],
    ['=LOG10(0)', '#NUM!']
  ])('%s => %s', (formula, expected) => {
    expect(evalOne(formula).value).toBe(expected)
  })

  it('writes _xlfn. prefix for CEILING.MATH and FLOOR.MATH whether caller passes prefix or not', () => {
    expect(evalOne('=CEILING.MATH(2.3,1)').xmlFormula).toBe('=_xlfn.CEILING.MATH(2.3,1)')
    expect(evalOne('=_xlfn.CEILING.MATH(2.3,1)').xmlFormula).toBe('=_xlfn.CEILING.MATH(2.3,1)')
    expect(evalOne('=FLOOR.MATH(-2.3,1,1)').xmlFormula).toBe('=_xlfn.FLOOR.MATH(-2.3,1,1)')
    expect(evalOne('=_xlfn.FLOOR.MATH(-2.3,1,1)').xmlFormula).toBe('=_xlfn.FLOOR.MATH(-2.3,1,1)')
  })
})

describe('statistics, conditional aggregates, logical, and info functions', () => {
  it.each([
    // MEDIAN, LARGE, SMALL, RANK, RANK.EQ
    ['=MEDIAN(Ref!B2:B6)', '20'],
    ['=MEDIAN(Ref!B2:B5)', '20'],
    ['=MEDIAN(1,2,3,4)', '2.5'],
    ['=MEDIAN(Ref!A2:A4)', '#NUM!'],
    ['=LARGE(Ref!B2:B6,2)', '30'],
    ['=LARGE(Ref!B2:B6,0)', '#NUM!'],
    ['=LARGE(Ref!B2:B6,9)', '#NUM!'],
    ['=LARGE(Ref!B2:B6,2.5)', undefined],
    ['=SMALL(Ref!B2:B6,2)', '20'],
    ['=SMALL(Ref!B2:B6,0)', '#NUM!'],
    ['=RANK(20,Ref!B2:B6)', '3'],
    ['=RANK(10,Ref!B2:B6)', '5'],
    ['=RANK(20,Ref!B2:B6,1)', '2'],
    ['=RANK.EQ(20,Ref!B2:B6,0)', '3'],
    ['=RANK(99,Ref!B2:B6)', '#N/A'],
    // SUMPRODUCT
    ['=SUMPRODUCT(Ref!B2:B6,Ref!C2:C6)', '340'],
    ['=SUMPRODUCT(Ref!B2:B7,Ref!C2:C7)', '340'],
    ['=SUMPRODUCT((Ref!A2:A6="Alpha")*Ref!B2:B6)', '50'],
    ['=SUMPRODUCT(--(Ref!B2:B6>=20),Ref!C2:C6)', '13'],
    ['=SUMPRODUCT(Ref!B2:B5,Ref!C2:C6)', '#VALUE!'],
    // AVERAGEIF, AVERAGEIFS, MAXIFS, MINIFS, COUNTBLANK
    ['=AVERAGEIF(Ref!A2:A6,"alpha",Ref!B2:B6)', '25'],
    ['=AVERAGEIF(Ref!A2:A6,"zzz",Ref!B2:B6)', '#DIV/0!'],
    ['=AVERAGEIFS(Ref!B2:B6,Ref!A2:A6,"alpha",Ref!C2:C6,">=1")', '25'],
    ['=AVERAGEIFS(Ref!B2:B6,Ref!A2:A4,"alpha")', '#VALUE!'],
    ['=MAXIFS(Ref!B2:B6,Ref!A2:A6,"alpha")', '40'],
    ['=MAXIFS(Ref!B2:B6,Ref!A2:A6,"zzz")', '0'],
    ['=MINIFS(Ref!B2:B6,Ref!A2:A6,"alpha")', '10'],
    ['=MINIFS(Ref!B2:B6,Ref!A2:A6,"zzz")', '0'],
    ['=COUNTBLANK(Ref!D2:D7)', '2'],
    ['=COUNTBLANK(Ref!B2:B6)', '0'],
    // STDEV / VAR family
    ['=ROUND(STDEV(Ref!B2:B6),6)', '11.401754'],
    ['=ROUND(STDEV.S(Ref!B2:B6),6)', '11.401754'],
    ['=ROUND(STDEV.P(Ref!B2:B6),6)', '10.198039'],
    ['=STDEV.S(Ref!B2:B2)', '#DIV/0!'],
    ['=STDEV.P(Ref!B2:B2)', '0'],
    ['=VAR(Ref!B2:B6)', '130'],
    ['=VAR.S(Ref!B2:B6)', '130'],
    ['=VAR.P(Ref!B2:B6)', '104'],
    ['=VAR.S(Ref!B2:B2)', '#DIV/0!'],
    // IFS, SWITCH, XOR, IS*, IFNA, NA
    ['=IFS(1>2,"a",2>1,"b",TRUE,1/0)', 'b'],
    ['=IFS(FALSE,"a",FALSE,"b")', '#N/A'],
    ['=IFS("bad","a")', '#VALUE!'],
    ['=SWITCH("beta","Alpha",1,"BETA",2,99)', '2'],
    ['=SWITCH("z","a",1,"b",2,"other")', 'other'],
    ['=SWITCH("z","a",1,"b",2)', '#N/A'],
    ['=XOR(TRUE,FALSE,FALSE)', 'TRUE'],
    ['=XOR(TRUE,TRUE,FALSE)', 'FALSE'],
    ['=XOR(Ref!E2:E6)', 'FALSE'],
    ['=XOR(Ref!A2:A4)', '#VALUE!'],
    ['=ISBLANK(Ref!A7)', 'TRUE'],
    ['=ISBLANK("")', 'FALSE'],
    ['=ISBLANK(LEFT("x",0))', 'FALSE'],
    ['=ISNUMBER(Ref!B2)', 'TRUE'],
    ['=ISNUMBER(Ref!B7)', 'FALSE'],
    ['=ISTEXT(Ref!A2)', 'TRUE'],
    ['=ISTEXT(Ref!A7)', 'FALSE'],
    ['=ISERROR(1/0)', 'TRUE'],
    ['=ISERROR(NA())', 'TRUE'],
    ['=ISERROR(42)', 'FALSE'],
    ['=ISNA(NA())', 'TRUE'],
    ['=ISNA(1/0)', 'FALSE'],
    ['=IFNA(NA(),"fallback")', 'fallback'],
    ['=IFNA(1/0,"fallback")', '#DIV/0!'],
    ['=IFNA(42,"fallback")', '42'],
    ['=NA()', '#N/A']
  ])('%s => %s', (formula, expected) => {
    expect(evalOne(formula).value).toBe(expected)
  })

  it('distinguishes truly blank cells from empty-string formulas in ISBLANK and COUNTBLANK', () => {
    const built = buildXlsxFromSheets([
      {
        name: 'BlankCheck',
        header: false,
        rows: [
          [null, '=LEFT("x",0)', ' ', '=ISBLANK(A1)', '=ISBLANK(B1)', '=COUNTBLANK(A1:C1)']
        ]
      }
    ])
    const byCell = new Map(built.formulas.map((f) => [f.cell, f.value]))
    expect(byCell.get('D1')).toBe('TRUE')
    expect(byCell.get('E1')).toBe('FALSE')
    expect(byCell.get('F1')).toBe('2')
  })
})

describe('lookup, reference, text, date, and Excel-deferred volatile functions', () => {
  it.each([
    // VLOOKUP, HLOOKUP, XLOOKUP, INDEX, MATCH, CHOOSE, ROW/COLUMN/ROWS/COLUMNS
    ['=VLOOKUP("beta",Ref!A2:C6,3,FALSE)', '3'],
    ['=VLOOKUP("fo*~*ba?",Ref!D2:D6,1,FALSE)', 'foo*bar'],
    ['=VLOOKUP(85,Ref!G2:H5,2,TRUE)', 'B'],
    ['=VLOOKUP(80,Ref!G2:H5,2,TRUE)', 'B'],
    ['=VLOOKUP(-1,Ref!G2:H5,2,TRUE)', '#N/A'],
    ['=VLOOKUP("Beta",Ref!A2:C6,5,FALSE)', '#REF!'],
    ['=VLOOKUP("Beta",Ref!A2:C6,0,FALSE)', '#VALUE!'],
    ['=VLOOKUP("Nope",Ref!A2:C6,2,FALSE)', '#N/A'],
    ['=HLOOKUP("q3",Ref!B9:E11,2,FALSE)', '300'],
    ['=HLOOKUP(75,Ref!F9:H11,2,TRUE)', 'Mid'],
    ['=HLOOKUP(-5,Ref!F9:H11,2,TRUE)', '#N/A'],
    ['=XLOOKUP("alpha",Ref!A2:A6,Ref!B2:B6)', '10'],
    ['=XLOOKUP("alpha",Ref!A2:A6,Ref!B2:B6,"none",0,-1)', '40'],
    ['=XLOOKUP("zzz",Ref!A2:A6,Ref!B2:B6)', '#N/A'],
    ['=XLOOKUP("zzz",Ref!A2:A6,Ref!B2:B6,"missing")', 'missing'],
    ['=XLOOKUP(85,Ref!G2:G5,Ref!H2:H5,,-1)', 'B'],
    ['=XLOOKUP(75,Ref!G2:G5,Ref!H2:H5,"none",1)', 'B'],
    ['=XLOOKUP("g*a",Ref!A2:A6,Ref!B2:B6,"none",2)', '30'],
    ['=XLOOKUP("x",Ref!A2:B6,Ref!C2:C6)', '#VALUE!'],
    ['=INDEX(Ref!A2:C6,3,2)', '30'],
    ['=INDEX(Ref!B9:E9,3)', 'Q3'],
    ['=INDEX(Ref!B2:B6,4)', '20'],
    ['=INDEX(Ref!A2:C6,9,1)', '#REF!'],
    ['=SUM(INDEX(Ref!B2:C6,0,1))', '120'],
    ['=MATCH("gamma",Ref!A2:A6,0)', '3'],
    ['=MATCH(85,Ref!G2:G5,1)', '3'],
    ['=MATCH(60,Ref!I2:I5,-1)', '2'],
    ['=MATCH("zzz",Ref!A2:A6,0)', '#N/A'],
    ['=CHOOSE(2,"one","two",1/0)', 'two'],
    ['=CHOOSE(5,"a","b")', '#VALUE!'],
    ['=ROW()', '1'],
    ['=ROW(Ref!B5)', '5'],
    ['=COLUMN()', '1'],
    ['=COLUMN(Ref!D2)', '4'],
    ['=ROWS(Ref!A2:C6)', '5'],
    ['=ROWS(1:5)', '5'],
    ['=COLUMNS(Ref!A2:E6)', '5'],
    // Text
    ['=CONCAT(Ref!A2:A4)', 'AlphaBetaGamma'],
    ['=CONCATENATE("A",12,TRUE)', 'A12TRUE'],
    ['=TEXTJOIN(",",TRUE,Ref!D2:D5)', '  hello   world  ,AbC-123,foo*bar'],
    ['=TEXTJOIN("|",FALSE,Ref!D2:D5)', '  hello   world  |AbC-123||foo*bar'],
    ['=LEFT("Hello",2)', 'He'],
    ['=LEFT("Hello")', 'H'],
    ['=LEFT("Hello",-1)', '#VALUE!'],
    ['=RIGHT("Hello",2)', 'lo'],
    ['=RIGHT("Hello",0)', ''],
    ['=MID("ABCDEF",2,3)', 'BCD'],
    ['=MID("ABC",0,2)', '#VALUE!'],
    ['=LEN("春节备货7天")', '6'],
    ['=LEN(Ref!A7)', '0'],
    ['=TRIM(Ref!D2)', 'hello world'],
    ['=UPPER("Abc123")', 'ABC123'],
    ['=LOWER("AbC123")', 'abc123'],
    ['=SUBSTITUTE("a-b-a","a","X")', 'X-b-X'],
    ['=SUBSTITUTE("a-b-a","a","X",2)', 'a-b-X'],
    ['=SUBSTITUTE("AaA","a","X")', 'AXA'],
    ['=SUBSTITUTE("abc","a","X",0)', '#VALUE!'],
    ['=FIND("C","AbC-123")', '3'],
    ['=FIND("c","AbC-123")', '#VALUE!'],
    ['=FIND("a","banana",3)', '4'],
    ['=SEARCH("abc","xxAbCyy")', '3'],
    ['=SEARCH("a?c*3","xxAbC-123")', '3'],
    ['=SEARCH("~*","foo*bar")', '4'],
    ['=SEARCH("zzz","abc")', '#VALUE!'],
    ['=VALUE("123.45")', '123.45'],
    ['=VALUE("1,234.5")', '1234.5'],
    ['=VALUE("25%")', '0.25'],
    ['=VALUE(Ref!A7)', '0'],
    ['=VALUE(TRUE)', '#VALUE!'],
    ['=VALUE("abc")', '#VALUE!'],
    // Dates
    ['=DATE(2026,1,15)', '46037'],
    ['=DATE(2026,13,1)', '46388'],
    ['=DATE(2024,3,0)', '45351'],
    ['=DATE(26,1,1)', '9498'],
    ['=DATE(-1,1,1)', '#NUM!'],
    ['=YEAR(Ref!F2)', '2026'],
    ['=MONTH(Ref!F2)', '1'],
    ['=DAY(Ref!F2)', '15'],
    ['=YEAR(-1)', '#NUM!'],
    ['=WEEKNUM(DATE(2026,1,4),1)', '2'],
    ['=WEEKNUM(DATE(2026,1,4),2)', '1'],
    ['=WEEKNUM(DATE(2026,1,5),11)', '2'],
    ['=WEEKNUM(DATE(2026,1,6),12)', '2'],
    ['=WEEKNUM(DATE(2026,12,31),21)', '53'],
    ['=WEEKNUM(DATE(2027,1,1),21)', '53'],
    ['=WEEKNUM(DATE(2026,1,1),99)', '#NUM!'],
    ['=EOMONTH(DATE(2024,1,31),1)', '45351'],
    ['=EOMONTH(DATE(2025,1,31),1)', '45716'],
    ['=EOMONTH(DATE(2026,3,15),-1)', '46081'],
    ['=EDATE(DATE(2026,1,31),1)', '46081'],
    ['=EDATE(DATE(2024,1,31),1)', '45351'],
    ['=DATEDIF(DATE(2020,2,29),DATE(2024,2,28),"Y")', '3'],
    ['=DATEDIF(DATE(2024,2,29),DATE(2025,3,1),"Y")', '1'],
    ['=DATEDIF(DATE(2024,1,31),DATE(2024,2,29),"M")', '0'],
    ['=DATEDIF(DATE(2023,1,31),DATE(2023,2,28),"M")', '0'],
    ['=DATEDIF(DATE(2023,1,31),DATE(2023,3,1),"M")', '1'],
    ['=DATEDIF(DATE(2024,1,31),DATE(2024,3,31),"M")', '2'],
    ['=DATEDIF(DATE(2026,1,1),DATE(2026,1,31),"D")', '30'],
    ['=DATEDIF(DATE(2024,1,31),DATE(2026,3,15),"YM")', '1'],
    ['=DATEDIF(DATE(2025,12,15),DATE(2026,1,10),"YD")', '26'],
    ['=DATEDIF(DATE(2026,1,10),DATE(2026,3,5),"MD")', '23'],
    ['=DATEDIF(DATE(2023,1,31),DATE(2023,3,1),"MD")', undefined],
    ['=DATEDIF(DATE(2026,3,1),DATE(2026,1,1),"D")', '#NUM!'],
    ['=DAYS(DATE(2026,3,1),DATE(2026,1,1))', '59'],
    ['=DAYS(DATE(2026,1,1),DATE(2026,3,1))', '-59'],
    ['=NETWORKDAYS(DATE(2026,1,2),DATE(2026,1,6))', '3'],
    ['=NETWORKDAYS(DATE(2026,1,3),DATE(2026,1,4))', '0'],
    ['=NETWORKDAYS(DATE(2026,1,2),DATE(2026,1,6),DATE(2026,1,3))', '3'],
    ['=NETWORKDAYS(DATE(2026,1,1),DATE(2026,1,9),Ref!J2:J4)', '4'],
    ['=NETWORKDAYS(DATE(2026,1,6),DATE(2026,1,2))', '-3'],
    ['=WORKDAY(DATE(2026,1,2),3)', '46029'],
    ['=WORKDAY(DATE(2026,1,3),1)', '46027'],
    ['=WORKDAY(DATE(2026,1,2),3,Ref!J2:J4)', '46031'],
    ['=WORKDAY(DATE(2026,1,7),-3)', '46024'],
    ['=WORKDAY(DATE(2026,1,3),0)', '46025']
  ])('%s => %s', (formula, expected) => {
    expect(evalOne(formula).value).toBe(expected)
  })

  it.each(['=RAND()', '=TODAY()', '=NOW()'])('leaves volatile %s to Excel with fullCalcOnLoad', (formula) => {
    const res = evalOne(formula)
    expect(res.value).toBeUndefined()
    expect(res.wbXml).toContain('fullCalcOnLoad="1"')
    expect(res.sheetXml).not.toContain('<v>')
  })

  it('handles the real Spring Festival stocking sheet (=ROUNDUP(B3*1.3,0)) end-to-end on write and read', async () => {
    const dir = makeDir()
    const ctx = { launchDirectory: dir, sessionId: 'cny-stock-1' }
    const created = await executeDirectSandboxedTool(
      'create_spreadsheet',
      {
        path: 'cny-stock.xlsx',
        sheets: [
          {
            name: '春节备货',
            title: '春节七天备货表（平时周末量加三成）',
            rows: [
              ['品项', '平时周末销量', '春节单日备货', '七天总备货'],
              ['招牌奶茶', 120, '=ROUNDUP(B3*1.3,0)', '=C3*7'],
              ['鲜果茶', 75, '=ROUNDUP(B4*1.3,0)', '=C4*7'],
              ['手工芋圆', 43, '=ROUNDUP(B5*1.3,0)', '=C5*7'],
              ['合计', '=SUM(B3:B5)', '=SUM(C3:C5)', '=SUM(D3:D5)']
            ],
            total_rows: 1
          }
        ]
      },
      ctx
    )
    expect(created.isError).toBe(false)
    expect(created.text).toContain('C3 [招牌奶茶] = 156  (=ROUNDUP(B3*1.3,0))')
    expect(created.text).toContain('C4 [鲜果茶] = 98  (=ROUNDUP(B4*1.3,0))')
    expect(created.text).toContain('C5 [手工芋圆] = 56  (=ROUNDUP(B5*1.3,0))')
    expect(created.text).toContain('D6 [合计] = 2170  (=SUM(D3:D5))')

    const read = await execDirectReadFile({ path: 'cny-stock.xlsx' }, ctx)
    expect(read.isError).toBe(false)
    expect(read.text).toContain('156 (=ROUNDUP(B3*1.3,0))')
    expect(read.text).toContain('98 (=ROUNDUP(B4*1.3,0))')
    expect(read.text).toContain('2170 (=SUM(D3:D5))')
  })
})
