// Comprehensive tests for Word PAGE / NUMPAGES / SECTIONPAGES field reading placeholders and write-time NUMPAGES estimation.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { execDirectReadFile } from '../pelago-direct/pelago-direct-read-doc'
import { assertOoxmlPackageInvariants } from '../pelago-office-files/office-test-ooxml-assert'
import { readOfficeParts } from '../pelago-office-files/office-test-package'
import { editDocxBytes } from '../pelago-office-files/pelago-docx-editor'
import { buildDocxFromMarkdown } from '../pelago-office-files/pelago-docx-writer'
import {
  classifyDocxPageFieldInstruction,
  DOCX_NUMPAGES_PLACEHOLDER,
  DOCX_PAGE_PLACEHOLDER,
  DOCX_SECTIONPAGES_PLACEHOLDER
} from './pelago-docx-fields'
import { inspectDocxHeadersFooters } from './pelago-docx-header-footer'
import { analyzeDocxBytes } from './pelago-docx-metrics'
import { extractDocxGroundingSource } from './pelago-ooxml-source-parser'
import { openOoxmlZipArchive } from './pelago-ooxml-zip'

const tempDirs: string[] = []
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

function makeZip(entries: Record<string, string | Buffer>): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name, 'utf8')
    const rawBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8')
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
    cd.writeUInt16LE(0, 8)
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

function assertValidDocx(bytes: Uint8Array, label: string): void {
  const zip = openOoxmlZipArchive(bytes, label)
  const parts = new Map<string, string>()
  for (const name of zip.listEntries()) {
    if (name.endsWith('.xml') || name.endsWith('.rels')) {
      parts.set(name, zip.readXmlEntry(name) ?? '')
    }
  }
  assertOoxmlPackageInvariants(zip, parts, label)
}

function makeDocxWithParts(opts: {
  bodyParagraphs?: string
  headerXml?: string
  footerXml?: string
}): Buffer {
  const wordNs = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
  const entries: Record<string, string> = {
    'word/document.xml': `<w:document xmlns:w="${wordNs}"><w:body>${opts.bodyParagraphs ?? '<w:p><w:r><w:t>Body text</w:t></w:r></w:p>'}</w:body></w:document>`
  }
  if (opts.headerXml) {
    entries['word/header1.xml'] = `<w:hdr xmlns:w="${wordNs}">${opts.headerXml}</w:hdr>`
  }
  if (opts.footerXml) {
    entries['word/footer1.xml'] = `<w:ftr xmlns:w="${wordNs}">${opts.footerXml}</w:ftr>`
  }
  return makeZip(entries)
}

const fldCharField = (instrChunks: readonly string[], cached?: string): string => {
  const instr = instrChunks.map((c) => `<w:r><w:instrText xml:space="preserve">${c}</w:instrText></w:r>`).join('')
  const sep = cached !== undefined ? `<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${cached}</w:t></w:r>` : ''
  return `<w:r><w:fldChar w:fldCharType="begin"/></w:r>${instr}${sep}<w:r><w:fldChar w:fldCharType="end"/></w:r>`
}

