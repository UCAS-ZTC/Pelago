// Third-party/handcrafted Word (.docx) tests: fragmented runs, proofErr/bookmarks, w:ins/w:del,
// w:sdt, textboxes, nested tables, two sections, existing headers, direct formatting, and byte-exact preservation.
import { crc32, deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import { extractDocxGroundingSource } from '../pelago-grounding/pelago-ooxml-source-parser'
import { buildOoxmlZipBuffer } from '../pelago-presentations/pelago-ooxml-zip-writer'
import { readOfficeParts } from './office-test-package'
import { editDocxBytes, parseEditDocumentChanges } from './pelago-docx-editor'

function makePng(width: number, height: number): Buffer {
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
  ihdr[8] = 8
  ihdr[9] = 2
  const raw = Buffer.alloc(4 * (1 + 4 * 3))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ])
}

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing'
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main'
const PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture'
const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006'
const WPS = 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape'

/** Builds a realistic third-party Word/WPS .docx with every nasty XML construct in one fixture. */
function buildThirdPartyDocx(options: { headerHasImage?: boolean } = {}): Buffer {
  const png1 = makePng(600, 300)
  const logoPng = makePng(200, 80)

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<w:styles xmlns:w="${W}">` +
    `<w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr></w:rPrDefault>` +
    `<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="360" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="a"><w:name w:val="Normal"/><w:pPr><w:spacing w:line="360" w:lineRule="auto"/></w:pPr><w:rPr><w:sz w:val="24"/></w:rPr></w:style>` +
    `<w:style w:type="paragraph" w:styleId="1"><w:name w:val="heading 1"/><w:basedOn w:val="a"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>` +
    `<w:style w:type="character" w:styleId="BadgeText"><w:name w:val="Badge Text"/><w:rPr><w:sz w:val="18"/></w:rPr></w:style>` +
    `</w:styles>`

  const header1Xml = options.headerHasImage
    ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr xmlns:w="${W}" xmlns:r="${R}"><w:p><w:r><w:drawing><wp:inline xmlns:wp="${WP}"><wp:extent cx="900000" cy="360000"/><wp:docPr id="90" name="logo.png" descr="公司标志"/><a:graphic xmlns:a="${A}"><a:graphicData uri="${PIC}"><pic:pic xmlns:pic="${PIC}"><pic:nvPicPr><pic:cNvPr id="90" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdHdrImg"/></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="900000" cy="360000"/></a:xfrm></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r><w:r><w:t>旧页眉公司名</w:t></w:r></w:p></w:hdr>`
    : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:hdr xmlns:w="${W}" xmlns:r="${R}"><w:p><w:r><w:t>旧页眉</w:t></w:r><w:r><w:t>公司名</w:t></w:r></w:p></w:hdr>`

  const docXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:mc="${MC}" xmlns:wp="${WP}" xmlns:a="${A}" xmlns:pic="${PIC}" xmlns:wps="${WPS}" mc:Ignorable="wps">` +
    `<w:body>` +
    // 1. Localized heading 1 (styleId="1")
    `<w:p><w:pPr><w:pStyle w:val="1"/></w:pPr><w:r><w:t>一、季度合作总结</w:t></w:r></w:p>` +
    // 2. Fragmented runs with w:proofErr + w:bookmarkStart/End interleaved + direct formatting (14pt, 2x line spacing)
    `<w:p><w:pPr><w:spacing w:line="480" w:lineRule="auto" w:after="240"/></w:pPr>` +
    `<w:r><w:rPr><w:color w:val="B91C1C"/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr><w:t>合</w:t></w:r>` +
    `<w:bookmarkStart w:id="0" w:name="bm_partner"/><w:proofErr w:type="spellStart"/>` +
    `<w:r><w:rPr><w:i/><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr><w:t>伙人</w:t></w:r>` +
    `<w:proofErr w:type="spellEnd"/><w:bookmarkEnd w:id="0"/>` +
    `<w:r><w:rPr><w:sz w:val="28"/><w:szCs w:val="28"/></w:rPr><w:t>季度回款良好。</w:t></w:r>` +
    `<w:r><w:rPr><w:rStyle w:val="BadgeText"/></w:rPr><w:t>VIP</w:t></w:r></w:p>` +
    // 3. Tracked changes: w:del (must NOT match) + w:ins (MUST match)
    `<w:p><w:r><w:t>审批结论：</w:t></w:r>` +
    `<w:del w:id="10" w:author="Boss"><w:r><w:delText>暂缓推进</w:delText></w:r></w:del>` +
    `<w:ins w:id="11" w:author="Boss"><w:r><w:t>按期落地</w:t></w:r></w:ins></w:p>` +
    // 4. Block content control w:sdt + inline w:sdt
    `<w:sdt><w:sdtPr><w:alias w:val="SummaryBox"/></w:sdtPr><w:sdtContent>` +
    `<w:p><w:r><w:t>控件前缀：</w:t></w:r><w:sdt><w:sdtPr><w:tag w:val="k1"/></w:sdtPr><w:sdtContent><w:r><w:t>旧控件值</w:t></w:r></w:sdtContent></w:sdt></w:p>` +
    `</w:sdtContent></w:sdt>` +
    // 5. Textbox wrapped in mc:AlternateContent (Choice + Fallback — Fallback must NOT double-match!)
    `<w:p><w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor><wp:extent cx="1800000" cy="600000"/><wp:docPr id="5" name="TextBox 1"/><a:graphic><a:graphicData uri="${WPS}"><wps:wsp><wps:txbx><w:txbxContent>` +
    `<w:p><w:r><w:t>文本框旧注记</w:t></w:r></w:p>` +
    `</w:txbxContent></wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice>` +
    `<mc:Fallback><w:pict><v:shape xmlns:v="urn:schemas-microsoft-com:vml"><v:textbox><w:txbxContent><w:p><w:r><w:t>文本框旧注记</w:t></w:r></w:p></w:txbxContent></v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>` +
    // 6. Nested table
    `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/></w:tblPr><w:tblGrid><w:gridCol w:w="4500"/><w:gridCol w:w="4500"/></w:tblGrid>` +
    `<w:tr><w:tc><w:p><w:r><w:t>外层保留行</w:t></w:r></w:p></w:tc><w:tc>` +
    `<w:tbl><w:tblGrid><w:gridCol w:w="4000"/></w:tblGrid>` +
    `<w:tr><w:tc><w:p><w:r><w:t>嵌套保留格</w:t></w:r></w:p></w:tc></w:tr>` +
    `<w:tr><w:tc><w:p><w:r><w:t>嵌套待删行</w:t></w:r></w:p></w:tc></w:tr>` +
    `</w:tbl><w:p/></w:tc></w:tr></w:tbl>` +
    // 7. Embedded picture #1
    `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="1800000" cy="900000"/><wp:docPr id="1" name="Picture 1" descr="巡检现场图"/>` +
    `<a:graphic><a:graphicData uri="${PIC}"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="Picture 1"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="rIdImg1"/></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1800000" cy="900000"/></a:xfrm></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>` +
    // 8. Section 1 ending paragraph with <w:pPr><w:sectPr> (header1 + titlePg)
    `<w:p><w:pPr><w:sectPr><w:headerReference w:type="default" r:id="rIdHdr1"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/><w:titlePg/></w:sectPr></w:pPr><w:r><w:t>第一节末尾待删段</w:t></w:r></w:p>` +
    // 9. Section 2 body paragraph + final body-level <w:sectPr>
    `<w:p><w:r><w:t>第二节正文内容</w:t></w:r></w:p>` +
    `<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>` +
    `</w:body></w:document>`

  const rels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rIdStyles" Type="${R}/styles" Target="styles.xml"/>` +
    `<Relationship Id="rIdHdr1" Type="${R}/header" Target="header1.xml"/>` +
    `<Relationship Id="rIdImg1" Type="${R}/image" Target="media/image1.png"/>` +
    `<Relationship Id="rIdTheme" Type="${R}/theme" Target="theme/theme1.xml"/>` +
    `<Relationship Id="rIdComments" Type="${R}/comments" Target="comments.xml"/>` +
    `</Relationships>`

  const hdrRels = options.headerHasImage
    ? [
        {
          path: 'word/_rels/header1.xml.rels',
          data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdHdrImg" Type="${R}/image" Target="media/logo.png"/></Relationships>`
        },
        { path: 'word/media/logo.png', data: logoPng, compress: false }
      ]
    : []

  const contentTypes =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    `<Default Extension="png" ContentType="image/png"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>` +
    `<Override PartName="/word/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>` +
    `<Override PartName="/word/comments.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"/>` +
    `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
    `<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>` +
    `</Types>`

  const rootRels =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`

  return buildOoxmlZipBuffer([
    { path: '[Content_Types].xml', data: contentTypes },
    { path: '_rels/.rels', data: rootRels },
    { path: 'docProps/core.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties"/>' },
    { path: 'docProps/app.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Properties><Application>Microsoft Office Word</Application><Pages>2</Pages></Properties>' },
    { path: 'word/document.xml', data: docXml },
    { path: 'word/_rels/document.xml.rels', data: rels },
    { path: 'word/styles.xml', data: stylesXml },
    { path: 'word/header1.xml', data: header1Xml },
    { path: 'word/theme/theme1.xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="CustomTheme"/>' },
    { path: 'word/comments.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:comments xmlns:w="${W}"><w:comment w:id="1" w:author="Owner"><w:p><w:r><w:t>请保持格式</w:t></w:r></w:p></w:comment></w:comments>` },
    { path: 'word/media/image1.png', data: png1, compress: false },
    ...hdrRels
  ])
}

describe('editDocxBytes on handcrafted third-party .docx fixtures', () => {
  it('handles fragmented runs, proofErr/bookmarks, w:ins/w:del, w:sdt, textboxes, nested tables, two sections, and preserves untouched parts byte-for-byte', () => {
    const orig = buildThirdPartyDocx()
    const origZip = openOoxmlZipArchive(orig, 'third-party.docx')
    const snapshotBytes = (path: string) => Buffer.from(origZip.readEntryBytes(path)!)

    // Deleted tracked text (w:del/w:delText) must NEVER be matched.
    expect(() =>
      editDocxBytes(orig, parseEditDocumentChanges([{ replace: '暂缓推进', with: '改不动' }]))
    ).toThrow(/could not find/i)

    const result = editDocxBytes(
      orig,
      parseEditDocumentChanges([
        // Cross-run replace across bookmarkStart + proofErr, inheriting first-char red color
        { replace: '合伙人季度', with: '核心**合伙人**本季' },
        // Tracked insertion w:ins
        { replace: '按期落地', with: '提前交付' },
        // Inline content control inside block content control
        { replace: '旧控件值', with: '新控件值' },
        // Textbox inside mc:Choice (must NOT be ambiguous with mc:Fallback)
        { replace: '文本框旧注记', with: '文本框新注记' },
        // Existing header cross-run replace
        { replace: '旧页眉公司名', with: '新页眉集团' },
        // Nested table row delete (must keep outer row and inner sibling row intact)
        { delete: '嵌套待删行' },
        // Deleting section 1 ending paragraph must preserve its <w:sectPr>
        { delete: '第一节末尾待删段' },
        // Resize body picture #1 proportionally (2:1 -> 7 x 3.5 cm)
        { picture: 1, width: '7cm' },
        // Insert heading (reusing localized styleId="1") and table (adding minimal TableText style) at end before final sectPr
        { insert_after: 'end', markdown: '# 附录\n\n| A | B |\n| --- | --- |\n| 1 | 2 |' }
      ])
    )

    const part = readOfficeParts(result.bytes)
    const docXml = part('word/document.xml')
    // Inherited red color from first run, bolded 合伙人, and kept bookmark + proofErr balanced.
    expect(docXml).toContain('<w:color w:val="B91C1C"/>')
    expect(docXml).toContain('<w:b/><w:bCs/>')
    expect(docXml).toContain('<w:bookmarkStart w:id="0" w:name="bm_partner"/>')
    expect(docXml).toContain('<w:bookmarkEnd w:id="0"/>')
    // w:del untouched, w:ins updated.
    expect(docXml).toContain('<w:delText>暂缓推进</w:delText>')
    expect(docXml).toContain('提前交付')
    // Content control and textbox updated.
    expect(docXml).toContain('新控件值')
    expect(docXml).toContain('文本框新注记')
    // Nested table row removed while outer row and inner sibling remain.
    expect(docXml).toContain('外层保留行')
    expect(docXml).toContain('嵌套保留格')
    expect(docXml).not.toContain('嵌套待删行')
    // Both sections preserved!
    expect(docXml.match(/<w:sectPr\b/g)).toHaveLength(2)
    expect(docXml).not.toContain('第一节末尾待删段')
    // Picture #1 updated in both wp:extent and a:ext (7cm = 2,520,000 EMU, 3.5cm = 1,260,000 EMU).
    expect(docXml).toContain('<wp:extent cx="2520000" cy="1260000"/>')
    expect(docXml).toContain('<a:ext cx="2520000" cy="1260000"/>')
    // Inserted heading reused existing localized styleId="1"; final <w:sectPr> stayed last child of <w:body>.
    expect(docXml).toMatch(/<w:pStyle w:val="1"\/><\/w:pPr><w:r>(?:<w:rPr>.*?<\/w:rPr>)?<w:t xml:space="preserve">附录<\/w:t><\/w:r>/)
    expect(docXml).toMatch(/<\/w:sectPr><\/w:body>/)
    // Header updated.
    expect(part('word/header1.xml')).toContain('新页眉集团')
    // Existing styles in styles.xml were NOT altered; only missing TableText was appended.
    const stylesXml = part('word/styles.xml')
    expect(stylesXml).toContain('<w:style w:type="paragraph" w:styleId="1"><w:name w:val="heading 1"/><w:basedOn w:val="a"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>')
    expect(stylesXml).toContain('w:styleId="TableText"')

    // Every untouched ZIP part is byte-for-byte identical!
    const nextZip = openOoxmlZipArchive(result.bytes, 'edited.docx')
    for (const untouched of [
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/core.xml',
      'docProps/app.xml',
      'word/_rels/document.xml.rels',
      'word/theme/theme1.xml',
      'word/comments.xml',
      'word/media/image1.png'
    ]) {
      expect(
        Buffer.compare(snapshotBytes(untouched), Buffer.from(nextZip.readEntryBytes(untouched)!)),
        `${untouched} must be byte-for-byte identical`
      ).toBe(0)
    }
  })

  it('applies layout to direct-formatted body paragraphs without shrinking headings, and reports honest notes for limitations', () => {
    const orig = buildThirdPartyDocx({ headerHasImage: true })
    const origZip = openOoxmlZipArchive(orig, 'third-party-logo.docx')
    const origHeaderBytes = Buffer.from(origZip.readEntryBytes('word/header1.xml')!)
    const origCommentsBytes = Buffer.from(origZip.readEntryBytes('word/comments.xml')!)

    const res = editDocxBytes(
      orig,
      parseEditDocumentChanges([
        {
          layout: {
            font_size: 10.5,
            line_spacing: 1.2,
            space_after: 4,
            margins: 2,
            page: 'A4 portrait',
            header: '试图覆盖带Logo页眉',
            footer: '机密文件',
            page_numbers: true
          }
        }
      ])
    )

    const part = readOfficeParts(res.bytes)
    const stylesXml = part('word/styles.xml')
    const docXml = part('word/document.xml')

    // Body default and direct-formatted body runs updated from 14pt (28) / 2x (480) to 10.5pt (21) / 1.2x (288) / 4pt (80).
    expect(stylesXml).toContain('<w:sz w:val="21"/><w:szCs w:val="21"/>')
    expect(docXml).toContain('w:line="288"')
    expect(docXml).toContain('w:after="80"')
    expect(docXml).not.toContain('w:val="28"')
    // Heading 1 (styleId="1") MUST NOT shrink to body size (stays 36 half-pt = 18pt).
    expect(stylesXml).toMatch(/w:styleId="1"[\s\S]*?<w:sz w:val="36"\/><w:szCs w:val="36"\/>/)
    // Both sections got margins=2cm (1134 twips).
    expect(docXml.match(/w:top="1134"/g)).toHaveLength(2)
    // Footer with page numbers created cleanly.
    expect(part('word/footer1.xml')).toContain('机密文件')
    expect(part('word/footer1.xml')).toContain(' PAGE ')
    // Honest notes reported for: all 2 sections, character style BadgeText, titlePg first-page header, and preserved header logo!
    const allNotes = res.notes.join(' | ')
    expect(allNotes).toContain('2 sections')
    expect(allNotes).toContain('Badge Text')
    expect(allNotes).toContain('first-page')
    expect(allNotes).toContain('contains an image/drawing and was kept unchanged')

    // Header with logo and untouched comments stayed byte-for-byte identical!
    const nextZip = openOoxmlZipArchive(res.bytes)
    expect(Buffer.compare(origHeaderBytes, Buffer.from(nextZip.readEntryBytes('word/header1.xml')!))).toBe(0)
    expect(Buffer.compare(origCommentsBytes, Buffer.from(nextZip.readEntryBytes('word/comments.xml')!))).toBe(0)

    // Read-side extraction reflects both body picture #1 and header logo picture #2!
    const extracted = extractDocxGroundingSource(res.bytes, 'edited.docx')
    expect(extracted.documentMap).toContain('Pictures: #1 5 x 2.5 cm "Picture 1" (alt: 巡检现场图)')
    expect(extracted.documentMap).toContain('#2 [header] 2.5 x 1 cm "logo.png" (alt: 公司标志)')
  })
})
