// End-to-end tests for Word (.docx), Excel (.xlsx), and PowerPoint (.pptx) read/write inspection without scripts.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS } from '../../cli/specs/pelago-employee-tools'
import { parseXlsxSheetsForPreview } from '../../renderer/src/components/pelago-evidence/pelago-office-preview-model'
import { execDirectReadFile } from '../pelago-direct/pelago-direct-read-doc'
import { PELAGO_DIRECT_TOOLS } from '../pelago-direct/pelago-direct-tool-definitions'
import { executeDirectSandboxedTool } from '../pelago-direct/pelago-direct-tool-runner'
import { buildDocxFromMarkdown } from '../pelago-office-files/pelago-docx-writer'
import { PELAGO_DIRECT_OFFICE_TOOLS } from '../pelago-office-files/pelago-office-tool-defs'
import { buildXlsxFromSheets } from '../pelago-office-files/pelago-xlsx-writer'
import { analyzeDocxBytes } from './pelago-docx-metrics'
import { verifyClaimsDeterministically } from './pelago-grounded-artifact-builder'
import {
  extractDocxGroundingSource,
  extractPptxGroundingSource,
  extractXlsxGroundingSource
} from './pelago-ooxml-source-parser'
import { buildXlsxCellIndex, resolveTabularCellForOffset } from './pelago-tabular-source-parser'

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-office-inspect-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

/** Minimal deterministic ZIP builder for handcrafted OOXML fixtures (supports optional encryption bit). */
function makeZip(entries: Record<string, string | Buffer>, options?: { encrypted?: boolean }): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  const gpFlag = options?.encrypted ? 0x01 : 0x00
  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const dataBuf = deflateRawSync(rawBuf)
    const checksum = crc32(rawBuf) >>> 0

    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(gpFlag, 6)
    lh.writeUInt16LE(8, 8)
    lh.writeUInt32LE(checksum, 14)
    lh.writeUInt32LE(dataBuf.byteLength, 18)
    lh.writeUInt32LE(rawBuf.byteLength, 22)
    lh.writeUInt16LE(nameBuf.byteLength, 26)
    localParts.push(lh, nameBuf, dataBuf)

    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(gpFlag, 8)
    cd.writeUInt16LE(8, 10)
    cd.writeUInt32LE(checksum, 16)
    cd.writeUInt32LE(dataBuf.byteLength, 20)
    cd.writeUInt32LE(rawBuf.byteLength, 24)
    cd.writeUInt16LE(nameBuf.byteLength, 28)
    cd.writeUInt32LE(offset, 42)
    centralParts.push(cd, nameBuf)
    offset += lh.byteLength + nameBuf.byteLength + dataBuf.byteLength
  }
  const cdBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(Object.keys(entries).length, 8)
  eocd.writeUInt16LE(Object.keys(entries).length, 10)
  eocd.writeUInt32LE(cdBuf.byteLength, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...localParts, cdBuf, eocd])
}

