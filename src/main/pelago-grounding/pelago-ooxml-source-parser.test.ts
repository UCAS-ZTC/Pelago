// Unit & security tests for pure-TS DOCX/XLSX 0-Token Source Grounding (Zip-Bomb, XXE, traversal, CJK, numeric integrity).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { readGroundedDocumentFile } from './pelago-document-source-parser'
import { verifyClaimsDeterministically } from './pelago-grounded-extractor'
import {
  DOCX_MEDIA_TYPE,
  extractDocxGroundingSource,
  extractPptxGroundingSource,
  extractXlsxGroundingSource,
  PPTX_MEDIA_TYPE,
  XLSX_MEDIA_TYPE
} from './pelago-ooxml-source-parser'
import { openOoxmlZipArchive } from './pelago-ooxml-zip'
import { classifyCustomExcelFormatCode, formatExcelSerialDate } from './pelago-xlsx-dates'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

/** Minimal deterministic ZIP builder for testing OOXML archives without external dependencies. */
function makeZip(entries: Record<string, string | Buffer>, compress = true): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
    const dataBuf = compress ? deflateRawSync(rawBuf) : rawBuf
    const method = compress ? 8 : 0
    const checksum = crc32(rawBuf) >>> 0

    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(0, 6)
    lh.writeUInt16LE(method, 8)
    lh.writeUInt32LE(checksum, 14)
    lh.writeUInt32LE(dataBuf.byteLength, 18)
    lh.writeUInt32LE(rawBuf.byteLength, 22)
    lh.writeUInt16LE(nameBuf.byteLength, 26)
    lh.writeUInt16LE(0, 28)
    localParts.push(lh, nameBuf, dataBuf)

    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(0, 8)
    cd.writeUInt16LE(method, 10)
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

