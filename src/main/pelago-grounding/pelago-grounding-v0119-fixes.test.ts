// Regression tests for v0.1.19 Grounding integrity (units/scale, accounting negatives, negation), OOXML Fallback stripping, XLSX row numbers & preview models.
import { crc32, deflateRawSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { alignClaimsAgainstText } from './pelago-extraction-resolver'
import { extractPolarityTerms, findPolarityDifference } from './pelago-grounding-polarity'
import { extractCanonicalNumbers } from './pelago-grounding-tokenizer'
import {
  extractDocxGroundingSource,
  extractPptxGroundingSource,
  extractXlsxGroundingSource
} from './pelago-ooxml-source-parser'
import {
  buildXlsxCellIndex,
  resolveTabularCellForOffset
} from './pelago-tabular-source-parser'
import { alignExtractionToSource, buildSourceAlignmentIndex } from './pelago-word-aligner'
import { isCleanRawSubstringBoundary } from './pelago-word-aligner-boundary'

function align(src: string, claim: string) {
  return alignExtractionToSource(buildSourceAlignmentIndex(src), claim)
}

function hasNegationIntegrity(claim: string, source: string): boolean {
  return findPolarityDifference(extractPolarityTerms(claim), extractPolarityTerms(source)) === null
}

function makeZip(entries: Record<string, string>): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const rawBuf = Buffer.from(content, 'utf8')
    const dataBuf = deflateRawSync(rawBuf)
    const checksum = crc32(rawBuf) >>> 0
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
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

describe('v0.1.19 Grounding Numeric, Unit, Accounting Sign & Negation Integrity', () => {
  it('parses accounting negative parentheses as negative numbers and blocks positive sign tampering', () => {
    expect(extractCanonicalNumbers('Operating loss (18.5) million')).toEqual(['-18.5'])
    const src = 'Q4 operating margin change was (18.5)% and net cash flow was ($2.4) million.'
    expect(align(src, '(18.5)%').alignmentStatus).toBe('exact')
    expect(align(src, '18.5%').alignmentStatus).toBe('ungrounded')
    expect(align(src, 'net cash flow was $2.4 million').alignmentStatus).toBe('ungrounded')
  })

  it('blocks English and Chinese unit/scale/currency tampering', () => {
    expect(align('Revenue reached 5 million USD.', 'Revenue reached 5 billion USD.').alignmentStatus).toBe(
      'ungrounded'
    )
    expect(align('Storage capacity is 10 GB.', 'Storage capacity is 10 TB.').alignmentStatus).toBe(
      'ungrounded'
    )
    expect(align('预算为 500 美元。', '预算为 500 元。').alignmentStatus).toBe('ungrounded')
  })

  it('blocks inserting or dropping English & Chinese negations across Tier 2 and Tier 3 alignment', () => {
    expect(hasNegationIntegrity('System did not pass audit', 'System did pass audit')).toBe(false)
    expect(hasNegationIntegrity('该项目并未通过审查', '该项目通过审查')).toBe(false)

    const enSrc = 'The release did not pass the security audit and never shipped to customers.'
    expect(align(enSrc, 'The release did pass the security audit').alignmentStatus).toBe('ungrounded')
    expect(align(enSrc, 'The release did not pass the security audit').alignmentStatus).not.toBe(
      'ungrounded'
    )

    const zhSrc = '本项目并未完成验收，且无盈利记录。'
    expect(align(zhSrc, '本项目完成验收').alignmentStatus).toBe('ungrounded')
    expect(align(zhSrc, '本项目并未完成验收').alignmentStatus).not.toBe('ungrounded')
  })

  it('avoids false positives on years, footnotes, standalone percentages, Chinese non-negating compounds, Chinese non-unit words, and Ms. while blocking genuine tampering', () => {
    // Non-financial parentheses: years (2025), footnotes Note (1), standalone (100%)
    expect(extractCanonicalNumbers('Annual Report (2025), Note (1), Coverage (100%)')).toEqual([
      '2025',
      '1',
      '100'
    ])
    expect(align('Annual Report (2025) published.', '(2025)').alignmentStatus).toBe('exact')
    expect(align('Annual Report (2025) published.', '2025').alignmentStatus).toBe('exact')
    expect(align('See Note (1) for details.', 'Note (1)').alignmentStatus).toBe('exact')
    expect(align('See Note (1) for details.', '1').alignmentStatus).toBe('exact')
    expect(align('Pass rate reached (100%) across suites.', '(100%)').alignmentStatus).toBe('exact')
    expect(align('Pass rate reached (100%) across suites.', '100%').alignmentStatus).toBe('exact')

    // Genuine financial negatives remain strictly blocked against positive sign tampering
    expect(extractCanonicalNumbers('Loss (18.5), ($2.4), (¥100), (1,200)')).toEqual([
      '-18.5',
      '-2.4',
      '-100',
      '-1200'
    ])
    expect(align('Operating loss (18.5) million', '18.5').alignmentStatus).toBe('ungrounded')
    expect(align('Cash flow ($2.4) million', '$2.4').alignmentStatus).toBe('ungrounded')
    expect(align('Net delta (¥100) recorded', '¥100').alignmentStatus).toBe('ungrounded')
    expect(align('Adjusted loss (1,200) USD', '1,200').alignmentStatus).toBe('ungrounded')
    expect(align('Operating loss (500) USD', '500').alignmentStatus).toBe('ungrounded')
    expect(align('同比增长 (12.5%) 表现稳健', '12.5%').alignmentStatus).toBe('exact')

    // Chinese non-negating lexical compounds pass grounding cleanly
    expect(hasNegationIntegrity('市场不断波动', '市场波动')).toBe(true)
    expect(hasNegationIntegrity('未来规划清晰', '规划清晰')).toBe(true)
    expect(align('2025年市场不断波动，未来规划保持稳健。', '不断波动').alignmentStatus).toBe('exact')
    expect(align('2025年市场不断波动，未来规划保持稳健。', '未来规划').alignmentStatus).toBe('exact')
    expect(align('市场在2025年持续不断波动。', '市场2025年持续波动').alignmentStatus).not.toBe(
      'ungrounded'
    )
    // Genuine Chinese negation tampering stays strictly blocked
    expect(align('该项目并未通过审计验收。', '该项目通过审计验收').alignmentStatus).toBe('ungrounded')

    // Chinese non-unit words (元素/单元/元旦/百货/事半功倍/千方百计/万一/千万) and capitalized "Ms."
    expect(align('本次共完成 5 项元素分析任务。', '5 项元素分析').alignmentStatus).toBe('exact')
    expect(align('本次共完成 5 项分析任务，效果显著。', '本次共完成 5 项元素分析任务').alignmentStatus).not.toBe(
      'ungrounded'
    )
    expect(align('Ms. Smith closed 12 deals in Q4.', 'Ms. Smith closed 12 deals').alignmentStatus).toBe(
      'exact'
    )
    expect(align('Alice Smith closed 12 enterprise deals in Q4.', 'Ms. Smith closed 12 enterprise deals in Q4.').alignmentStatus).not.toBe(
      'ungrounded'
    )
    // Genuine lowercase ms unit tampering & million vs billion stay strictly blocked
    expect(align('Latency was 12 seconds in Q4.', 'Latency was 12 ms in Q4.').alignmentStatus).toBe(
      'ungrounded'
    )
    expect(align('Revenue reached 5 million USD.', 'Revenue reached 5 billion USD.').alignmentStatus).toBe(
      'ungrounded'
    )
  })

  it('recognizes leading-minus negative currency formats (-$18.50, -¥1,200, -€50, -£10), blocks sign stripping, and verifies equivalent negative forms', () => {
    expect(extractCanonicalNumbers('-$18.50 -¥1,200 -€50 -£10 -$10000 -$.50')).toEqual([
      '-18.5',
      '-1200',
      '-50',
      '-10',
      '-10000',
      '-0.5'
    ])

    const tabRow = 'Net Income\t-$18.50'
    // Raw substring boundary blocks matching "$18.50" inside "-$18.50".
    const dollarIdx = tabRow.indexOf('$18.50')
    expect(isCleanRawSubstringBoundary(tabRow, dollarIdx, dollarIdx + '$18.50'.length)).toBe(false)

    // Positive sign tampering MUST be blocked via alignClaimsAgainstText.
    const tampered = alignClaimsAgainstText({
      fullSourceText: tabRow,
      claims: [{ extractionClass: 'metric', extractionText: '$18.50' }]
    })
    expect(tampered[0]?.alignmentStatus).toBe('ungrounded')

    // Valid negative currency forms verify cleanly.
    expect(align(tabRow, '-$18.50').alignmentStatus).toBe('exact')
    expect(align(tabRow, '($18.50)').alignmentStatus).toBe('exact')
    expect(align('Net Income\t($18.50)', '-$18.50').alignmentStatus).toBe('exact')
    expect(align('Net Income\t-18.50', '-18.50').alignmentStatus).toBe('exact')

    // Multi-currency negative formats & currency-unit integrity.
    expect(align('亏损合计\t-¥1,200', '¥1,200').alignmentStatus).toBe('ungrounded')
    expect(align('亏损合计\t-¥1,200', '-¥1,200').alignmentStatus).toBe('exact')
    expect(align('亏损合计\t-¥1,200', '(¥1,200)').alignmentStatus).toBe('exact')
    expect(align('亏损合计\t-¥1,200', '-$1,200').alignmentStatus).toBe('ungrounded')

    expect(align('Delta: -€50 and -£10', '€50').alignmentStatus).toBe('ungrounded')
    expect(align('Delta: -€50 and -£10', '£10').alignmentStatus).toBe('ungrounded')
    expect(align('Delta: -€50 and -£10', '-€50').alignmentStatus).toBe('exact')
    expect(align('Delta: -€50 and -£10', '-£10').alignmentStatus).toBe('exact')
  })
})

describe('v0.1.19 OOXML Parsers & Rich Preview Fixes', () => {
  it('preserves exact Excel <row r="..."> row numbers across blank gaps in both grounding and preview', async () => {
    const xlsx = makeZip({
      'xl/workbook.xml': `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="PnL" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      'xl/_rels/workbook.xml.rels': `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`,
      'xl/worksheets/sheet1.xml': `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Metric</t></is></c><c r="B1" t="inlineStr"><is><t>Value</t></is></c></row><row r="12"><c r="A12" t="inlineStr"><is><t>EBITDA</t></is></c><c r="B12"><v>420</v></c></row></sheetData></worksheet>`
    })
    const extracted = await extractXlsxGroundingSource(xlsx, 'pnl.xlsx')
    const idx = buildXlsxCellIndex(extracted.text)
    const ebitdaOffset = extracted.text.indexOf('420')
    expect(ebitdaOffset).toBeGreaterThan(-1)
    const loc = resolveTabularCellForOffset(idx, ebitdaOffset, ebitdaOffset + 3)
    expect(loc?.rowNumber).toBe(12)
    expect(loc?.columnName).toBe('PnL · Value')
  })

  it('strips <mc:Fallback> inside <mc:AlternateContent> in DOCX and PPTX without duplicating text', async () => {
    const docx = makeZip({
      'word/document.xml': `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><w:body><w:p><mc:AlternateContent><mc:Choice><w:r><w:t>Unique Chart Title</w:t></w:r></mc:Choice><mc:Fallback><w:r><w:t>Unique Chart Title</w:t></w:r></mc:Fallback></mc:AlternateContent></w:p></w:body></w:document>`
    })
    const docRes = await extractDocxGroundingSource(docx, 'chart.docx')
    expect(docRes.text.match(/Unique Chart Title/g)).toHaveLength(1)

    const pptx = makeZip({
      'ppt/slides/slide1.xml': `<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><p:cSld><p:spTree><mc:AlternateContent><mc:Choice><p:sp><p:txBody><a:p><a:r><a:t>Slide KPI 99%</a:t></a:r></a:p></p:txBody></p:sp></mc:Choice><mc:Fallback><p:sp><p:txBody><a:p><a:r><a:t>Slide KPI 99%</a:t></a:r></a:p></p:txBody></p:sp></mc:Fallback></mc:AlternateContent></p:spTree></p:cSld></p:sld>`
    })
    const pptRes = await extractPptxGroundingSource(pptx, 'deck.pptx')
    expect(pptRes.text.match(/Slide KPI 99%/g)).toHaveLength(1)
  })
})