describe('Word (.docx) inspection on Pelago-written and handcrafted files', () => {
  it('reports matching page estimate, word count, and structure stats on create_document and read_file', async () => {
    const dir = makeTempDir()
    const ctx = { launchDirectory: dir, sessionId: 'inspect-docx-1' }
    const markdown = [
      '# Q4 门店运营简报',
      '',
      '本季度 Revenue 增长 18.5%，核心指标全部达标。',
      '',
      '| 门店 | 销售额 |',
      '| --- | ---: |',
      '| 东店 | 1200 |',
      '| 西店 | 980 |',
      '',
      '下月重点跟进新店开业计划。'
    ].join('\n')

    const created = await executeDirectSandboxedTool(
      'create_document',
      { path: 'brief.docx', markdown },
      ctx
    )
    expect(created.isError).toBe(false)
    expect(created.text).toContain('Pages: ~1 page (estimated from A4')
    expect(created.text).toContain('Body: ')
    expect(created.text).toContain('Chinese chars')
    expect(created.text).toContain('English/number words')

    const read = await execDirectReadFile({ path: 'brief.docx' }, ctx)
    expect(read.isError).toBe(false)
    expect(read.text).toContain('[Document Map · DOCX] brief.docx')
    expect(read.text).toContain('Pages: ~1 page (estimated from A4')
    expect(read.text).toContain('3 paragraphs')
    expect(read.text).toContain('1 table')
    expect(read.text).toContain('0 images')
    expect(read.text).toContain('0 explicit page breaks')

    // Page summary and body word count match between create_document and read_file.
    const createPages = /Pages: (.+?); Body: ([^;]+);/.exec(created.text)
    expect(createPages).not.toBeNull()
    expect(read.text).toContain(`Pages: ${createPages![1]}`)
    expect(read.text).toContain(createPages![2]!)
  })

  it('uses range ~1-2 pages near a page boundary, accounts for explicit page breaks and CJK vs Latin widths', () => {
    // Near 1 A4 page boundary (~28 paragraphs -> ~95% of 1 A4 page -> range ~1-2 pages).
    const borderlineLines = Array.from(
      { length: 28 },
      (_, i) => `第${i + 1}条：请核对本周各门店排班记录、原料库存台账与冷链温度巡检结果并签字确认。`
    ).join('\n\n')
    const borderline = analyzeDocxBytes(buildDocxFromMarkdown(borderlineLines).bytes, 'border.docx')
    expect(borderline.pages.kind).toBe('estimated')
    if (borderline.pages.kind === 'estimated') {
      expect(borderline.pages.minPages).toBe(1)
      expect(borderline.pages.maxPages).toBe(2)
    }

    // Explicit page breaks force at least 1 + breakCount pages.
    const withBreaks = buildDocxFromMarkdown('第一页内容\n\n<!-- pagebreak -->\n\n第二页内容\n\n\\pagebreak\n\n第三页内容')
    const breakMetrics = analyzeDocxBytes(withBreaks.bytes, 'breaks.docx')
    expect(breakMetrics.explicitPageBreaks).toBe(2)
    expect(breakMetrics.pages.kind).toBe('estimated')
    if (breakMetrics.pages.kind === 'estimated') {
      expect(breakMetrics.pages.minPages).toBeGreaterThanOrEqual(3)
    }
    expect(extractDocxGroundingSource(withBreaks.bytes, 'breaks.docx').documentMap).toContain(
      '2 explicit page breaks'
    )

    // Full-width Chinese characters occupy more page height than the same count of half-width ASCII letters.
    const cjkOnly = analyzeDocxBytes(buildDocxFromMarkdown('测'.repeat(400)).bytes, 'cjk.docx')
    const latinOnly = analyzeDocxBytes(buildDocxFromMarkdown('a'.repeat(400)).bytes, 'latin.docx')
    expect(cjkOnly.pages.kind === 'estimated' && latinOnly.pages.kind === 'estimated').toBe(true)
    if (cjkOnly.pages.kind === 'estimated' && latinOnly.pages.kind === 'estimated') {
      expect(cjkOnly.pages.lastPageFillPct).toBeGreaterThan(latinOnly.pages.lastPageFillPct)
    }
  })

  it('trusts Word docProps/app.xml Pages, ignores non-Word app.xml, counts drawings once, and handles bad/encrypted files', () => {
    const wordDocx = makeZip({
      'docProps/app.xml':
        '<Properties><Application>Microsoft Office Word</Application><Pages>3</Pages></Properties>',
      'word/document.xml':
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><w:body>' +
        '<w:p><w:r><w:t>Hello world 你好</w:t></w:r></w:p>' +
        '<w:p><w:r><mc:AlternateContent><mc:Choice><w:drawing><wp:inline><wp:extent cx="3000000" cy="2000000"/><a:blip/></wp:inline></w:drawing></mc:Choice><mc:Fallback><w:pict><v:imagedata/></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>' +
        '<w:p><w:r><w:br w:type="page"/><w:t>After break</w:t></w:r></w:p>' +
        '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>' +
        '</w:body></w:document>'
    })
    const parsedWord = extractDocxGroundingSource(wordDocx, 'from-word.docx')
    expect(parsedWord.documentMap).toContain('Pages: 3 pages (from Word docProps/app.xml)')
    expect(parsedWord.documentMap).toContain('1 image')
    expect(parsedWord.documentMap).toContain('1 explicit page break')
    expect(parsedWord.docxMetrics).toMatchObject({
      paragraphs: 3,
      cjkChars: 2,
      latinWords: 4,
      bodyWords: 6,
      images: 1,
      explicitPageBreaks: 1
    })

    // Non-Word generator app.xml must NOT be trusted for exact page count.
    const pythonDocx = makeZip({
      'docProps/app.xml':
        '<Properties><Application>python-docx</Application><Pages>9</Pages></Properties>',
      'word/document.xml':
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
        '<w:p><w:r><w:t>One short line on Letter paper.</w:t></w:r></w:p>' +
        '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>' +
        '</w:body></w:document>'
    })
    const parsedPy = extractDocxGroundingSource(pythonDocx, 'from-py.docx')
    expect(parsedPy.documentMap).toContain('estimated from Letter')
    expect(parsedPy.documentMap).not.toContain('9 pages')

    // Corrupt, ZIP-encrypted, and OLE2 password-encrypted files report clear causes.
    expect(() => extractDocxGroundingSource(Buffer.from('corrupt bytes'), 'bad.docx')).toThrow(
      /not a valid/i
    )
    const zipEncrypted = makeZip({ 'word/document.xml': '<w:document/>' }, { encrypted: true })
    expect(() => extractDocxGroundingSource(zipEncrypted, 'locked.docx')).toThrow(
      /encrypted\/password-protected/i
    )
    const ole2Encrypted = Buffer.concat([
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
      Buffer.alloc(32),
      Buffer.from('EncryptedPackage', 'utf16le')
    ])
    expect(() => extractDocxGroundingSource(ole2Encrypted, 'office-locked.docx')).toThrow(
      /encrypted\/password-protected/i
    )
  })
})

