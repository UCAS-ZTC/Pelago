// Non-XSD regression tests for OOXML conformance bugs across docx, xlsx, and pptx creation and editing.
import { describe, expect, it } from 'vitest'
import { PelagoPresentationSpecSchema } from '../../shared/pelago-presentations/pelago-presentation-schema'
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import { buildOoxmlZipBuffer } from '../pelago-presentations/pelago-ooxml-zip-writer'
import { editPptxBytes, parseEditPresentationChanges } from '../pelago-presentations/pelago-pptx-editor'
import { compilePresentationToPptxBuffer } from '../pelago-presentations/pelago-pptx-package-builder'
import { assertOfficeOoxmlConformance, readOfficeParts } from './office-test-package'
import { editDocxBytes, parseEditDocumentChanges } from './pelago-docx-editor'
import type { DocxImageAsset } from './pelago-docx-image-codec'
import { buildDocxFromMarkdown } from './pelago-docx-writer'
import { editXlsxWorkbook } from './pelago-xlsx-editor'
import { buildXlsxFromSheets } from './pelago-xlsx-writer'
import { WORKSHEET_CHILD_ORDER } from './pelago-xlsx-xml-splice'

const FIXED_NOW = new Date('2026-12-30T00:00:00Z')
const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000002000000020802000000fdd49a730000001649444154789c63646060f8cf8001000400010000ffff030000160007c92a4c7a0000000049454e44ae426082',
  'hex'
)
const TINY_PNG_ASSET: DocxImageAsset = {
  bytes: TINY_PNG,
  mime: 'image/png',
  ext: 'png',
  widthPx: 2,
  heightPx: 2,
  dpiX: 96,
  dpiY: 96,
  displayName: 'tiny.png'
}

function patchZipXml(bytes: Uint8Array, partPath: string, transform: (xml: string) => string): Buffer {
  const zip = openOoxmlZipArchive(bytes, 'fixture')
  const entries = zip.listEntries().map((name) => ({
    path: name,
    data: name === partPath ? transform(zip.readXmlEntry(name)!) : zip.readEntryBytes(name)!
  }))
  return buildOoxmlZipBuffer(entries, FIXED_NOW)
}

function addZipEntries(
  bytes: Uint8Array,
  extras: readonly { path: string; data: Uint8Array | string }[]
): Buffer {
  const zip = openOoxmlZipArchive(bytes, 'fixture')
  const extraPaths = new Set(extras.map((e) => e.path.toLowerCase()))
  const entries = zip
    .listEntries()
    .filter((name) => !extraPaths.has(name.toLowerCase()))
    .map((name) => ({ path: name, data: zip.readEntryBytes(name)! }))
  return buildOoxmlZipBuffer([...entries, ...extras], FIXED_NOW)
}

function makeSimpleDeck(slides: readonly object[]) {
  const spec = PelagoPresentationSpecSchema.parse({
    title: 'Deck',
    themeId: 'corporate-clean',
    design: { requireCitations: false },
    slides: slides.map((s, i) => ({ citations: [], ...s, id: `s${i + 1}` }))
  })
  return compilePresentationToPptxBuffer(spec).buffer
}

