import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { formatHelp } from '../../cli/discovery/help'
import { COMMAND_SPECS } from '../../cli/specs'
import { buildCompactIrTool } from '../pelago-direct/pelago-direct-compact-tool-catalog'
import { execDirectReadFile } from '../pelago-direct/pelago-direct-read-doc'
import { executeDirectSandboxedTool } from '../pelago-direct/pelago-direct-tool-runner'
import { analyzeDocxBytes } from '../pelago-grounding/pelago-docx-metrics'
import { extractDocxGroundingSource } from '../pelago-grounding/pelago-ooxml-source-parser'
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import { readOfficeParts } from './office-test-package'
import { parseDocxImageAsset } from './pelago-docx-image-codec'
import { DOCX_SETTINGS_XML, DOCX_STYLES_XML } from './pelago-docx-styles'
import { buildDocxFromMarkdown } from './pelago-docx-writer'
import { PELAGO_DIRECT_OFFICE_TOOLS } from './pelago-office-tool-defs'

const tempDirs: string[] = []
function makeDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-docx-layout-'))
  tempDirs.push(dir)
  return dir
}
afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

/** Builds a minimal valid RGB PNG of the requested pixel dimensions (and optional filler bytes). */
function makePng(width: number, height: number, extraCommentBytes = 0): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.byteLength, 0)
    const tag = Buffer.from(type, 'ascii')
    const crcBuf = Buffer.alloc(4)
    crcBuf.writeUInt32BE(crc32(Buffer.concat([tag, data])) >>> 0, 0)
    return Buffer.concat([len, tag, data, crcBuf])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  const rowBytes = 1 + width * 3
  // For tiny test images build real scanlines; for large-dimension test headers keep IDAT small.
  const scanWidth = Math.min(width, 4)
  const scanHeight = Math.min(height, 4)
  const raw = Buffer.alloc(scanHeight * (1 + scanWidth * 3))
  const idatData = deflateSync(raw)
  const chunks: Buffer[] = [
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr)
  ]
  if (extraCommentBytes > 0) {
    chunks.push(chunk('tEXt', Buffer.alloc(extraCommentBytes, 0x61)))
  }
  if (rowBytes > 0) {
    chunks.push(chunk('IDAT', idatData))
  }
  chunks.push(chunk('IEND', Buffer.alloc(0)))
  return Buffer.concat(chunks)
}

/** Builds a minimal valid JPEG with JFIF header + SOF0 dimensions. */
function makeJpeg(width: number, height: number): Buffer {
  const soi = Buffer.from([0xff, 0xd8])
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10,
    0x4a, 0x46, 0x49, 0x46, 0x00,
    0x01, 0x01, 0x01,
    0x00, 0x60, 0x00, 0x60, // 96 DPI
    0x00, 0x00
  ])
  const sof0 = Buffer.alloc(13)
  sof0[0] = 0xff
  sof0[1] = 0xc0
  sof0.writeUInt16BE(11, 2)
  sof0[4] = 8
  sof0.writeUInt16BE(height, 5)
  sof0.writeUInt16BE(width, 7)
  sof0[9] = 1
  sof0[10] = 1
  sof0[11] = 0x11
  sof0[12] = 0
  const eoi = Buffer.from([0xff, 0xd9])
  return Buffer.concat([soi, app0, sof0, eoi])
}

function styleBlock(stylesXml: string, styleId: string): string {
  const re = new RegExp(`<w:style\\b[^>]*w:styleId="${styleId}"[^>]*>.*?</w:style>`, 's')
  const m = re.exec(stylesXml)
  if (!m) {
    throw new Error(`Missing style ${styleId}`)
  }
  return m[0]
}

