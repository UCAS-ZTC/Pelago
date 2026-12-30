// Coverage for pass-through Excel functions, _xlfn. prefixes, security refusals, fuzzy suggestions, tool copy, and ref checks.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { formatHelp } from '../../cli/discovery/help'
import { COMMAND_SPECS } from '../../cli/specs'
import { buildCompactIrTool } from '../pelago-direct/pelago-direct-compact-tool-catalog'
import { executeDirectSandboxedTool } from '../pelago-direct/pelago-direct-tool-runner'
import { extractXlsxGroundingSource } from '../pelago-grounding/pelago-ooxml-source-parser'
import { readOfficeParts } from './office-test-package'
import { PELAGO_DIRECT_OFFICE_TOOLS } from './pelago-office-tool-defs'
import { buildXlsxFromSheets } from './pelago-xlsx-writer'

const tempDirs: string[] = []
function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-xlsx-safe-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function refusal(formula: string): string {
  try {
    buildXlsxFromSheets([{ name: 'S', header: false, rows: [[1, 2, formula]] }])
  } catch (error) {
    return error instanceof Error ? error.message : ''
  }
  throw new Error(`${formula} was not refused`)
}

describe('known-safe pass-through Excel functions', () => {
  it.each([
    ['=PMT(0.05/12,12,-1000)', 'PMT(0.05/12,12,-1000)'],
    ['=FV(0.05,10,0,-1000)', 'FV(0.05,10,0,-1000)'],
    ['=NPV(0.1,A1:B1)', 'NPV(0.1,A1:B1)'],
    ['=IRR(A1:B1)', 'IRR(A1:B1)'],
    ['=SIN(PI()/2)', 'SIN(PI()/2)'],
    ['=COS(0)', 'COS(0)'],
    ['=SUM(FILTER(A1:B2,B1:B2>0))', 'SUM(_xlfn._xlws.FILTER(A1:B2,B1:B2>0))'],
    ['=ROWS(UNIQUE(A1:A2))', 'ROWS(_xlfn.UNIQUE(A1:A2))'],
    ['=COUNTA(UNIQUE(FILTER(A1:A2,B1:B2>0)))', 'COUNTA(_xlfn.UNIQUE(_xlfn._xlws.FILTER(A1:A2,B1:B2>0)))'],
    ['=ISOWEEKNUM(DATE(2026,1,1))', '_xlfn.ISOWEEKNUM(DATE(2026,1,1))'],
    ['=INDEX(SORT(A1:A2),1)', 'INDEX(_xlfn._xlws.SORT(A1:A2),1)']
  ])('writes %s as <%s> without cached <v> and sets fullCalcOnLoad', (formula, expectedXml) => {
    const built = buildXlsxFromSheets([
      {
        name: 'S',
        header: false,
        rows: [
          [-100, 50],
          [120, formula]
        ]
      }
    ])
    expect(built.formulas[0]?.value).toBeUndefined()
    expect(built.formulas[0]?.formula).toBe(`=${expectedXml}`)
    const part = readOfficeParts(built.bytes)
    expect(part('xl/workbook.xml')).toContain('fullCalcOnLoad="1"')
    const sheetXml = part('xl/worksheets/sheet1.xml')
    expect(sheetXml).toContain(`<f>${expectedXml.replaceAll('>', '&gt;')}</f></c>`)

    // Read-back keeps [uncalculated] for pass-through formulas and never fakes 0.
    const read = extractXlsxGroundingSource(built.bytes, 'pass.xlsx')
    expect(read.text).toContain(`[uncalculated] (=${expectedXml})`)
  })

  it('tells the caller which formulas will be calculated when Excel opens the file', async () => {
    const dir = makeDir()
    const out = await executeDirectSandboxedTool(
      'create_spreadsheet',
      {
        path: 'loan.xlsx',
        sheets: [
          {
            name: 'Loan',
            rows: [
              ['Item', 'Value'],
              ['Monthly', '=PMT(0.05/12,12,-1000)'],
              ['Date', '=TODAY()'],
              ['Double', '=ROUNDUP(10*1.3,0)']
            ]
          }
        ]
      },
      { launchDirectory: dir, sessionId: 'xlsx-pass-report' }
    )
    expect(out.isError).toBe(false)
    expect(out.text).toContain('B2 [Monthly] = calculated when Excel opens the file')
    expect(out.text).toContain('B4 [Double] = 13')
    expect(out.text).toContain('2 formulas will be calculated when Excel opens the file')
    expect(out.text).toContain('B2 (=PMT(0.05/12,12,-1000))')
    expect(out.text).toContain('B3 (=TODAY())')
  })
})