describe('OOXML conformance regressions (DOCX)', () => {
  it('inserts <w:pPr> before <w:rPr> inside <w:style> (CT_Style order)', () => {
    const base = buildDocxFromMarkdown('# Title\n\nBody text.', { now: FIXED_NOW }).bytes
    const noPPr = patchZipXml(base, 'word/styles.xml', (xml) =>
      xml
        .replace(
          /(<w:style[^>]*w:styleId="Normal"[^>]*>)([\s\S]*?)(<\/w:style>)/,
          '$1<w:name w:val="Normal"/><w:rPr><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr>$3'
        )
        .replace(
          /(<w:style[^>]*w:styleId="Heading1"[^>]*>)([\s\S]*?)(<\/w:style>)/,
          '$1<w:name w:val="heading 1"/><w:rPr><w:b/></w:rPr>$3'
        )
    )
    const edited = editDocxBytes(
      noPPr,
      parseEditDocumentChanges([{ layout: { font_size: 12, align: 'justify', heading_align: 'center' } }]),
      { now: FIXED_NOW }
    ).bytes
    const styles = readOfficeParts(edited)('word/styles.xml')
    for (const styleId of ['Normal', 'Heading1']) {
      const m = new RegExp(`<w:style[^>]*w:styleId="${styleId}"[^>]*>[\\s\\S]*?<\\/w:style>`).exec(styles)
      expect(m, styleId).not.toBeNull()
      const pPrIdx = m![0].indexOf('<w:pPr')
      const rPrIdx = m![0].indexOf('<w:rPr')
      expect(pPrIdx, `${styleId} pPr`).toBeGreaterThan(-1)
      expect(rPrIdx, `${styleId} rPr`).toBeGreaterThan(-1)
      expect(pPrIdx, `${styleId} pPr before rPr`).toBeLessThan(rPrIdx)
    }
  })

  it('expands self-closing <w:docDefaults/> instead of producing malformed XML', () => {
    const base = buildDocxFromMarkdown('# Doc\n\nParagraph.', { now: FIXED_NOW }).bytes
    const selfClosing = patchZipXml(base, 'word/styles.xml', (xml) =>
      xml.replace(/<w:docDefaults>[\s\S]*?<\/w:docDefaults>/, '<w:docDefaults/>')
    )
    const edited = editDocxBytes(
      selfClosing,
      parseEditDocumentChanges([{ layout: { font_size: 11, line_spacing: 1.5, space_after: 6 } }]),
      { now: FIXED_NOW }
    ).bytes
    const styles = readOfficeParts(edited)('word/styles.xml')
    expect(styles).toMatch(/<w:docDefaults><w:rPrDefault>[\s\S]*<\/w:rPrDefault><w:pPrDefault>[\s\S]*<\/w:pPrDefault><\/w:docDefaults>/)
  })

  it('places <w:headerReference>/<w:footerReference> before <w:footnotePr> (CT_SectPr order)', () => {
    const base = buildDocxFromMarkdown('# Doc\n\nBody.', { now: FIXED_NOW }).bytes
    const withFootnote = patchZipXml(base, 'word/document.xml', (xml) =>
      xml.replace('<w:sectPr>', '<w:sectPr><w:footnotePr><w:numFmt w:val="decimal"/></w:footnotePr>')
    )
    const edited = editDocxBytes(
      withFootnote,
      parseEditDocumentChanges([{ layout: { header: 'Top', footer: 'Bottom', page_numbers: true } }]),
      { now: FIXED_NOW }
    ).bytes
    const doc = readOfficeParts(edited)('word/document.xml')
    expect(doc.indexOf('<w:headerReference')).toBeLessThan(doc.indexOf('<w:footnotePr'))
    expect(doc.indexOf('<w:footerReference')).toBeLessThan(doc.indexOf('<w:footnotePr'))
  })

  it('keeps <w:sz>/<w:szCs> before <w:eastAsianLayout> in <w:rPr>', () => {
    const base = buildDocxFromMarkdown('# Doc\n\nBody.', { now: FIXED_NOW }).bytes
    const withEa = patchZipXml(base, 'word/document.xml', (xml) =>
      xml.replace('<w:r><w:t xml:space="preserve">Body.</w:t></w:r>', '<w:r><w:rPr><w:sz w:val="20"/><w:eastAsianLayout w:id="1" w:combine="1"/></w:rPr><w:t xml:space="preserve">Body.</w:t></w:r>')
    )
    const edited = editDocxBytes(withEa, parseEditDocumentChanges([{ layout: { font_size: 14 } }]), { now: FIXED_NOW }).bytes
    const doc = readOfficeParts(edited)('word/document.xml')
    expect(doc.indexOf('<w:szCs')).toBeLessThan(doc.indexOf('<w:eastAsianLayout'))
  })

  it('preserves existing first-page headerReference when adding default header', () => {
    const base = buildDocxFromMarkdown('# Doc\n\nBody.', { now: FIXED_NOW }).bytes
    let withFirst = addZipEntries(base, [
      {
        path: 'word/header1.xml',
        data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>First</w:t></w:r></w:p></w:hdr>'
      }
    ])
    withFirst = patchZipXml(withFirst, '[Content_Types].xml', (xml) =>
      xml.replace('</Types>', '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/></Types>')
    )
    withFirst = patchZipXml(withFirst, 'word/_rels/document.xml.rels', (xml) =>
      xml.replace('</Relationships>', '<Relationship Id="rIdFirstH" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/></Relationships>')
    )
    withFirst = patchZipXml(withFirst, 'word/document.xml', (xml) =>
      xml
        .replace('<w:sectPr>', '<w:sectPr><w:headerReference w:type="first" r:id="rIdFirstH"/>')
        .replace('</w:sectPr>', '<w:titlePg/></w:sectPr>')
    )
    const edited = editDocxBytes(withFirst, parseEditDocumentChanges([{ layout: { header: 'Default Hdr' } }]), { now: FIXED_NOW }).bytes
    const read = readOfficeParts(edited)
    const doc = read('word/document.xml')
    expect(doc).toContain('<w:headerReference w:type="first" r:id="rIdFirstH"/>')
    expect(doc).toMatch(/<w:headerReference w:type="default" r:id="rId\d+"\/>/)
  })

  it('inserts <w:abstractNum> and <w:num> before <w:numIdMacAtCleanup> in word/numbering.xml', () => {
    const base = buildDocxFromMarkdown('# Doc\n\n- Initial item\n\nAnchor line.', { now: FIXED_NOW }).bytes
    const withMac = patchZipXml(base, 'word/numbering.xml', (xml) =>
      xml.replace('</w:numbering>', '<w:numIdMacAtCleanup w:val="1"/></w:numbering>')
    )
    const edited = editDocxBytes(
      withMac,
      parseEditDocumentChanges([{ insert_after: 'Anchor line.', markdown: '- New bullet\n\n1. First step' }]),
      { now: FIXED_NOW }
    ).bytes
    const numbering = readOfficeParts(edited)('word/numbering.xml')
    expect(numbering.lastIndexOf('<w:abstractNum ')).toBeLessThan(numbering.indexOf('<w:num '))
    expect(numbering.lastIndexOf('<w:num ')).toBeLessThan(numbering.indexOf('<w:numIdMacAtCleanup'))
  })

  it('keeps an empty <w:p> when deleting the only picture inside a table cell and removes media Override', () => {
    const base = buildDocxFromMarkdown('# Doc\n\n![Pic](tiny.png)\n\n| A | B |\n| --- | --- |\n| x | y |', {
      now: FIXED_NOW,
      images: new Map([['tiny.png', TINY_PNG_ASSET]])
    }).bytes
    let inTc = patchZipXml(base, 'word/document.xml', (xml) => {
      const drawRun = /<w:r><w:drawing>[\s\S]*?<\/w:drawing><\/w:r>/.exec(xml)![0]
      const cleaned = xml.replace(/<w:p><w:pPr>[\s\S]*?<\/w:pPr><w:r><w:drawing>[\s\S]*?<\/w:drawing><\/w:r><\/w:p>/, '')
      return cleaned.replace(/<w:r><w:t xml:space="preserve">y<\/w:t><\/w:r>/, drawRun)
    })
    inTc = patchZipXml(inTc, '[Content_Types].xml', (xml) =>
      xml.replace('</Types>', '<Override PartName="/word/media/image1.png" ContentType="image/png"/></Types>')
    )
    const edited = editDocxBytes(inTc, parseEditDocumentChanges([{ picture: 1, delete: true }]), { now: FIXED_NOW }).bytes
    const read = readOfficeParts(edited)
    expect(read('word/document.xml')).not.toContain('</w:tcPr></w:tc>')
    expect(read('[Content_Types].xml')).not.toContain('/word/media/image1.png')
  })
})