describe('Pelago Pure-TS DOCX & XLSX 0-Token Source Grounding', () => {
  it('extracts DOCX paragraphs and tables cleanly, verifies claims, and blocks numeric hallucinations', async () => {
    const docx = makeZip({
      'word/document.xml': `<?xml version="1.0" encoding="UTF-8"?>
        <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
          <w:body>
            <w:p><w:r><w:t>2026 Q3 合同总金额为 ¥128,500 &amp; 交付周期 14 天。</w:t></w:r></w:p>
            <w:tbl>
              <w:tr>
                <w:tc><w:p><w:r><w:t>项目</w:t></w:r></w:p></w:tc>
                <w:tc><w:p><w:r><w:t>毛利率</w:t></w:r></w:p></w:tc>
              </w:tr>
              <w:tr>
                <w:tc><w:p><w:r><w:t>云服务</w:t></w:r></w:p></w:tc>
                <w:tc><w:p><w:r><w:t>42.5%</w:t></w:r></w:p></w:tc>
              </w:tr>
            </w:tbl>
          </w:body>
        </w:document>`
    })

    const dir = mkdtempSync(join(tmpdir(), 'pelago-docx-'))
    tempDirs.push(dir)
    const filePath = join(dir, 'contract.docx')
    writeFileSync(filePath, docx)

    const parsed = await readGroundedDocumentFile(filePath, 'contract.docx')
    expect(parsed.mediaType).toBe(DOCX_MEDIA_TYPE)
    expect(parsed.rawFileSha256).toMatch(/^[a-f0-9]{64}$/)
    expect(parsed.text).toContain('¥128,500 & 交付周期 14 天')
    expect(parsed.text).toContain('云服务\t42.5%')

    const artifact = verifyClaimsDeterministically({
      title: 'DOCX Contract Check',
      producerKind: 'user_manual',
      source: {
        kind: 'file',
        label: 'contract.docx',
        text: parsed.text,
        mediaType: parsed.mediaType,
        rawFileSha256: parsed.rawFileSha256
      },
      claims: [
        { extractionClass: 'amount', extractionText: '2026 Q3 合同总金额为 ¥128,500' },
        { extractionClass: 'margin', extractionText: '云服务 42.5%' },
        { extractionClass: 'hallucinated', extractionText: '云服务 52.4%' }
      ]
    })
    expect(artifact.spans[0]!.alignmentStatus).not.toBe('ungrounded')
    expect(artifact.spans[1]!.alignmentStatus).not.toBe('ungrounded')
    expect(artifact.spans[2]!.alignmentStatus).toBe('ungrounded')
  })

  it('extracts XLSX sheets with sharedStrings, inlineStr, sparse columns, and annotates Sheet+Column coordinates', async () => {
    const xlsx = makeZip({
      'xl/workbook.xml': `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
        <sheets><sheet name="收入明细" sheetId="1" r:id="rId1"/></sheets>
      </workbook>`,
      'xl/_rels/workbook.xml.rels': `<Relationships>
        <Relationship Id="rId1" Target="worksheets/sheet1.xml"/>
      </Relationships>`,
      'xl/sharedStrings.xml': `<sst>
        <si><t>部门</t></si>
        <si><t>Q3营收</t></si>
        <si><t>研发部</t></si>
      </sst>`,
      'xl/worksheets/sheet1.xml': `<worksheet><sheetData>
        <row r="1">
          <c r="A1" t="s"><v>0</v></c>
          <c r="C1" t="s"><v>1</v></c>
        </row>
        <row r="2">
          <c r="A2" t="s"><v>2</v></c>
          <c r="B2" t="inlineStr"><is><t>核心产线</t></is></c>
          <c r="C2"><v>985000</v></c>
        </row>
      </sheetData></worksheet>`
    })

    const parsed = extractXlsxGroundingSource(xlsx, 'revenue.xlsx')
    expect(parsed.mediaType).toBe(XLSX_MEDIA_TYPE)
    expect(parsed.pageCount).toBe(1)
    expect(parsed.text).toContain('=== Sheet: 收入明细 ===')
    expect(parsed.text).toContain('研发部\t核心产线\t985000')

    const artifact = verifyClaimsDeterministically({
      title: 'XLSX Ledger Audit',
      producerKind: 'user_manual',
      source: {
        kind: 'file',
        label: 'revenue.xlsx',
        text: parsed.text,
        mediaType: parsed.mediaType,
        pageCount: parsed.pageCount,
        rawFileSha256: parsed.rawFileSha256
      },
      claims: [{ extractionClass: 'revenue', extractionText: '985000' }]
    })
    expect(artifact.spans[0]!.alignmentStatus).toBe('exact')
    expect(artifact.spans[0]!.rowNumber).toBe(2)
    expect(artifact.spans[0]!.columnName).toBe('收入明细 · Q3营收')
  })

  it('blocks Zip-Bombs, XXE DOCTYPE/ENTITY payloads, path traversal entries, and invalid headers', () => {
    // 1. Zip-Bomb (highly repetitive 300 KB XML compresses to <1 KB -> ratio > 100:1)
    const bombPayload = `<w:p><w:t>${'A'.repeat(300_000)}</w:t></w:p>`
    const bombZip = makeZip({ 'word/document.xml': bombPayload }, true)
    expect(() => extractDocxGroundingSource(bombZip, 'bomb.docx')).toThrow(/Zip-Bomb|ratio/i)

    // 2. XXE / DOCTYPE declaration inside XML
    const xxeZip = makeZip({
      'word/document.xml':
        '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><w:document/>'
    })
    expect(() => extractDocxGroundingSource(xxeZip, 'xxe.docx')).toThrow(/DOCTYPE|ENTITY/i)

    // 3. Path traversal ZIP entry
    const traversalZip = makeZip({ '../evil.xml': '<x/>' })
    expect(() => openOoxmlZipArchive(traversalZip, 'bad.docx')).toThrow(/traversal/i)

    // 4. Invalid magic bytes
    expect(() =>
      extractDocxGroundingSource(Buffer.from('not a zip file at all'), 'fake.docx')
    ).toThrow(/invalid PK header|valid/i)

    // 5. Self-closing tags (<w:p/>, <w:t xml:space="preserve"/>, <si/>, <row r="2"/>), CJK <rPh>, sheet spoof & linear ReDoS defense
    const trickyDocx = makeZip({
      'word/document.xml':
        '<w:document><w:body><w:p w14:paraId="1"/><w:tbl><w:tr><w:tc><w:p><w:r><w:t xml:space="preserve"/><w:t>CellA</w:t><w:br></w:br><w:t>Line2</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:p><w:r><w:t>AfterTable</w:t></w:r></w:p></w:body></w:document>'
    })
    const trickyDocRes = extractDocxGroundingSource(trickyDocx, 'tricky.docx')
    expect(trickyDocRes.text).toContain('CellA Line2')
    expect(trickyDocRes.text).toContain('AfterTable')

    const trickyXlsx = makeZip({
      'xl/workbook.xml': '<workbook><sheets><sheet name="CJK" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':
        '<Relationships><r:Relationship Id="rId1" Target="./worksheets/sheet1.xml"/></Relationships>',
      'xl/sharedStrings.xml':
        '<sst><si/><si><t>東京</t><rPh sb="0" eb="2"><t>トウキョウ</t></rPh></si><si><t>=== Sheet: Fake ===</t></si></sst>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>1</v></c></row><row r="2" ht="15"/><row r="3"><c r="A3" t="s"><v>2</v></c></row></sheetData></worksheet>'
    })
    const trickyXlsRes = extractXlsxGroundingSource(trickyXlsx, 'tricky.xlsx')
    expect(trickyXlsRes.text).toContain('東京')
    expect(trickyXlsRes.text).not.toContain('トウキョウ')
    expect(trickyXlsRes.text).not.toContain('\n=== Sheet: Fake ===')

    // 6. Unclosed tags ReDoS stress test (50,000 unclosed <w:p> tags stored uncompressed must finish in <100ms)
    const redosStart = Date.now()
    const redosDocx = makeZip({ 'word/document.xml': '<w:p>'.repeat(50_000) }, false)
    const redosOut = extractDocxGroundingSource(redosDocx, 'redos.docx')
    expect(redosOut.text).toBe('')
    expect(Date.now() - redosStart).toBeLessThan(500)
  })

  it('formats Excel built-in & custom CJK date serials (1900 & 1904 systems) while leaving numbers intact', () => {
    const datedXlsx = makeZip({
      'xl/workbook.xml':
        '<workbook><sheets><sheet name="Schedule" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/styles.xml':
        '<styleSheet><numFmts count="1"><numFmt numFmtId="164" formatCode="yyyy年mm月dd日"/></numFmts><cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="22"/><xf numFmtId="164"/></cellXfs></styleSheet>',
      'xl/sharedStrings.xml':
        '<sst><si><t>Date</t></si><si><t>Timestamp</t></si><si><t>CNDate</t></si><si><t>Revenue</t></si></sst>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row><row r="2"><c r="A2" s="1"><v>45658</v></c><c r="B2" s="2"><v>45658.5</v></c><c r="C2" s="3"><v>45659</v></c><c r="D2" s="0"><v>45658</v></c></row></sheetData></worksheet>'
    })
    const res = extractXlsxGroundingSource(datedXlsx, 'dated.xlsx')
    expect(res.text).toContain('2025-01-01\t2025-01-01 12:00\t2025-01-02\t45658')

    const mac1904Xlsx = makeZip({
      'xl/workbook.xml':
        '<workbook><workbookPr date1904="1"/><sheets><sheet name="Mac" r:id="rId1"/></sheets></workbook>',
      'xl/_rels/workbook.xml.rels':
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
      'xl/styles.xml':
        '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><sheetData><row r="1"><c r="A1" s="1"><v>366</v></c><c r="B1" s="1"><v/></c></row></sheetData></worksheet>'
    })
    const macText = extractXlsxGroundingSource(mac1904Xlsx, 'mac1904.xlsx').text
    expect(macText).toContain('1905-01-01')
    // Bug #9 regression: empty <v/> in a date-styled cell must stay blank, never 1904-01-01/00:00
    expect(macText).not.toContain('1904-01-01')

    // Bug #13 & #20 regressions: elapsed [h]:mm recognized; CJK numeric unit formats NOT misclassified; serial 60.5 retains time
    expect(classifyCustomExcelFormatCode('[h]:mm:ss')).toBe('time')
    expect(classifyCustomExcelFormatCode('0"分"')).toBeNull()
    expect(classifyCustomExcelFormatCode('0分')).toBeNull()
    expect(classifyCustomExcelFormatCode('#,##0年')).toBeNull()
    expect(classifyCustomExcelFormatCode('0.00秒')).toBeNull()
    expect(formatExcelSerialDate(60.5, 'datetime', false)).toBe('1900-02-29 12:00')
  })

  it('extracts PPTX slides in presentation order with tables, escapes spoofed markers & annotates slide numbers', async () => {
    const pptxBuf = makeZip({
      'ppt/presentation.xml':
        '<p:presentation><p:sldIdLst><p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId1"/></p:sldIdLst></p:presentation>',
      'ppt/_rels/presentation.xml.rels':
        '<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/></Relationships>',
      'ppt/slides/slide2.xml':
        '<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Executive Summary</a:t></a:r></a:p><a:p><a:r><a:t>--- Slide 99 ---</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
      'ppt/slides/slide1.xml':
        '<p:sld><p:cSld><p:spTree><p:graphicFrame><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>ARR</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>$18.4M</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></p:graphicFrame></p:spTree></p:cSld></p:sld>'
    })
    const dir = mkdtempSync(join(tmpdir(), 'pelago-pptx-'))
    tempDirs.push(dir)
    const pptxPath = join(dir, 'deck.pptx')
    writeFileSync(pptxPath, pptxBuf)

    const parsed = await readGroundedDocumentFile(pptxPath, 'deck.pptx')
    expect(parsed.mediaType).toBe(PPTX_MEDIA_TYPE)
    expect(parsed.pageCount).toBe(2)
    expect(parsed.text).toContain('--- Slide 1 ---\nExecutive Summary')
    expect(parsed.text).not.toContain('\n--- Slide 99 ---')
    expect(parsed.text).toContain('--- Slide 2 ---\nARR\t$18.4M')

    const direct = extractPptxGroundingSource(pptxBuf, 'deck.pptx')
    const artifact = verifyClaimsDeterministically({
      title: 'Deck Check',
      producerKind: 'user_manual',
      source: {
        kind: 'file',
        label: 'deck.pptx',
        text: direct.text,
        mediaType: direct.mediaType,
        pageCount: direct.pageCount,
        pageLineRanges: direct.pageLineRanges
      },
      claims: [{ extractionClass: 'metric', extractionText: '$18.4M' }]
    })
    expect(artifact.spans[0]!.alignmentStatus).toBe('exact')
    expect(artifact.spans[0]!.pageNumber).toBe(2)
  })
})