describe('security refusals and closest-name suggestions', () => {
  it.each([
    ['=WEBSERVICE("https://example.com")', /WEBSERVICE is not available.*outside this workbook/],
    ['=_xlfn.WEBSERVICE("https://example.com")', /not available.*outside this workbook/],
    ['=FILTERXML("<a/>","//a")', /FILTERXML is not available.*outside this workbook/],
    ['=ENCODEURL("a b")', /ENCODEURL is not available.*outside this workbook/],
    ['=HYPERLINK("https://example.com","click")', /HYPERLINK is not available.*plain text or Markdown/],
    ['=IMAGE("https://example.com/a.png")', /IMAGE is not available.*outside this workbook/],
    ['=RTD("prog","","topic")', /RTD is not available.*outside this workbook/],
    ['=CALL("kernel32","WinExec")', /CALL is not available.*external programs/],
    ['=REGISTER("user32","MessageBoxA")', /REGISTER is not available.*external programs/],
    ['=EXEC("cmd")', /EXEC is not available.*external programs/],
    ['=CUBEVALUE("conn","[M]")', /CUBEVALUE is not available.*data-cube/],
    ['=CUBEMEMBER("conn","[M]")', /CUBEMEMBER is not available.*data-cube/],
    ['=STOCKHISTORY("MSFT",DATE(2026,1,1))', /STOCKHISTORY is not available.*outside this workbook/],
    ['=INDIRECT("A1")', /INDIRECT is not available.*INDEX\/MATCH/],
    ['=OFFSET(A1,1,0)', /OFFSET is not available.*INDEX\/MATCH/],
    ['=INFO("directory")', /INFO is not available.*file paths or computer/],
    ['=CELL("filename",A1)', /CELL is not available.*file paths or computer/],
    ['=SUM(A1,WEBSERVICE("https://example.com"))', /WEBSERVICE is not available/],
    // Excel does not open a file with a plain LET, and shows only the first value of a spilling formula.
    ['=LET(x,A1*2,x)', /LET is not available.*newest Excel/],
    ['=SUM(MAP(A1:A2,B1:B2))', /MAP is not available.*newest Excel/],
    ['=UNIQUE(A1:A2)', /UNIQUE fills several cells, and only the first would show/],
    ['=FILTER(A1:B2,B1:B2>0)', /FILTER fills several cells/],
    ['=IFERROR(SORT(A1:A2),0)', /SORT fills several cells/],
    ['=1+SEQUENCE(3)', /SEQUENCE fills several cells/],
    ['=SUM(TRANSPOSE(A1:A2))', /TRANSPOSE fills several cells/],
    ["=cmd|'/c calc'!A0", /cannot be used here/],
    ['=[1]Sheet1!A1', /"\[" cannot be used here/],
    ["='[other.xlsx]Sheet1'!A1", /other files cannot be read/],
    ["='C:\\x\\[a.xlsx]S'!A1", /other files cannot be read/]
  ])('refuses %s with a clear reason', (formula, expected) => {
    expect(refusal(formula)).toMatch(expected)
  })

  it('suggests closest available names for typos without dumping the entire function catalog', () => {
    const roundUpTypo = refusal('=ROUND_UP(1.2,0)')
    expect(roundUpTypo).toContain('Did you mean:')
    expect(roundUpTypo).toContain('ROUNDUP')
    expect(roundUpTypo.length).toBeLessThan(400)
    expect(roundUpTypo).not.toContain('NETWORKDAYS')

    const vlookTypo = refusal('=VLOOK(A1,A1:B1,2,FALSE)')
    expect(vlookTypo).toContain('VLOOKUP')

    const ceilTypo = refusal('=CEILINGMATH(1.2,1)')
    expect(ceilTypo).toContain('CEILING.MATH')

    const gibberish = refusal('=ZZZZQQQ(1)')
    expect(gibberish).toContain('not available')
    expect(gibberish).not.toContain('Did you mean:')
    expect(gibberish.length).toBeLessThan(400)
  })
})

describe('tool descriptions and ref-warning preservation', () => {
  it('states concisely that common Excel functions work without listing all functions', () => {
    const tool = PELAGO_DIRECT_OFFICE_TOOLS.find((t) => t.name === 'create_spreadsheet')!
    const compact = buildCompactIrTool(tool)
    const cliHelp = formatHelp(COMMAND_SPECS, ['bot', 'doc', 'write'])

    expect(tool.description).toContain('common Excel functions work')
    expect(compact.description).toContain('common Excel formulas')
    expect(cliHelp).toContain('common Excel functions work')
    expect(tool.description).not.toContain('SUMIFS, COUNTIF')
  })

  it('keeps empty/text ref warnings on numeric formulas while avoiding false warnings on text/lookup formulas', () => {
    const built = buildXlsxFromSheets([
      {
        name: 'Check',
        rows: [
          ['Name', 'Qty', 'Note', 'LookupOut', 'TextOut', 'BadMath'],
          ['Alpha', 10, 'pending', '=VLOOKUP(A2,A2:B3,2,FALSE)', '=LEFT(A2,3)&TRIM(C2)', '=ROUNDUP(C2*1.3,0)'],
          ['Beta', null, 'ok', '=XLOOKUP("Alpha",A2:A3,B2:B3)', '=CONCAT(A2:A3)', '=ROUNDUP(B3*1.3,0)']
        ]
      }
    ])
    // VLOOKUP/XLOOKUP/LEFT/CONCAT must not trigger false text/empty warnings.
    expect(built.formulaRefWarnings.map((w) => w.cell).toSorted()).toEqual(['F2', 'F3'])
    expect(built.formulaRefWarnings.find((w) => w.cell === 'F2')?.refs).toEqual(['C2="pending" (text)'])
    expect(built.formulaRefWarnings.find((w) => w.cell === 'F3')?.refs).toEqual(['B3=(empty)'])
  })
})