describe('Excel (.xlsx) inspection on Pelago-written and handcrafted workbooks', () => {
  it('shows addresses, formulas with values, column formats, wrong-row refs, and write-time empty/text warnings', async () => {
    const dir = makeTempDir()
    const ctx = { launchDirectory: dir, sessionId: 'inspect-xlsx-1' }
    const created = await executeDirectSandboxedTool(
      'create_spreadsheet',
      {
        path: 'quote.xlsx',
        sheets: [
          {
            name: '报价',
            rows: [
              ['项目', '基准值', '折算额', '占比'],
              ['产品A', 200, '=B2/200*15', '=B2/SUM($B$2:$B$4)'],
              ['产品B', 128, '=B3/200*15', '=B3/SUM($B$2:$B$4)'],
              // Wrong row ref: row 4 is 产品C but formula points to B3 (产品B).
              ['产品C', 300, '=B3/200*15', '=B4/SUM($B$2:$B$4)'],
              ['待补行', null, '=B5/200*15', 0],
              ['文字行', '待定', '=B6/200*15', 0]
            ],
            number_formats: [
              { column: 'C', format: '0.00' },
              { column: 'D', format: '0.0%' }
            ]
          }
        ]
      },
      ctx
    )
    expect(created.isError).toBe(false)
    expect(created.text).toContain('C3 [产品B] = 9.6  (=B3/200*15)')
    expect(created.text).toContain('references empty or text cells')
    expect(created.text).toContain('C5 (=B5/200*15) -> B5=(empty)')
    expect(created.text).toContain('C6 (=B6/200*15) -> B6="待定" (text)')

    const read = await execDirectReadFile({ path: 'quote.xlsx' }, ctx)
    expect(read.isError).toBe(false)
    expect(read.text).toContain('[Document Map · XLSX] quote.xlsx')
    expect(read.text).toContain('\tA\tB\tC\tD')
    expect(read.text).toContain('[Format]\t\t\tdecimal(#.##)\tpercent(#.#%)')
    expect(read.text).toContain('2\t产品A\t200\t15.00 (=B2/200*15)')
    expect(read.text).toContain('3\t产品B\t128\t9.60 (=B3/200*15)')
    // Row 4 lists the mismatched referenced cell B3=128 without guessing.
    expect(read.text).toMatch(/4\t产品C\t300\t9\.60 \(=B3\/200\*15\).*\[refs:.*B3=128 \(row 3: 产品B\)/)
    expect(read.text).toMatch(/5\t待补行\t\t0\.00 \(=B5\/200\*15\).*\[refs: B5=\(empty\)\]/)
    expect(read.text).toMatch(/6\t文字行\t待定\t#VALUE! \(=B6\/200\*15\).*\[refs: B6="待定" \(text\)\]/)
  })

  it('handles sparse rows/cols, merges, uncached & shared & cross-sheet formulas, uncalculated formulas, and grounding', () => {
    const xlsx = makeZip({
      'xl/workbook.xml': `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <sheets>
          <sheet name="Data" sheetId="1" r:id="rId1"/>
          <sheet name="Summary" sheetId="2" r:id="rId2"/>
        </sheets>
      </workbook>`,
      'xl/_rels/workbook.xml.rels': `<Relationships>
        <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
        <Relationship Id="rId2" Target="worksheets/sheet2.xml"/>
      </Relationships>`,
      'xl/styles.xml': `<styleSheet>
        <numFmts count="3">
          <numFmt numFmtId="164" formatCode="&quot;¥&quot;#,##0.00"/>
          <numFmt numFmtId="165" formatCode="0.0%"/>
          <numFmt numFmtId="166" formatCode="yyyy-mm-dd"/>
        </numFmts>
        <cellXfs count="5">
          <xf numFmtId="0"/>
          <xf numFmtId="2"/>
          <xf numFmtId="164"/>
          <xf numFmtId="165"/>
          <xf numFmtId="166"/>
        </cellXfs>
      </styleSheet>`,
      'xl/worksheets/sheet1.xml': `<worksheet><sheetData>
        <row r="3">
          <c r="B3" t="inlineStr"><is><t>Item</t></is></c>
          <c r="D3" t="inlineStr"><is><t>Amount</t></is></c>
          <c r="E3" t="inlineStr"><is><t>Date</t></is></c>
        </row>
        <row r="5">
          <c r="B5" t="inlineStr"><is><t>Alpha</t></is></c>
          <c r="D5" s="2"><v>200</v></c>
          <c r="E5" s="4"><v>45658</v></c>
        </row>
        <row r="10">
          <c r="B10" t="inlineStr"><is><t>Beta</t></is></c>
          <c r="D10" s="2"><v>128</v></c>
          <c r="E10" s="4"><v>45659</v></c>
        </row>
        <row r="12">
          <c r="B12" t="inlineStr"><is><t>MergedNote</t></is></c>
        </row>
      </sheetData><mergeCells count="1"><mergeCell ref="B12:C12"/></mergeCells></worksheet>`,
      'xl/worksheets/sheet2.xml': `<worksheet><sheetData>
        <row r="1">
          <c r="A1" t="inlineStr"><is><t>Label</t></is></c>
          <c r="B1" t="inlineStr"><is><t>Calc</t></is></c>
          <c r="C1" t="inlineStr"><is><t>Shared</t></is></c>
        </row>
        <row r="2">
          <c r="A2" t="inlineStr"><is><t>Alpha</t></is></c>
          <c r="B2" s="1"><f>ROUND(Data!D5*15%,2)</f></c>
          <c r="C2" s="1"><f t="shared" ref="C2:C3" si="0">B2+10</f></c>
        </row>
        <row r="3">
          <c r="A3" t="inlineStr"><is><t>Beta</t></is></c>
          <c r="B3" s="1"><f>Data!D10/200*15</f></c>
          <c r="C3" s="1"><f t="shared" si="0"/></c>
        </row>
        <row r="4">
          <c r="A4" t="inlineStr"><is><t>Stats</t></is></c>
          <c r="B4" s="1"><f>(SUM(B2:B3)+AVERAGE(B2:B3)+MIN(B2:B3)+MAX(B2:B3))</f></c>
          <c r="C4"><f>VLOOKUP(A2,Data!B5:D10,3,FALSE)</f></c>
        </row>
        <row r="5">
          <c r="A5" t="inlineStr"><is><t>DependsOnUncalc</t></is></c>
          <c r="B5"><f>C4+1</f></c>
          <c r="C5"><f>C5+1</f></c>
        </row>
      </sheetData></worksheet>`
    })

    const parsed = extractXlsxGroundingSource(xlsx, 'handcrafted.xlsx')
    // Sparse rows & cols keep exact coordinates without shifting.
    expect(parsed.text).toContain('=== Sheet: Data ===\n\tA\tB\tC\tD\tE')
    expect(parsed.text).toContain('3\t\tItem\t\tAmount\tDate')
    expect(parsed.text).toContain('[Format]\t\t\t\tcurrency(¥, #,###.##)\tdate(YYYY-MM-DD)')
    expect(parsed.text).toContain('5\t\tAlpha\t\t¥200.00\t2025-01-01')
    expect(parsed.text).toContain('10\t\tBeta\t\t¥128.00\t2025-01-02')
    expect(parsed.text).toContain('12\t\tMergedNote\tMergedNote')

    // Uncached formulas (cross-sheet, percent, ROUND, SUM/AVERAGE/MIN/MAX, shared follower) are computed.
    expect(parsed.text).toContain('2\tAlpha\t30.00 (=ROUND(Data!D5*15%,2))\t40.00 (=B2+10)')
    expect(parsed.text).toContain('3\tBeta\t9.60 (=Data!D10/200*15)\t19.60 (=B3+10)')
    // SUM(30,9.6)=39.6 + AVG=19.8 + MIN=9.6 + MAX=30 = 99.00
    expect(parsed.text).toContain('4\tStats\t99.00 (=(SUM(B2:B3)+AVERAGE(B2:B3)+MIN(B2:B3)+MAX(B2:B3)))')
    // Unsupported, dependent-on-unsupported, and circular formulas report [uncalculated], never 0.
    expect(parsed.text).toContain('[uncalculated] (=VLOOKUP(A2,Data!B5:D10,3,FALSE))')
    expect(parsed.text).toContain('5\tDependsOnUncalc\t[uncalculated] (=C4+1)\t[uncalculated] (=C5+1)')

    // Grounding cell index & fact check still map true row numbers and block changed numbers.
    const idx = buildXlsxCellIndex(parsed.text)
    const betaAmountOffset = parsed.text.indexOf('¥128.00')
    expect(resolveTabularCellForOffset(idx, betaAmountOffset, betaAmountOffset + '¥128.00'.length)).toEqual({
      rowNumber: 10,
      columnName: 'Data · Amount'
    })
    const verified = verifyClaimsDeterministically({
      title: 'XLSX Fact Check',
      producerKind: 'user_manual',
      source: {
        kind: 'file',
        label: 'handcrafted.xlsx',
        text: parsed.text,
        mediaType: parsed.mediaType,
        pageCount: parsed.pageCount
      },
      claims: [
        { extractionClass: 'amt', extractionText: '¥128.00' },
        { extractionClass: 'calc', extractionText: '9.60' },
        { extractionClass: 'fake_zero', extractionText: 'Amount 0' },
        { extractionClass: 'wrong_amt', extractionText: 'Beta ¥129.00' }
      ]
    })
    expect(verified.spans[0]).toMatchObject({ alignmentStatus: 'exact', rowNumber: 10, columnName: 'Data · Amount' })
    expect(verified.spans[1]).toMatchObject({ alignmentStatus: 'exact', rowNumber: 3, columnName: 'Summary · Calc' })
    expect(verified.spans[2]!.alignmentStatus).toBe('ungrounded')
    expect(verified.spans[3]!.alignmentStatus).toBe('ungrounded')

    // Renderer preview model aligns with the addressed format.
    const preview = parseXlsxSheetsForPreview(parsed.text)
    expect(preview.sheets).toHaveLength(2)
    expect(preview.sheets[0]!.rows.find((r) => r.rowNumber === 10)?.cells[3]).toBe('¥128.00')
    expect(preview.sheets[1]!.rows.find((r) => r.rowNumber === 3)?.cells[1]).toBe('9.60 (=Data!D10/200*15)')
  })

  it('preserves exact Excel row numbers under byte truncation and rejects encrypted workbooks cleanly', () => {
    const rows = [
      ['ID', 'Name', 'Amount'],
      ...Array.from({ length: 120 }, (_, i) => [`R${i + 2}`, `Item-${i + 2}`, (i + 2) * 10])
    ]
    const { bytes } = buildXlsxFromSheets([{ name: 'Big', rows }])
    const clipped = extractXlsxGroundingSource(bytes, 'big.xlsx', 900)
    expect(clipped.truncated).toBe(true)
    const dataLines = clipped.text.split('\n').filter((l) => /^\d+\t/.test(l))
    expect(dataLines.length).toBeGreaterThan(5)
    for (let i = 1; i < dataLines.length; i += 1) {
      const [rowNum, id] = dataLines[i]!.split('\t')
      expect(id).toBe(`R${rowNum}`)
    }

    const encrypted = makeZip({ 'xl/workbook.xml': '<workbook/>' }, { encrypted: true })
    expect(() => extractXlsxGroundingSource(encrypted, 'secret.xlsx')).toThrow(
      /encrypted\/password-protected/i
    )
  })
})

describe('PowerPoint (.pptx) single-slide map and tool descriptions', () => {
  it('shows slide count and slide title even for a 1-slide PPTX via read_file', async () => {
    const dir = makeTempDir()
    const pptx = makeZip({
      'ppt/presentation.xml':
        '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>',
      'ppt/_rels/presentation.xml.rels':
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="slides/slide1.xml"/></Relationships>',
      'ppt/slides/slide1.xml':
        '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:p><a:r><a:t>Single Slide Headline</a:t></a:r></a:p></p:sld>'
    })
    writeFileSync(join(dir, 'one.pptx'), pptx)
    const parsed = extractPptxGroundingSource(pptx, 'one.pptx')
    expect(parsed.pageCount).toBe(1)
    expect(parsed.documentMap).toContain('1 slide(s)')
    expect(parsed.documentMap).toContain('Slide 1: Single Slide Headline')

    const read = await execDirectReadFile({ path: 'one.pptx' }, { launchDirectory: dir, sessionId: 'pptx-1' })
    expect(read.isError).toBe(false)
    expect(read.text).toContain('[Document Map · PPTX] one.pptx — 1 slide(s)')
    expect(read.text).toContain('Slide 1: Single Slide Headline')
  })

  it('notes in tool descriptions that checking page counts and formulas requires no script', () => {
    const readTool = PELAGO_DIRECT_TOOLS.find((t) => t.name === 'read_file')!
    const shellTool = PELAGO_DIRECT_TOOLS.find((t) => t.name === 'run_shell')!
    const docTool = PELAGO_DIRECT_OFFICE_TOOLS.find((t) => t.name === 'create_document')!
    const sheetTool = PELAGO_DIRECT_OFFICE_TOOLS.find((t) => t.name === 'create_spreadsheet')!
    const cliDocRead = PELAGO_EMPLOYEE_TOOL_COMMAND_SPECS.find((s) => s.path.join(' ') === 'bot doc read')!

    expect(readTool.description).toMatch(/no script needed/i)
    expect(shellTool.description).toMatch(/pages.*formulas/i)
    expect(docTool.description).toMatch(/read_file.*script/i)
    expect(sheetTool.description).toMatch(/read_file.*script/i)
    expect(cliDocRead.summary).toMatch(/without a script/i)
  })
})