describe('OOXML conformance regressions (XLSX)', () => {
  it('emits xml:space="preserve" on sharedStrings <t> only for leading/trailing whitespace', () => {
    const created = buildXlsxFromSheets(
      [{
        name: 'Data',
        rows: [
          ['Normal text', '  Leading', 'Trailing  ', 'Line1\nLine2']
        ]
      }],
      { now: FIXED_NOW }
    ).bytes
    const sst1 = readOfficeParts(created)('xl/sharedStrings.xml')
    expect(sst1).toContain('<si><t>Normal text</t></si>')
    expect(sst1).toContain('<si><t>Line1\nLine2</t></si>')
    expect(sst1).toContain('<si><t xml:space="preserve">  Leading</t></si>')
    expect(sst1).toContain('<si><t xml:space="preserve">Trailing  </t></si>')

    const edited = editXlsxWorkbook(
      created,
      [
        { cell: 'A2', value: 'Edited plain' },
        { cell: 'B2', value: ' padded ' }
      ],
      { now: FIXED_NOW }
    ).bytes
    const sst2 = readOfficeParts(edited)('xl/sharedStrings.xml')
    expect(sst2).toContain('<si><t>Edited plain</t></si>')
    expect(sst2).toContain('<si><t xml:space="preserve"> padded </t></si>')
  })

  it('orders drawingHF after legacyDrawing and legacyDrawingHF in WORKSHEET_CHILD_ORDER', () => {
    expect(WORKSHEET_CHILD_ORDER.indexOf('legacyDrawing')).toBeLessThan(WORKSHEET_CHILD_ORDER.indexOf('drawingHF'))
    expect(WORKSHEET_CHILD_ORDER.indexOf('legacyDrawingHF')).toBeLessThan(WORKSHEET_CHILD_ORDER.indexOf('drawingHF'))
  })

  it('omits xfId="0" on appended cellXfs when third-party styles.xml lacks <cellStyleXfs>', () => {
    const base = buildXlsxFromSheets([{ name: 'S1', rows: [['A', 'B'], ['x', 1]] }], { now: FIXED_NOW }).bytes
    const noCsXfs = patchZipXml(base, 'xl/styles.xml', (xml) =>
      xml.replace(/<cellStyleXfs[\s\S]*?<\/cellStyleXfs>/, '').replace(/ xfId="0"/g, '')
    )
    const edited = editXlsxWorkbook(
      noCsXfs,
      [{ add_sheet: { name: 'Added', rows: [['K', 'V'], ['m', 2]] } }],
      { now: FIXED_NOW }
    ).bytes
    const styles = readOfficeParts(edited)('xl/styles.xml')
    expect(styles).not.toContain('<cellStyleXfs')
    expect(styles).not.toMatch(/\bxfId="/)
  })

  it('allocates contiguous non-colliding chart numbers when adding a multi-chart sheet to non-contiguous charts', () => {
    const base = buildXlsxFromSheets(
      [{
        name: 'S1',
        rows: [['Cat', 'Val'], ['A', 10], ['B', 20]],
        charts: [{ type: 'column', title: 'C1', categories: 'A2:A3', series: [{ name: 'Val', values: 'B2:B3' }] }]
      }],
      { now: FIXED_NOW }
    ).bytes
    // Add an existing xl/charts/chart3.xml (leaving chart2.xml as a gap).
    let gapped = addZipEntries(base, [
      { path: 'xl/charts/chart3.xml', data: openOoxmlZipArchive(base, 'b').readEntryBytes('xl/charts/chart1.xml')! }
    ])
    gapped = patchZipXml(gapped, '[Content_Types].xml', (xml) =>
      xml.replace('</Types>', '<Override PartName="/xl/charts/chart3.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>')
    )
    const edited = editXlsxWorkbook(
      gapped,
      [{
        add_sheet: {
          name: 'S2',
          rows: [['Item', 'V1', 'V2'], ['X', 1, 2], ['Y', 3, 4]],
          charts: [
            { type: 'bar', title: 'New1', categories: 'A2:A3', series: [{ name: 'V1', values: 'B2:B3' }] },
            { type: 'line', title: 'New2', categories: 'A2:A3', series: [{ name: 'V2', values: 'C2:C3' }] }
          ]
        }
      }],
      { now: FIXED_NOW }
    ).bytes
    const read = readOfficeParts(edited)
    const drawing2Rels = read('xl/drawings/_rels/drawing2.xml.rels')
    expect(drawing2Rels).toContain('../charts/chart4.xml')
    expect(drawing2Rels).toContain('../charts/chart5.xml')
    expect(drawing2Rels).not.toContain('../charts/chart3.xml')
  })
})

describe('OOXML conformance regressions (PPTX)', () => {
  it('inserts missing <c:tx> in dml-chart.xsd series order before <c:spPr>/<c:cat>/<c:val>/<c:extLst>', () => {
    const deck = makeSimpleDeck([
      { layout: 'chart', title: 'Ch', chart: { chartType: 'line', categories: ['Q1', 'Q2'], series: [{ name: 'Rev', values: [10, 20] }] } }
    ])
    const noTx = patchZipXml(deck, 'ppt/charts/chart1.xml', (xml) =>
      xml.replace(/<c:tx>[\s\S]*?<\/c:tx>/, '').replace('</c:ser>', '<c:extLst/></c:ser>')
    )
    const edited = editPptxBytes(
      noTx,
      parseEditPresentationChanges([
        { slide: 1, chart: 1, categories: ['Q1', 'Q2'], series: [{ name: 'Sales', values: [30, 40] }] }
      ]),
      { now: FIXED_NOW }
    ).bytes
    const chart = readOfficeParts(edited)('ppt/charts/chart1.xml')
    const ser = /<c:ser>[\s\S]*?<\/c:ser>/.exec(chart)![0]
    expect(ser.indexOf('<c:order')).toBeLessThan(ser.indexOf('<c:tx>'))
    expect(ser.indexOf('<c:tx>')).toBeLessThan(ser.indexOf('<c:cat>'))
    expect(ser.indexOf('<c:val>')).toBeLessThan(ser.indexOf('<c:extLst'))
  })

  it('expands self-closing <a:tc/> when updating a table cell', () => {
    const deck = makeSimpleDeck([
      { layout: 'table', title: 'Tbl', table: { headers: ['A', 'B'], rows: [['1', '2']] } }
    ])
    const selfTc = patchZipXml(deck, 'ppt/slides/slide1.xml', (xml) => {
      const m = /(<a:tc\b[^>]*>)[\s\S]*?<\/a:tc>/.exec(xml)
      return m ? xml.replace(m[0], '<a:tc/>') : xml
    })
    const edited = editPptxBytes(
      selfTc,
      parseEditPresentationChanges([{ slide: 1, table: 1, cell: 'A1', value: 'Filled' }]),
      { now: FIXED_NOW }
    ).bytes
    const slide = readOfficeParts(edited)('ppt/slides/slide1.xml')
    expect(slide).toContain('<a:tc><a:txBody>')
    expect(slide).not.toContain('<a:tc/><a:txBody>')
  })

  it('expands self-closing <p:txBody/> cleanly and removes deleted media Override', () => {
    const deck = makeSimpleDeck([{ layout: 'cover', title: 'Old' }])
    const selfTx = patchZipXml(deck, 'ppt/slides/slide1.xml', (xml) =>
      xml.replace(/<p:txBody>[\s\S]*?<\/p:txBody>/, '<p:txBody/>')
    )
    const afterTitle = editPptxBytes(
      selfTx,
      parseEditPresentationChanges([{ slide: 1, set_title: 'Expanded' }]),
      { now: FIXED_NOW }
    ).bytes
    expect(readOfficeParts(afterTitle)('ppt/slides/slide1.xml')).toContain('<a:t>Expanded</a:t>')

    const withPic = editPptxBytes(
      deck,
      parseEditPresentationChanges([{ slide: 1, add_picture: 'tiny.png', place: 'right', alt: 'P' }]),
      { now: FIXED_NOW, images: new Map([['tiny.png', TINY_PNG_ASSET]]) }
    ).bytes
    const withOverride = patchZipXml(withPic, '[Content_Types].xml', (xml) =>
      xml.replace('</Types>', '<Override PartName="/ppt/media/image1.png" ContentType="image/png"/></Types>')
    )
    const replaced = editPptxBytes(
      withOverride,
      parseEditPresentationChanges([{ slide: 1, picture: 1, replace_with: 'tiny.png' }]),
      { now: FIXED_NOW, images: new Map([['tiny.png', TINY_PNG_ASSET]]) }
    ).bytes
    expect(readOfficeParts(replaced)('[Content_Types].xml')).not.toContain('/ppt/media/image1.png')
  })

  it('populates an existing empty <p:notesMasterIdLst/> when adding speaker notes', () => {
    const deck = makeSimpleDeck([{ layout: 'cover', title: 'Cover' }])
    const zip = openOoxmlZipArchive(deck, 'deck')
    const stripped = buildOoxmlZipBuffer(
      zip
        .listEntries()
        .filter((p) => !p.includes('notesMaster') && !p.includes('notesSlide') && p !== 'ppt/theme/theme2.xml')
        .map((p) => {
          if (p === 'ppt/presentation.xml') {
            return { path: p, data: zip.readXmlEntry(p)!.replace(/<p:notesMasterIdLst>[\s\S]*?<\/p:notesMasterIdLst>/, '<p:notesMasterIdLst/>') }
          }
          if (p === 'ppt/_rels/presentation.xml.rels') {
            return { path: p, data: zip.readXmlEntry(p)!.replace(/<Relationship[^>]*notesMaster[^>]*\/>/, '') }
          }
          if (p === 'ppt/slides/_rels/slide1.xml.rels') {
            return { path: p, data: zip.readXmlEntry(p)!.replace(/<Relationship[^>]*notesSlide[^>]*\/>/, '') }
          }
          if (p === '[Content_Types].xml') {
            return {
              path: p,
              data: zip
                .readXmlEntry(p)!
                .replace(/<Override[^>]*notesMaster[^>]*\/>/g, '')
                .replace(/<Override[^>]*notesSlide[^>]*\/>/g, '')
                .replace(/<Override[^>]*theme2\.xml[^>]*\/>/g, '')
            }
          }
          return { path: p, data: zip.readEntryBytes(p)! }
        }),
      FIXED_NOW
    )
    const edited = editPptxBytes(
      stripped,
      parseEditPresentationChanges([{ slide: 1, notes: 'Speaker talk track.' }]),
      { now: FIXED_NOW }
    ).bytes
    const read = readOfficeParts(edited)
    expect(read('ppt/presentation.xml')).toMatch(/<p:notesMasterIdLst><p:notesMasterId r:id="rId\d+"\/><\/p:notesMasterIdLst>/)
  })

  it('copies and remaps background blipFill relationships when add_slide clones a template slide', () => {
    const deck = makeSimpleDeck([{ layout: 'table', title: 'Tbl', table: { headers: ['H'], rows: [['1']] } }])
    // Strip Pelago marker names so add_slide falls back to cloneMostSimilarSlide, and add a background blipFill using rId1!
    let custom = addZipEntries(deck, [{ path: 'ppt/media/bg1.png', data: TINY_PNG }])
    custom = patchZipXml(custom, '[Content_Types].xml', (xml) =>
      xml.includes('Extension="png"') ? xml : xml.replace('<Types ', '<Types ').replace('</Types>', '<Default Extension="png" ContentType="image/png"/></Types>')
    )
    custom = patchZipXml(custom, 'ppt/slides/_rels/slide1.xml.rels', () =>
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/bg1.png"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
      '</Relationships>'
    )
    custom = patchZipXml(custom, 'ppt/slides/slide1.xml', (xml) =>
      xml
        .replace(/name="slide-title"/g, 'name="Heading"')
        .replace(/name="slide-number"/g, 'name="PageNum"')
        .replace(/name="top-accent"/g, 'name="AccentBar"')
        .replace(
          /<p:bg>[\s\S]*?<\/p:bg>/,
          '<p:bg><p:bgPr><a:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>'
        )
    )
    const edited = editPptxBytes(
      custom,
      parseEditPresentationChanges([{ add_slide: { after: 'end', title: 'Cloned With BG' } }]),
      { now: FIXED_NOW }
    ).bytes
    const read = readOfficeParts(edited)
    const slide2 = read('ppt/slides/slide2.xml')
    const slide2Rels = read('ppt/slides/_rels/slide2.xml.rels')
    const embedId = /<a:blip r:embed="(rId\d+)"/.exec(slide2)?.[1]
    expect(embedId).toBeTruthy()
    expect(slide2Rels).toContain(`Id="${embedId}"`)
    expect(slide2Rels).toContain('Target="../media/bg1.png"')
  })
})

describe('shared OOXML conformance helper self-check', () => {
  it('rejects malformed coordinates, bad child order, low sldId, empty w:tc, and OOB shared strings', () => {
    const deck = makeSimpleDeck([{ layout: 'cover', title: 'Cover' }])
    expect(() =>
      assertOfficeOoxmlConformance(patchZipXml(deck, 'ppt/slides/slide1.xml', (xml) => xml.replace('cy="0"/>', 'y="0"/>')))
    ).toThrow(/invalid attributes/)
    expect(() =>
      assertOfficeOoxmlConformance(
        patchZipXml(deck, 'ppt/presentation.xml', (xml) => xml.replace(/<p:sldId\s+id="\d+"/, '<p:sldId id="100"'))
      )
    ).toThrow(/invalid or duplicate p:sldId/)

    const doc = buildDocxFromMarkdown('| A |\n| --- |\n| x |', { now: FIXED_NOW }).bytes
    expect(() =>
      assertOfficeOoxmlConformance(patchZipXml(doc, 'word/document.xml', (xml) => xml.replace(/<w:p>[\s\S]*?x[\s\S]*?<\/w:p>/, '')))
    ).toThrow(/<w:tc> must contain and end with <w:p>/)

    const wb = buildXlsxFromSheets([{ name: 'S', rows: [['Hi']] }], { now: FIXED_NOW }).bytes
    expect(() =>
      assertOfficeOoxmlConformance(patchZipXml(wb, 'xl/worksheets/sheet1.xml', (xml) => xml.replace('<v>0</v>', '<v>99</v>')))
    ).toThrow(/shared string index 99 out of bounds/)
  })
})