describe('Word PAGE / NUMPAGES / SECTIONPAGES field reading and writing', () => {
  it('1. classifies PAGE, NUMPAGES, SECTIONPAGES with switches/casing while ignoring PAGEREF, DATE, TOC, REF', () => {
    expect(classifyDocxPageFieldInstruction(' PAGE ')).toBe(DOCX_PAGE_PLACEHOLDER)
    expect(classifyDocxPageFieldInstruction('  page \\* MERGEFORMAT ')).toBe(DOCX_PAGE_PLACEHOLDER)
    expect(classifyDocxPageFieldInstruction('NUMPAGES\\*Arabic')).toBe(DOCX_NUMPAGES_PLACEHOLDER)
    expect(classifyDocxPageFieldInstruction(' SECTIONPAGES \\* roman ')).toBe(DOCX_SECTIONPAGES_PLACEHOLDER)
    expect(classifyDocxPageFieldInstruction('PAGEREF _Toc12345 \\h')).toBeNull()
    expect(classifyDocxPageFieldInstruction('NUMWORDS')).toBeNull()
    expect(classifyDocxPageFieldInstruction('DATE \\@ "yyyy-MM-dd"')).toBeNull()
    expect(classifyDocxPageFieldInstruction('TOC \\o "1-3"')).toBeNull()
    expect(classifyDocxPageFieldInstruction('REF Bookmark1')).toBeNull()
  })

  it('2. replaces cached 1/1 in Pelago-written Chinese & English footers with placeholders in read_file and grounding', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-page-fields-'))
    tempDirs.push(dir)
    const zhMd =
      '---\npage_numbers: true\nfooter: 情人节活动企划\n---\n# 活动方案\n\n第一页正文。\n\n<!-- pagebreak -->\n\n第二页正文。'
    const zhDoc = buildDocxFromMarkdown(zhMd)
    assertValidDocx(zhDoc.bytes, 'zh-2p.docx')
    writeFileSync(join(dir, 'zh.docx'), zhDoc.bytes)

    const zhRead = await execDirectReadFile({ path: 'zh.docx' }, { launchDirectory: dir, sessionId: 's1' })
    expect(zhRead.isError).toBe(false)
    expect(zhRead.text).toContain('第 {page} 页 / 共 {total pages} 页')
    expect(zhRead.text).not.toContain('第 1 页 / 共 1 页')
    expect(zhRead.text).not.toContain('第 1 页 / 共 2 页')
    expect(zhRead.text).toContain('footer "情人节活动企划", page numbers')

    const enDoc = buildDocxFromMarkdown('---\npage_numbers: true\n---\n# Plan\n\nPage one.\n\n<!-- pagebreak -->\n\nPage two.')
    assertValidDocx(enDoc.bytes, 'en-2p.docx')
    const enExtracted = extractDocxGroundingSource(enDoc.bytes, 'en.docx')
    expect(enExtracted.text).toContain('Page {page} of {total pages}')
    expect(enExtracted.text).not.toContain('Page 1 of 1')
    expect(enExtracted.text).not.toContain('Page 1 of 2')
  })

  it('3. writes estimated page count as NUMPAGES cache while keeping PAGE cache at 1 (1, 2, 3+ pages, valid OOXML)', () => {
    const onePage = buildDocxFromMarkdown('---\npage_numbers: true\n---\n短正文。')
    assertValidDocx(onePage.bytes, 'one.docx')
    const oneFtr = readOfficeParts(onePage.bytes)('word/footer1.xml')
    expect(oneFtr).toMatch(/PAGE[\s\S]*?<w:t>1<\/w:t>[\s\S]*?NUMPAGES[\s\S]*?<w:t>1<\/w:t>/)

    const twoPage = buildDocxFromMarkdown('---\npage_numbers: true\n---\n第一页。\n\n<!-- pagebreak -->\n\n第二页。')
    assertValidDocx(twoPage.bytes, 'two.docx')
    const twoFtr = readOfficeParts(twoPage.bytes)('word/footer1.xml')
    expect(twoFtr).toMatch(/PAGE[\s\S]*?<w:t>1<\/w:t>[\s\S]*?NUMPAGES[\s\S]*?<w:t>2<\/w:t>/)

    const threePage = buildDocxFromMarkdown(
      '---\npage_numbers: true\n---\n一\n\n<!-- pagebreak -->\n\n二\n\n\\pagebreak\n\n三'
    )
    assertValidDocx(threePage.bytes, 'three.docx')
    const threeFtr = readOfficeParts(threePage.bytes)('word/footer1.xml')
    expect(threeFtr).toMatch(/PAGE[\s\S]*?<w:t>1<\/w:t>[\s\S]*?NUMPAGES[\s\S]*?<w:t>3<\/w:t>/)

    // Long natural-flow document (> 1 page without explicit page breaks) writes estimated > 1 in NUMPAGES.
    const longBody = Array.from({ length: 45 }, (_, i) => `第 ${i + 1} 段：活动现场物料准备、预算复核与供应商签约进度说明。`).join('\n\n')
    const longDoc = buildDocxFromMarkdown(`---\npage_numbers: true\n---\n${longBody}`)
    assertValidDocx(longDoc.bytes, 'long.docx')
    const longMetrics = analyzeDocxBytes(longDoc.bytes)
    const longFtr = readOfficeParts(longDoc.bytes)('word/footer1.xml')
    const numMatch = /NUMPAGES[\s\S]*?<w:fldChar w:fldCharType="separate"\/><\/w:r><w:r>.*?<w:t>(\d+)<\/w:t>/.exec(longFtr)
    expect(numMatch).not.toBeNull()
    expect(Number(numMatch![1])).toBeGreaterThanOrEqual(2)
    expect(longMetrics.pages.kind).toBe('estimated')
  })

  it('4. updates NUMPAGES cached value during editDocxBytes layout & multi-step layout+insert edits', () => {
    const base = buildDocxFromMarkdown('第一页内容。')
    const edited = editDocxBytes(base.bytes, [
      { kind: 'layout', layout: { page_numbers: true } },
      { kind: 'insert_after', insert_after: 'end', markdown: '<!-- pagebreak -->\n\n第二页新增内容。' }
    ])
    assertValidDocx(edited.bytes, 'edited-2p.docx')
    const ftr = readOfficeParts(edited.bytes)('word/footer1.xml')
    expect(ftr).toMatch(/PAGE[\s\S]*?<w:t>1<\/w:t>[\s\S]*?NUMPAGES[\s\S]*?<w:t>2<\/w:t>/)
    const parsed = extractDocxGroundingSource(edited.bytes, 'edited.docx')
    expect(parsed.text).toContain('第 {page} 页 / 共 {total pages} 页')
    expect(parsed.text).not.toContain('共 2 页')
  })

  it('5. handles fldSimple for PAGE, NUMPAGES, SECTIONPAGES (with switches and self-closing)', () => {
    const docx = makeDocxWithParts({
      footerXml:
        '<w:p>' +
        '<w:r><w:t>第 </w:t></w:r>' +
        '<w:fldSimple w:instr=" PAGE \\* MERGEFORMAT "><w:r><w:t>9</w:t></w:r></w:fldSimple>' +
        '<w:r><w:t> 页 / 共 </w:t></w:r>' +
        '<w:fldSimple w:instr="NUMPAGES \\* Arabic"><w:r><w:t>1</w:t></w:r></w:fldSimple>' +
        '<w:r><w:t> 页（本节 </w:t></w:r>' +
        '<w:fldSimple w:instr=" SECTIONPAGES "/>' +
        '<w:r><w:t> 页）</w:t></w:r>' +
        '</w:p>'
    })
    const res = extractDocxGroundingSource(docx, 'simple.docx')
    expect(res.text).toContain('第 {page} 页 / 共 {total pages} 页（本节 {section pages} 页）')
    expect(res.text).not.toContain('9')
    expect(res.docxMetrics?.layout.hasPageNumbers).toBe(true)
  })

  it('6. handles split instrText runs across multiple <w:r> elements and complex fields without separate', () => {
    const docx = makeDocxWithParts({
      footerXml: `<w:p><w:r><w:t>Page </w:t></w:r>${fldCharField([' PA', 'GE ', '\\* Arabic '], '1')}<w:r><w:t> of </w:t></w:r>${fldCharField([' NU', 'MPA', 'GES '], '1')}<w:r><w:t> (sec </w:t></w:r>${fldCharField([' SEC', 'TION', 'PAGES '])}<w:r><w:t>)</w:t></w:r></w:p>`
    })
    const res = extractDocxGroundingSource(docx, 'split.docx')
    expect(res.text).toContain('Page {page} of {total pages} (sec {section pages})')
    expect(res.text).not.toContain('Page 1 of 1')
  })

  it('7. handles nested complex fields (IF { PAGE } = { NUMPAGES } ... Page { PAGE }) without leaking instruction or cached digits', () => {
    const nestedIf = `<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> IF </w:instrText></w:r>${fldCharField([' PAGE '], '1')}<w:r><w:instrText> = </w:instrText></w:r>${fldCharField([' NUMPAGES '], '1')}<w:r><w:instrText> "Last" "Page " </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>Page </w:t></w:r>${fldCharField([' PAGE '], '1')}<w:r><w:t> / </w:t></w:r>${fldCharField([' NUMPAGES '], '1')}<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`
    const res = extractDocxGroundingSource(makeDocxWithParts({ footerXml: nestedIf }), 'nested.docx')
    expect(res.text).toContain('Page {page} / {total pages}')
    expect(res.text).not.toContain('IF')
    expect(res.text).not.toContain('Last')
    expect(res.text).not.toContain('1')
  })

  it('8. handles mixed nesting: fldSimple inside fldChar result and fldChar inside fldSimple HYPERLINK', () => {
    const body = `<w:p><w:fldSimple w:instr="HYPERLINK &quot;https://example.com&quot;"><w:r><w:t>Jump to </w:t></w:r>${fldCharField([' PAGE '], '7')}</w:fldSimple></w:p><w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> IF 1 = 1 "ok" "no" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>Total: </w:t></w:r><w:fldSimple w:instr="NUMPAGES"><w:r><w:t>1</w:t></w:r></w:fldSimple><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`
    const res = extractDocxGroundingSource(makeDocxWithParts({ bodyParagraphs: body }), 'mixed-nest.docx')
    expect(res.text).toContain('Jump to {page}')
    expect(res.text).toContain('Total: {total pages}')
    expect(res.text).not.toContain('Jump to 7')
    expect(res.text).not.toContain('Total: 1')
  })

  it('9. preserves cached display text for DATE, TOC, REF, PAGEREF, and HYPERLINK fields', () => {
    const body = [
      `<w:p><w:r><w:t>Date: </w:t></w:r>${fldCharField([' DATE \\@ "yyyy-MM-dd" '], '2026-12-30')}</w:p>`,
      '<w:p><w:fldSimple w:instr="DATE"><w:r><w:t>2026/12/30</w:t></w:r></w:fldSimple></w:p>',
      `<w:p>${fldCharField([' TOC \\o "1-3" '], '1. Overview\t3')}</w:p>`,
      `<w:p><w:r><w:t>See section </w:t></w:r>${fldCharField([' REF SecBudget \\h '], 'Budget 2026')}<w:r><w:t> on p. </w:t></w:r>${fldCharField([' PAGEREF SecBudget \\h '], '5')}</w:p>`,
      '<w:p><w:fldSimple w:instr="HYPERLINK &quot;https://pelago.dev&quot;"><w:r><w:t>Pelago Docs</w:t></w:r></w:fldSimple></w:p>'
    ].join('')
    const res = extractDocxGroundingSource(makeDocxWithParts({ bodyParagraphs: body }), 'other-fields.docx')
    expect(res.text).toContain('Date: 2026-12-30')
    expect(res.text).toContain('2026/12/30')
    expect(res.text).toContain('1. Overview\t3')
    expect(res.text).toContain('See section Budget 2026 on p. 5')
    expect(res.text).toContain('Pelago Docs')
    expect(res.text).not.toContain('{page}')
  })

  it('10. replaces page fields in body paragraphs, table cells, and headers consistently', () => {
    const body = [
      `<w:p><w:r><w:t>当前第 </w:t></w:r>${fldCharField([' PAGE '], '1')}<w:r><w:t> 页</w:t></w:r></w:p>`,
      `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>总页数</w:t></w:r></w:p></w:tc><w:tc><w:p>${fldCharField([' NUMPAGES '], '1')}</w:p></w:tc></w:tr></w:tbl>`
    ].join('')
    const header = `<w:p><w:r><w:t>机密文档 · 第 </w:t></w:r>${fldCharField([' PAGE '], '1')}<w:r><w:t> 页 / 共 </w:t></w:r>${fldCharField([' NUMPAGES '], '1')}<w:r><w:t> 页</w:t></w:r></w:p>`
    const res = extractDocxGroundingSource(makeDocxWithParts({ bodyParagraphs: body, headerXml: header }), 'body-tbl-hdr.docx')
    expect(res.text).toContain('机密文档 · 第 {page} 页 / 共 {total pages} 页')
    expect(res.text).toContain('当前第 {page} 页')
    expect(res.text).toContain('总页数\t{total pages}')
    expect(res.docxMetrics?.layout.headerText).toBe('机密文档 · 第 {page} 页 / 共 {total pages} 页')
    expect(res.docxMetrics?.layout.hasPageNumbers).toBe(true)
  })

  it('11. header/footer summary suppresses pure NUMPAGES/SECTIONPAGES lines and substitutes mixed lines without stale digits', () => {
    const pureNumPages = inspectDocxHeadersFooters({
      footerXmls: [
        `<w:ftr><w:p><w:r><w:t>共 </w:t></w:r>${fldCharField([' NUMPAGES '], '1')}<w:r><w:t> 页</w:t></w:r></w:p></w:ftr>`
      ]
    })
    expect(pureNumPages.hasPageNumbers).toBe(true)
    expect(pureNumPages.footerText).toBeUndefined()

    const pureSectionPages = inspectDocxHeadersFooters({
      footerXmls: [
        '<w:ftr><w:p><w:fldSimple w:instr="SECTIONPAGES"><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>'
      ]
    })
    expect(pureSectionPages.hasPageNumbers).toBe(true)
    expect(pureSectionPages.footerText).toBeUndefined()

    const mixedFooter = inspectDocxHeadersFooters({
      footerXmls: [
        `<w:ftr><w:p><w:r><w:t>ACME Internal | Page </w:t></w:r>${fldCharField([' PAGE '], '1')}<w:r><w:t> of </w:t></w:r>${fldCharField([' NUMPAGES '], '1')}</w:p></w:ftr>`
      ]
    })
    expect(mixedFooter.hasPageNumbers).toBe(true)
    expect(mixedFooter.footerText).toBe('ACME Internal | Page {page} of {total pages}')
  })

  it('12. ignores duplicate fields inside mc:Fallback and survives malformed/unclosed fldChar tags safely', () => {
    const body = [
      `<w:p><mc:AlternateContent><mc:Choice><w:r><w:t>Page </w:t></w:r>${fldCharField([' PAGE '], '1')}</mc:Choice><mc:Fallback><w:r><w:t>Page 1</w:t></w:r></mc:Fallback></mc:AlternateContent></w:p>`,
      '<w:p><w:r><w:fldChar w:fldCharType="end"/></w:r><w:r><w:t>After stray end</w:t></w:r></w:p>',
      '<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r></w:p>',
      '<w:p><w:r><w:t>Next paragraph stays visible</w:t></w:r></w:p>'
    ].join('')
    const res = extractDocxGroundingSource(makeDocxWithParts({ bodyParagraphs: body }), 'malformed.docx')
    expect(res.text).toContain('Page {page}')
    expect(res.text).not.toContain('Page 1')
    expect(res.text).toContain('After stray end')
    expect(res.text).toContain('Next paragraph stays visible')
  })

  it('13. does not confuse nested PAGE inside malformed/overdeep fldSimple nesting (bounded recursion)', () => {
    const deep = `${'<w:fldSimple w:instr="HYPERLINK">'.repeat(25)}<w:r><w:t>too deep</w:t></w:r>${'</w:fldSimple>'.repeat(25)}`
    const docx = makeDocxWithParts({ bodyParagraphs: `<w:p>${deep}</w:p><w:p><w:r><w:t>Safe tail</w:t></w:r></w:p>` })
    const res = extractDocxGroundingSource(docx, 'deep.docx')
    expect(res.text).toContain('Safe tail')
  })
})