describe('Word (.docx) layout frontmatter options', () => {
  it('stays byte-for-byte identical to legacy output when no settings block is present and ignores body --- rules', () => {
    const now = new Date('2026-12-29T00:00:00Z')
    const sample = '# 周报\n\n第一段正文。\n\n---\n\n第二段正文。\n\n| 项目 | 金额 |\n| --- | ---: |\n| 云费 | 1200 |'
    const first = buildDocxFromMarkdown(sample, { now })
    const second = buildDocxFromMarkdown(sample, { now })
    expect(first.bytes.equals(second.bytes)).toBe(true)
    expect(first.layout.hasSettings).toBe(false)

    const part = readOfficeParts(first.bytes)
    expect(part('word/styles.xml')).toBe(DOCX_STYLES_XML)
    expect(part('word/settings.xml')).toBe(DOCX_SETTINGS_XML)
    expect(part('word/document.xml')).toContain(
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>'
    )
    expect(part('[Content_Types].xml')).not.toContain('header1')
    expect(part('[Content_Types].xml')).not.toContain('footer1')
    expect(part('[Content_Types].xml')).not.toContain('Extension="png"')
    expect(part('word/document.xml')).toContain('<w:bottom w:val="single"')

    // Leading --- blocks that are NOT valid key:value settings must be kept as ordinary Markdown rules.
    for (const nonFrontmatter of [
      '---\n这是一段普通说明。\n---\n正文',
      '---\n\nfont_size: 12\n---\n正文',
      '---\nhttps://example.com/a\n---\n正文',
      '---\nfont_size: 12\n# 缺少结束分隔线',
      '---\n---\n正文'
    ]) {
      const built = buildDocxFromMarkdown(nonFrontmatter, { now })
      expect(built.layout.hasSettings, nonFrontmatter).toBe(false)
      expect(readOfficeParts(built.bytes)('word/styles.xml')).toBe(DOCX_STYLES_XML)
    }
  })

  it('applies font_size only to body paragraphs and scales table text slightly smaller while preserving headings/lists/code', () => {
    const md = '---\nfont_size: 14\n---\n# 标题\n\n正文段落。\n\n- 列表项\n\n```\ncode()\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |'
    const part = readOfficeParts(buildDocxFromMarkdown(md).bytes)
    const styles = part('word/styles.xml')
    expect(styles).toContain('<w:rPrDefault><w:rPr>')
    expect(styles).toMatch(/<w:rPrDefault>.*?<w:sz w:val="28"\/><w:szCs w:val="28"\/>/)
    // Table text is 1pt smaller (13pt = 26 half-pt).
    expect(styleBlock(styles, 'TableText')).toContain('<w:sz w:val="26"/><w:szCs w:val="26"/>')
    // Headings, lists, and code keep their own sizes.
    expect(styleBlock(styles, 'Heading1')).toContain('<w:sz w:val="36"/>')
    expect(styleBlock(styles, 'ListParagraph')).toContain('<w:sz w:val="22"/>')
    expect(styleBlock(styles, 'CodeBlock')).toContain('<w:sz w:val="19"/>')

    // Small font_size (8pt) clamps TableText at 8pt (16 half-pt).
    const smallStyles = readOfficeParts(buildDocxFromMarkdown('---\nfont_size: 8\n---\n正文').bytes)(
      'word/styles.xml'
    )
    expect(styleBlock(smallStyles, 'TableText')).toContain('<w:sz w:val="16"/>')
  })

  it('applies line_spacing only to body paragraphs', () => {
    const built = buildDocxFromMarkdown('---\nline_spacing: 1.5\n---\n# 标题\n\n正文段落。')
    const styles = readOfficeParts(built.bytes)('word/styles.xml')
    expect(styles).toContain('<w:spacing w:after="120" w:line="360" w:lineRule="auto"/>')
    expect(styleBlock(styles, 'Heading1')).toContain('w:line="300" w:lineRule="auto"')
    expect(styleBlock(styles, 'ListParagraph')).toContain('w:line="300" w:lineRule="auto"')
    expect(styleBlock(styles, 'TableText')).toContain('w:line="264" w:lineRule="auto"')
    expect(styleBlock(styles, 'CodeBlock')).toContain('w:line="260" w:lineRule="auto"')
    expect(analyzeDocxBytes(built.bytes).layout.lineSpacingLabel).toBe('1.5x line spacing')
  })

  it('applies space_after (including 0pt) only to body paragraphs', () => {
    const zero = buildDocxFromMarkdown('---\nspace_after: 0\n---\n第一段。\n\n第二段。')
    const zeroStyles = readOfficeParts(zero.bytes)('word/styles.xml')
    expect(zeroStyles).toContain('<w:spacing w:after="0" w:line="300" w:lineRule="auto"/>')
    expect(styleBlock(zeroStyles, 'ListParagraph')).toContain('w:after="60"')
    expect(styleBlock(zeroStyles, 'TableText')).toContain('w:after="40"')
    expect(analyzeDocxBytes(zero.bytes).layout.spaceAfterPt).toBe(0)

    const twelve = buildDocxFromMarkdown('---\nspace_after: 12\n---\n第一段。')
    expect(readOfficeParts(twelve.bytes)('word/styles.xml')).toContain('w:after="240"')
    expect(analyzeDocxBytes(twelve.bytes).layout.spaceAfterPt).toBe(12)
  })

  it('applies first_line_indent in characters to body only and resets it on headings, lists, tables, code, quotes, and rules', () => {
    const md =
      '---\nfont_size: 12\nfirst_line_indent: 2\n---\n# 标题\n\n正文段落。\n\n---\n\n> 引用\n\n- 列表\n\n```\ncode\n```'
    const built = buildDocxFromMarkdown(md, { title: '文档总标题' })
    const part = readOfficeParts(built.bytes)
    const styles = part('word/styles.xml')
    expect(styleBlock(styles, 'Normal')).toContain('<w:ind w:firstLine="480" w:firstLineChars="200"/>')
    for (const id of ['Heading1', 'Title', 'ListParagraph', 'Quote', 'CodeBlock', 'TableText']) {
      expect(styleBlock(styles, id), id).toContain('w:firstLine="0" w:firstLineChars="0"')
    }
    expect(part('word/document.xml')).toContain(
      '<w:bottom w:val="single" w:sz="6" w:space="1" w:color="CBD5E1"/></w:pBdr><w:spacing w:before="60" w:after="180" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0" w:firstLineChars="0"/>'
    )
    expect(analyzeDocxBytes(built.bytes).layout.firstLineIndentChars).toBe(2)
  })

  it('applies body align (left/center/right/justify) and heading_align (left/center) independently', () => {
    const justified = buildDocxFromMarkdown('---\nalign: justify\n---\n# 标题\n\n正文。')
    const justStyles = readOfficeParts(justified.bytes)('word/styles.xml')
    expect(styleBlock(justStyles, 'Normal')).toContain('<w:jc w:val="both"/>')
    expect(styleBlock(justStyles, 'Heading1')).toContain('<w:jc w:val="left"/>')
    expect(styleBlock(justStyles, 'ListParagraph')).toContain('<w:jc w:val="left"/>')
    expect(analyzeDocxBytes(justified.bytes).layout.align).toBe('justify')

    const centeredHeadings = buildDocxFromMarkdown('---\nheading_align: center\nalign: right\n---\n# 居中标题\n\n右对齐正文。')
    const chStyles = readOfficeParts(centeredHeadings.bytes)('word/styles.xml')
    expect(styleBlock(chStyles, 'Normal')).toContain('<w:jc w:val="right"/>')
    expect(styleBlock(chStyles, 'Heading1')).toContain('<w:jc w:val="center"/>')
    expect(styleBlock(chStyles, 'Heading2')).toContain('<w:jc w:val="center"/>')
    const metrics = analyzeDocxBytes(centeredHeadings.bytes)
    expect(metrics.layout.align).toBe('right')
    expect(metrics.layout.headingAlign).toBe('center')
  })

  it('applies margins in cm and adapts header/footer distance for small margins', () => {
    const m25 = buildDocxFromMarkdown('---\nmargins: 2.5\n---\n正文。')
    expect(readOfficeParts(m25.bytes)('word/document.xml')).toContain(
      '<w:pgMar w:top="1417" w:right="1417" w:bottom="1417" w:left="1417" w:header="708" w:footer="708" w:gutter="0"/>'
    )
    expect(analyzeDocxBytes(m25.bytes).layout.marginCm).toBe(2.5)

    const narrow = buildDocxFromMarkdown('---\nmargins: 0.8\n---\n正文。')
    expect(readOfficeParts(narrow.bytes)('word/document.xml')).toContain('w:top="454"')
    expect(readOfficeParts(narrow.bytes)('word/document.xml')).toContain('w:header="227"')
  })

  it('applies page size and landscape orientation and scales tables to fit page width', () => {
    const landscape = buildDocxFromMarkdown(
      '---\npage: A4 landscape\n---\n| C1 | C2 | C3 | C4 |\n| --- | --- | --- | --- |\n| a | b | c | d |'
    )
    const lXml = readOfficeParts(landscape.bytes)('word/document.xml')
    expect(lXml).toContain('<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>')
    // Landscape content width = 16838 - 2880 = 13958.
    expect(lXml).toContain('<w:tblW w:w="13958" w:type="dxa"/>')
    expect(analyzeDocxBytes(landscape.bytes).layout.paperName).toBe('A4 landscape')

    const letter = buildDocxFromMarkdown('---\npage: Letter portrait\n---\nHello.')
    expect(readOfficeParts(letter.bytes)('word/document.xml')).toContain(
      '<w:pgSz w:w="12240" w:h="15840"/>'
    )
    expect(analyzeDocxBytes(letter.bytes).layout.paperName).toBe('Letter')

    const letterLand = buildDocxFromMarkdown('---\npage: Letter landscape\n---\nHello.')
    expect(readOfficeParts(letterLand.bytes)('word/document.xml')).toContain(
      '<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>'
    )
    expect(analyzeDocxBytes(letterLand.bytes).layout.paperName).toBe('Letter landscape')
  })

  it('escapes XML special characters (& < >) in header and footer and reads them back cleanly', () => {
    const md = '---\nheader: 研发 & 运维 <内部> "机密"\nfooter: A < B & C > D\n---\n正文内容。'
    const built = buildDocxFromMarkdown(md)
    const part = readOfficeParts(built.bytes)
    const hdr = part('word/header1.xml')
    const ftr = part('word/footer1.xml')
    expect(hdr).toContain('研发 &amp; 运维 &lt;内部&gt; &quot;机密&quot;')
    expect(ftr).toContain('A &lt; B &amp; C &gt; D')
    expect(part('word/document.xml')).toMatch(
      /<w:sectPr><w:headerReference w:type="default" r:id="rIdHeader1"\/><w:footerReference w:type="default" r:id="rIdFooter1"\/><w:pgSz/
    )
    const read = extractDocxGroundingSource(built.bytes, 'hf.docx')
    expect(read.documentMap).toContain('header "研发 & 运维 <内部> "机密""')
    expect(read.documentMap).toContain('footer "A < B & C > D"')
  })

  it('renders centered Chinese or English page numbers with PAGE/NUMPAGES fields and combines cleanly with footer', () => {
    const zh = buildDocxFromMarkdown('---\nfooter: 杭州文三路 88 号\npage_numbers: true\n---\n这是一份中文总结报告。')
    const zhPart = readOfficeParts(zh.bytes)
    const zhFtr = zhPart('word/footer1.xml')
    expect(zhFtr).toContain('杭州文三路 88 号')
    expect(zhFtr).toContain('第 ')
    expect(zhFtr).toContain(' PAGE ')
    expect(zhFtr).toContain(' 页 / 共 ')
    expect(zhFtr).toContain(' NUMPAGES ')
    expect(zhFtr).toContain(' 页')
    expect(zhFtr).toContain('<w:jc w:val="center"/>')
    // Word counts the pages of a footer by itself; this switch would make it ask the reader at every opening.
    expect(zhPart('word/settings.xml')).not.toContain('updateFields')
    const zhMetrics = analyzeDocxBytes(zh.bytes)
    expect(zhMetrics.layout.footerText).toBe('杭州文三路 88 号')
    expect(zhMetrics.layout.hasPageNumbers).toBe(true)

    const en = buildDocxFromMarkdown('---\npage_numbers: true\n---\nQuarterly operations summary for Q4.')
    const enFtr = readOfficeParts(en.bytes)('word/footer1.xml')
    expect(enFtr).toContain('Page ')
    expect(enFtr).toContain(' of ')
    expect(enFtr).toContain(' PAGE ')
    expect(enFtr).toContain(' NUMPAGES ')
    expect(enFtr).not.toContain('第 ')
    const enMetrics = analyzeDocxBytes(en.bytes)
    expect(enMetrics.layout.footerText).toBeUndefined()
    expect(enMetrics.layout.hasPageNumbers).toBe(true)
  })

  it('supports combining all layout options together, including CRLF and UTF-8 BOM', () => {
    const md =
      '\uFEFF---\r\n' +
      'font_size: 12\r\n' +
      'line_spacing: 1.5\r\n' +
      'space_after: 6\r\n' +
      'first_line_indent: 2\r\n' +
      'align: justify\r\n' +
      'heading_align: center\r\n' +
      'margins: 2.5\r\n' +
      'page: A4 portrait\r\n' +
      'header: 内部资料\r\n' +
      'footer: 杭州文三路 88 号\r\n' +
      'page_numbers: true\r\n' +
      '---\r\n' +
      '# 季度总结\r\n\r\n本季度整体营收稳步增长，核心门店达标率超过 95%。\r\n\r\n| 区域 | 销售额 |\r\n| --- | ---: |\r\n| 华东 | 1800 |\r\n'
    const built = buildDocxFromMarkdown(md)
    const part = readOfficeParts(built.bytes)
    expect(part('word/header1.xml')).toContain('内部资料')
    expect(part('word/footer1.xml')).toContain('杭州文三路 88 号')
    const parsed = extractDocxGroundingSource(built.bytes, 'combo.docx')
    const firstLine = parsed.documentMap!.split('\n')[0]!
    expect(firstLine).toContain('A4')
    expect(firstLine).toContain('margins 2.5cm')
    expect(firstLine).toContain('body 12pt')
    expect(firstLine).toContain('1.5x line spacing')
    expect(firstLine).toContain('space after 6pt')
    expect(firstLine).toContain('first-line indent 2 chars')
    expect(firstLine).toContain('align justify')
    expect(firstLine).toContain('headings center')
    expect(firstLine).toContain('header "内部资料"')
    expect(firstLine).toContain('footer "杭州文三路 88 号"')
    expect(firstLine).toContain('page numbers')
    expect(firstLine).toContain('0 images')
  })

  it('rejects unknown options, duplicate options, out-of-range numbers, and bad enum values with clear errors', () => {
    expect(() => buildDocxFromMarkdown('---\nfont_family: SimSun\n---\n正文')).toThrow(
      /Unknown Word layout option "font_family".*Supported options:.*font_size.*page_numbers/
    )
    expect(() => buildDocxFromMarkdown('---\nline-spacing: 1.5\n---\n正文')).toThrow(
      /Unknown Word layout option "line-spacing"/
    )
    expect(() => buildDocxFromMarkdown('---\nfont_size: 12\nfont_size: 14\n---\n正文')).toThrow(
      /listed more than once/
    )
    expect(() => buildDocxFromMarkdown('---\nfont_size: 4\n---\n正文')).toThrow(/8-36.*pt/)
    expect(() => buildDocxFromMarkdown('---\nfont_size: 12px\n---\n正文')).toThrow(/between 8 and 36/)
    expect(() => buildDocxFromMarkdown('---\nline_spacing: 4\n---\n正文')).toThrow(/1-3/)
    expect(() => buildDocxFromMarkdown('---\nspace_after: -2\n---\n正文')).toThrow(/0-72/)
    expect(() => buildDocxFromMarkdown('---\nfirst_line_indent: 9\n---\n正文')).toThrow(/0-8/)
    expect(() => buildDocxFromMarkdown('---\nmargins: 0.2\n---\n正文')).toThrow(/0\.5-6.*cm/)
    expect(() => buildDocxFromMarkdown('---\nmargins: 7\n---\n正文')).toThrow(/0\.5-6.*cm/)
    expect(() => buildDocxFromMarkdown('---\nalign: middle\n---\n正文')).toThrow(/left, center, right, justify/)
    expect(() => buildDocxFromMarkdown('---\nheading_align: right\n---\n正文')).toThrow(/left or center/)
    expect(() => buildDocxFromMarkdown('---\npage: A3 portrait\n---\n正文')).toThrow(/A4 or Letter/)
    expect(() => buildDocxFromMarkdown('---\npage_numbers: yes\n---\n正文')).toThrow(/true or false/)
    expect(() => buildDocxFromMarkdown('---\nheader:\n---\n正文')).toThrow(/cannot be empty/)
    expect(() => buildDocxFromMarkdown(`---\nfooter: ${'x'.repeat(201)}\n---\n正文`)).toThrow(/at most 200/)
  })

  it('keeps wide tables inside narrow margins without overflowing the page', () => {
    const cols = Array.from({ length: 12 }, (_, i) => `列${i + 1}`)
    const sep = cols.map(() => '---')
    const row = cols.map((_, i) => (i === 0 ? '非常长的说明文字测试列宽分配' : `${(i + 1) * 100}`))
    const md = `---\nmargins: 4\n---\n| ${cols.join(' | ')} |\n| ${sep.join(' | ')} |\n| ${row.join(' | ')} |`
    const xml = readOfficeParts(buildDocxFromMarkdown(md).bytes)('word/document.xml')
    // A4 width 11906 - 2 * round(4/2.54*1440 = 2268) = 7370.
    expect(xml).toContain('<w:tblW w:w="7370" w:type="dxa"/>')
    const gridCols = [...xml.matchAll(/<w:gridCol w:w="(\d+)"\/>/g)].map((m) => Number(m[1]))
    expect(gridCols).toHaveLength(12)
    expect(gridCols.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(7_370)
    // Wider content column gets more width than short columns.
    expect(gridCols[0]!).toBeGreaterThan(gridCols[1]!)
  })
})

describe('Word (.docx) images, sandbox enforcement, and create/read inspection', () => {
  it('embeds PNG/JPG from own folder, shared deliverables, and readable projects with scaling, centering, and captions', async () => {
    const home = makeDir()
    const shared = makeDir()
    const project = makeDir()
    mkdirSync(join(home, 'charts'), { recursive: true })
    // Wide PNG (1600x800 -> scales down to page width), small JPG (200x100 -> never upscaled), tall PNG (400x2400 -> clamped to page height).
    writeFileSync(join(home, 'charts', 'wide.png'), makePng(1600, 800))
    writeFileSync(join(shared, 'logo.jpg'), makeJpeg(200, 100))
    writeFileSync(join(project, 'tall.png'), makePng(400, 2400))

    const ctx = {
      launchDirectory: home,
      sessionId: 'docx-img-ok',
      writableAllowedDirs: [shared],
      readonlyAllowedDirs: [project],
      actsForOwner: true
    }
    const md = [
      '---',
      'font_size: 12',
      'line_spacing: 1.5',
      'space_after: 6',
      'margins: 2.5',
      'header: 运营简报',
      'page_numbers: true',
      '---',
      '# 门店巡检',
      '',
      '![季度销售走势](charts/wide.png)',
      '',
      `![](${join(shared, 'logo.jpg')})`,
      '',
      `![重复引用小图](${join(shared, 'logo.jpg')})`,
      '',
      `![长图表](${join(project, 'tall.png')})`
    ].join('\n')

    const created = await executeDirectSandboxedTool('create_document', { path: 'report.docx', markdown: md }, ctx)
    expect(created.isError).toBe(false)
    expect(created.text).toContain('4 images')
    expect(created.text).toContain('Layout: A4, margins 2.5cm, body 12pt, 1.5x line spacing, space after 6pt')
    expect(created.text).toContain('estimated')

    const bytes = readFileSync(join(home, 'report.docx'))
    const part = readOfficeParts(bytes)
    const zip = openOoxmlZipArchive(bytes, 'report.docx')
    // Duplicate logo.jpg is deduplicated to 3 media files while appearing 4 times in the document.
    const mediaFiles = zip.listEntries().filter((e) => e.startsWith('word/media/'))
    expect(mediaFiles).toHaveLength(3)
    expect(part('[Content_Types].xml')).toContain('Extension="png" ContentType="image/png"')
    expect(part('[Content_Types].xml')).toContain('Extension="jpeg" ContentType="image/jpeg"')

    const docXml = part('word/document.xml')
    const extents = [...docXml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/g)].map((m) => [
      Number(m[1]),
      Number(m[2])
    ])
    expect(extents).toHaveLength(4)
    // Content width for A4 with 2.5cm margins = (11906 - 2*1417) * 635 = 5,760,720 EMU.
    expect(extents[0]![0]).toBe(5_760_720)
    expect(extents[0]![1]).toBe(2_880_360)
    // Small 200x100 @ 96 DPI stays exact natural size (no upscaling).
    expect(extents[1]).toEqual([200 * 9_525, 100 * 9_525])
    expect(extents[2]).toEqual([200 * 9_525, 100 * 9_525])
    // Tall 400x2400 is scaled down proportionally so height stays <= 85% of page content height.
    expect(extents[3]![1]).toBeLessThanOrEqual(Math.floor((16_838 - 2 * 1_417) * 635 * 0.85))
    expect(extents[3]![0]).toBeLessThan(400 * 9_525)

    // Captions appear only when alt text is non-empty (3 of the 4 images have alt text).
    expect(docXml.match(/<w:pStyle w:val="Caption"\/>/g)).toHaveLength(3)
    expect(docXml).toContain('季度销售走势')
    expect(docXml).toContain('长图表')

    // read_file line 1 shows body font size, line spacing, space after, margins, header/footer, and image count.
    const read = await execDirectReadFile({ path: 'report.docx' }, ctx)
    expect(read.isError).toBe(false)
    const firstLine = read.text.split('\n')[0]!
    expect(firstLine).toContain('[Document Map · DOCX] report.docx')
    expect(firstLine).toContain('body 12pt')
    expect(firstLine).toContain('1.5x line spacing')
    expect(firstLine).toContain('space after 6pt')
    expect(firstLine).toContain('margins 2.5cm')
    expect(firstLine).toContain('header "运营简报"')
    expect(firstLine).toContain('page numbers')
    expect(firstLine).toContain('4 images')
  })

  it('blocks outside paths, symlinks, secret files, missing files, web URLs, bad formats, and oversized images without writing partial output', async () => {
    const home = makeDir()
    const outside = makeDir()
    writeFileSync(join(outside, 'secret-pic.png'), makePng(100, 100))
    symlinkSync(join(outside, 'secret-pic.png'), join(home, 'link.png'))
    writeFileSync(join(home, '.env'), makePng(100, 100))
    writeFileSync(join(home, 'fake.png'), 'not a real png')
    writeFileSync(join(home, 'huge.png'), makePng(10, 10, 8 * 1024 * 1024 + 4_096))
    writeFileSync(join(home, 'big1.png'), makePng(10, 10, 5_000_000))
    writeFileSync(join(home, 'big2.png'), makePng(10, 10, 5_000_000))
    writeFileSync(join(home, 'keep.docx'), 'existing-docx-bytes')

    const ctx = { launchDirectory: home, sessionId: 'docx-img-deny', actsForOwner: true }
    const cases: [string, RegExp][] = [
      [`![x](${join(outside, 'secret-pic.png')})`, /escapes workspace|allowed folders/i],
      ['![x](../outside.png)', /escapes workspace|allowed folders/i],
      ['![x](link.png)', /symbolic link|escapes workspace/i],
      ['![x](.env)', /sensitive credential/i],
      ['![x](does-not-exist.png)', /was not found/i],
      ['![x](https://example.com/chart.png)', /Remote images are not downloaded.*local PNG or JPG/i],
      ['![x](data:image/png;base64,AAAA)', /Remote images are not downloaded/i],
      ['![x](fake.png)', /not a supported PNG or JPG/i],
      ['![x](huge.png)', /8 MB per-image limit/i],
      ['![a](big1.png)\n\n![b](big2.png)', /9 MB total image limit/i]
    ]

    for (const [markdown, pattern] of cases) {
      const out = await executeDirectSandboxedTool(
        'create_document',
        { path: 'should-not-exist.docx', markdown },
        ctx
      )
      expect(out.isError, markdown).toBe(true)
      expect(out.text, markdown).toMatch(pattern)
      expect(existsSync(join(home, 'should-not-exist.docx')), markdown).toBe(false)
    }

    // Existing file stays untouched on image error.
    const failedOverwrite = await executeDirectSandboxedTool(
      'create_document',
      { path: 'keep.docx', markdown: '![x](does-not-exist.png)' },
      ctx
    )
    expect(failedOverwrite.isError).toBe(true)
    expect(readFileSync(join(home, 'keep.docx'), 'utf8')).toBe('existing-docx-bytes')
  })

  it('preserves exact wording on layout-only rewrite and shows fill percentage on half-page summary', async () => {
    const home = makeDir()
    const ctx = { launchDirectory: home, sessionId: 'docx-rewrite' }
    const body = [
      '# 本周运营半页总结',
      '',
      '本周华东区整体客流环比上升 12%，日均成交额稳定在预期区间内，重点商品缺货率已降至 1.8%。',
      '',
      '下周将推进春季新品陈列切换与冷链巡检复查，确保所有门店按计划上线。'
    ].join('\n')

    const v1 = await executeDirectSandboxedTool('create_document', { path: 'summary.docx', markdown: body }, ctx)
    expect(v1.isError).toBe(false)
    expect(v1.text).toMatch(/~\d+% of 1 page/)
    const text1 = extractDocxGroundingSource(readFileSync(join(home, 'summary.docx'))).text

    const v2 = await executeDirectSandboxedTool(
      'create_document',
      { path: 'summary.docx', markdown: `---\nline_spacing: 1.5\nspace_after: 6\n---\n${body}` },
      ctx
    )
    expect(v2.isError).toBe(false)
    expect(v2.text).toContain('Replaced the Word document summary.docx')
    expect(v2.text).toContain('1.5x line spacing')
    expect(v2.text).toContain('space after 6pt')
    expect(v2.text).toMatch(/~\d+% of 1 page/)
    const text2 = extractDocxGroundingSource(readFileSync(join(home, 'summary.docx'))).text
    expect(text2).toBe(text1)

    const read = await execDirectReadFile({ path: 'summary.docx' }, ctx)
    expect(read.text.split('\n')[0]).toContain('1.5x line spacing')
    expect(read.text.split('\n')[0]).toContain('space after 6pt')
  })

  it('documents layout settings example and layout-only rewrite guidance in tool def, compact catalog, and CLI help', () => {
    const docTool = PELAGO_DIRECT_OFFICE_TOOLS.find((t) => t.name === 'create_document')!
    const compact = buildCompactIrTool(docTool)
    const cliHelp = formatHelp(COMMAND_SPECS, ['bot', 'doc', 'write'])

    for (const [label, text] of [
      ['tool def', docTool.description ?? ''],
      ['compact catalog', compact.description ?? ''],
      ['bot doc write --help', cliHelp]
    ] as const) {
      expect(text, label).toContain('line_spacing: 1.5')
      expect(text, label).toContain('space_after: 6')
      expect(text, label).toMatch(/change only layout/i)
    }

    // Sanity check JPEG parser directly on progressive SOF2 too.
    const progJpeg = makeJpeg(320, 240)
    progJpeg[21] = 0xc2
    expect(parseDocxImageAsset(progJpeg, 'prog.jpg')).toMatchObject({
      mime: 'image/jpeg',
      widthPx: 320,
      heightPx: 240
    })
  })
})
