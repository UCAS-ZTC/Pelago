import { describe, expect, it } from 'vitest'
import { extractDocxGroundingSource } from '../pelago-grounding/pelago-ooxml-source-parser'
import { readOfficeParts } from './office-test-package'
import { buildDocxFromMarkdown } from './pelago-docx-writer'

function documentXml(markdown: string, title?: string): string {
  return readOfficeParts(buildDocxFromMarkdown(markdown, { title }).bytes)('word/document.xml')
}

function paragraphs(xml: string): string[] {
  return xml.match(/<w:p>.*?<\/w:p>/gs) ?? []
}

function paragraphWith(xml: string, text: string): string {
  const found = paragraphs(xml).find((paragraph) => paragraph.includes(text))
  if (!found) {
    throw new Error(`No paragraph with ${text}`)
  }
  return found
}

describe('buildDocxFromMarkdown', () => {
  it('uses real heading styles, A4 and a Chinese font', () => {
    const part = readOfficeParts(
      buildDocxFromMarkdown('# 一\n\n## 二\n\n### 三\n\n#### 四\n\n##### 五\n\n正文').bytes
    )
    const xml = part('word/document.xml')
    for (const [text, level] of [
      ['一', 1],
      ['二', 2],
      ['三', 3],
      ['四', 4],
      ['五', 4]
    ] as const) {
      expect(paragraphWith(xml, text)).toContain(`<w:pStyle w:val="Heading${level}"/>`)
    }
    expect(xml).toContain('<w:pgSz w:w="11906" w:h="16838"/>')
    const styles = part('word/styles.xml')
    expect(styles).toContain('w:eastAsia="Microsoft YaHei"')
    expect(styles).toContain('<w:name w:val="heading 1"/>')
    expect(styles).toContain('<w:outlineLvl w:val="0"/>')
    expect(part('word/_rels/document.xml.rels')).toContain('Target="numbering.xml"')
  })

  it('writes bold, italic and code, also next to Chinese punctuation', () => {
    const xml = documentXml('**重点：**请看 *slanted* 和 `a  b`，3~5 天，10~20 元。')
    expect(xml).toMatch(/<w:b\/><w:bCs\/><\/w:rPr><w:t xml:space="preserve">重点：<\/w:t>/)
    expect(xml).toMatch(/<w:i\/><w:iCs\/><\/w:rPr><w:t xml:space="preserve">slanted</)
    expect(xml).toMatch(/<w:rStyle w:val="InlineCode"\/><\/w:rPr><w:t xml:space="preserve">a {2}b</)
    expect(xml).toContain('3~5 天，10~20 元。')
    expect(xml).not.toContain('<w:strike/>')
  })

  it('numbers every list from its own start and nests with real Word levels', () => {
    const part = readOfficeParts(
      buildDocxFromMarkdown(
        '1. one\n2. two\n   1. inner\n   - dot\n\ntext\n\n1. again\n\nmore\n\n3. third'
      ).bytes
    )
    const xml = part('word/document.xml')
    const place = (text: string): string =>
      /<w:ilvl w:val="(\d)"\/><w:numId w:val="(\d+)"\/>/
        .exec(paragraphWith(xml, `>${text}<`))!
        .slice(1)
        .join(':')
    expect(place('one')).toBe(place('two'))
    expect(place('inner').startsWith('1:')).toBe(true)
    expect(place('dot')).toBe('1:1')
    expect(new Set([place('one'), place('inner'), place('again'), place('third')]).size).toBe(4)
    const numbering = part('word/numbering.xml')
    const start = (text: string): string => {
      const [level, id] = place(text).split(':')
      return new RegExp(
        `<w:num w:numId="${id}">.*?<w:lvlOverride w:ilvl="${level}"><w:startOverride w:val="(\\d+)"/>`
      ).exec(numbering)![1]!
    }
    expect([start('one'), start('inner'), start('again'), start('third')]).toEqual([
      '1',
      '1',
      '1',
      '3'
    ])
  })

  it('shows task items as boxes', () => {
    const xml = documentXml('- [ ] 关窗\n- [x] 锁门')
    expect(paragraphWith(xml, '关窗')).toContain('\u2610')
    expect(paragraphWith(xml, '锁门')).toContain('\u2611')
    expect(paragraphWith(xml, '锁门')).toContain('<w14:checked w14:val="1"/>')
    expect(xml).not.toContain('<w:numPr>')
  })

  it('repeats the header row of a table and pads short rows', () => {
    const xml = documentXml('| 店铺 | 销售额 |\n| --- | ---: |\n| 东店 | 1200 |\n| 西店 |')
    expect(xml.match(/<w:tblHeader\/>/g)).toHaveLength(1)
    expect(xml.match(/<w:tr>/g)).toHaveLength(3)
    expect(xml.match(/<w:tc>/g)).toHaveLength(6)
    expect(paragraphWith(xml, '1200')).toContain('<w:jc w:val="right"/>')
    expect(paragraphWith(xml, '店铺')).toContain('<w:b/>')
    expect(xml).toContain('</w:tbl><w:p>')
  })

  it('links only to http, https and mailto', () => {
    const written = buildDocxFromMarkdown(
      '[site](https://example.com/a?b=1&c=2) [mail](mailto:a@example.com) [bad](javascript:alert(1)) [file](file:///C:/x) [here](notes.md)'
    )
    const part = readOfficeParts(written.bytes)
    const rels = part('word/_rels/document.xml.rels')
    expect(rels).toContain('Target="https://example.com/a?b=1&amp;c=2" TargetMode="External"')
    expect(rels).toContain('Target="mailto:a@example.com"')
    expect(rels).not.toMatch(/javascript|file:|notes\.md/)
    expect(part('word/document.xml')).toContain('bad')
    expect(part('word/document.xml').match(/<w:hyperlink /g)).toHaveLength(2)
    expect(written.unusableLinks).toBe(3)
  })

  it('breaks pages and draws rules', () => {
    const xml = documentXml(
      'one\n\n<!-- pagebreak -->\n\ntwo\n\n---\n\nthree\n\n\\pagebreak\n\nfour'
    )
    expect(paragraphWith(xml, 'two')).toContain('<w:pageBreakBefore/>')
    expect(paragraphWith(xml, 'four')).toContain('<w:pageBreakBefore/>')
    expect(paragraphWith(xml, 'three')).not.toContain('<w:pageBreakBefore/>')
    expect(xml).toContain('<w:bottom w:val="single"')
    expect(xml).not.toContain('pagebreak')
  })

  it('keeps code, quotes, line breaks and unknown tags as text', () => {
    const xml = documentXml(
      '```\nif (a < b) {\n\tgo()\n}\n```\n\n> 引用\n\n甲方\n乙方<br>丙方\n\nDear <name>, <b>hi</b>'
    )
    expect(xml).toContain('if (a &lt; b) {</w:t><w:br/><w:tab/>')
    expect(paragraphWith(xml, '引用')).toContain('<w:pStyle w:val="Quote"/>')
    expect(paragraphWith(xml, '甲方')).toMatch(/甲方<\/w:t><w:br\/>.*乙方.*<w:br\/>.*丙方/s)
    expect(xml).toContain('&lt;name&gt;')
    expect(xml).not.toContain('&lt;b&gt;')
  })

  it('drops characters XML does not allow', () => {
    const xml = documentXml('a\u0001b\u000bc\uffffd & "q" \u{1f600}')
    expect(xml).toContain('abcd &amp; &quot;q&quot; \u{1f600}')
  })

  it('shows a title once', () => {
    expect(documentXml('# 清单\n\nx', '清单')).not.toContain('w:val="Title"')
    const part = readOfficeParts(buildDocxFromMarkdown('x', { title: '每日 & 清单' }).bytes)
    expect(part('word/document.xml')).toContain('w:val="Title"')
    expect(part('docProps/core.xml')).toContain('<dc:title>每日 &amp; 清单</dc:title>')
  })

  it('makes a valid file from nothing much', () => {
    expect(documentXml('<!-- note -->')).toContain('<w:p/>')
  })

  it('refuses what does not fit', () => {
    expect(() => buildDocxFromMarkdown('x'.repeat(200_001))).toThrow(/Split it/)
    const wide = Array.from({ length: 64 }, () => 'a').join('|')
    expect(() => buildDocxFromMarkdown(`|${wide}|\n|${wide.replaceAll('a', '-')}|`)).toThrow(
      /64 columns/
    )
  })

  it('can be read back by Pelago', () => {
    const { bytes } = buildDocxFromMarkdown(
      '# 开店检查\n\n- [ ] 开灯\n- 收银机\n\n| 项目 | 人 |\n| --- | --- |\n| 地面 | 小王 |\n\n## 晚上\n\n见 [说明](https://example.com)'
    )
    const read = extractDocxGroundingSource(bytes, 'x.docx')
    expect(read.text).toBe('开店检查\n\u2610\t开灯\n收银机\n项目\t人\n地面\t小王\n晚上\n见 说明')
    expect(read.documentMap).toContain('晚上')
  })
})
