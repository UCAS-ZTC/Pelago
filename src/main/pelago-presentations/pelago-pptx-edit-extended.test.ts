// Comprehensive tests for add_picture, add_slide, chart editing/reading/embedding, and real PowerPoint invariants.
import { posix } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PelagoPresentationSpecSchema } from '../../shared/pelago-presentations/pelago-presentation-schema'
import { openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import { extractPptxGroundingSource } from '../pelago-grounding/pelago-pptx-source-parser'
import { extractXlsxGroundingSource } from '../pelago-grounding/pelago-xlsx-source-parser'
import type { DocxImageAsset } from '../pelago-office-files/pelago-docx-image-codec'
import { assertOfficeOoxmlConformance } from '../pelago-office-files/office-test-package'
import { buildOoxmlZipBuffer } from './pelago-ooxml-zip-writer'
import { editPptxBytes, parseEditPresentationChanges } from './pelago-pptx-editor'
import { compilePresentationToPptxBuffer } from './pelago-pptx-package-builder'

function makeJpegAsset(widthPx: number, heightPx: number, name = 'photo.jpg'): DocxImageAsset {
  const bytes = Buffer.from([
    0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, heightPx >> 8, heightPx & 255, widthPx >> 8, widthPx & 255, 1, 1, 0x11, 0, 0xff, 0xd9
  ])
  return { bytes, ext: 'jpeg', mime: 'image/jpeg', widthPx, heightPx, dpiX: 96, dpiY: 96, displayName: name }
}

/** Validates every real PowerPoint structural invariant from postmortem/20261229-powerpoint-called-our-decks-damaged.md. */
function assertRealPowerPointStructure(bytes: Uint8Array, label = 'deck.pptx'): void {
  assertOfficeOoxmlConformance(bytes)
  const zip = openOoxmlZipArchive(bytes, label)
  const ctXml = zip.readXmlEntry('[Content_Types].xml')!
  const overrides = [...ctXml.matchAll(/PartName="\/([^"]+)"/g)].map((m) => m[1]!)
  const defaults = [...ctXml.matchAll(/Default Extension="([^"]+)"/g)].map((m) => m[1]!.toLowerCase())

  expect(overrides.filter((p) => !zip.hasEntry(p)), `${label}: missing Override parts`).toEqual([])
  const untyped = zip.listEntries().filter((name) => {
    if (name === '[Content_Types].xml') { return false }
    if (overrides.some((o) => o.toLowerCase() === name.toLowerCase())) { return false }
    const ext = name.split('.').pop()?.toLowerCase() ?? ''
    return name.endsWith('.xml') || !defaults.includes(ext)
  })
  expect(untyped, `${label}: parts without Content_Type`).toEqual([])

  const allRels: { owner: string; type: string; target: string }[] = []
  for (const relsPath of zip.listEntries().filter((n) => n.endsWith('.rels'))) {
    const owner = relsPath === '_rels/.rels' ? '' : relsPath.replace('_rels/', '').replace(/\.rels$/, '')
    const xml = zip.readXmlEntry(relsPath)!
    for (const m of xml.matchAll(/<Relationship\b([^>]+)\/>/g)) {
      const attrs = m[1]!
      if (/TargetMode="External"/i.test(attrs)) { continue }
      const type = /Type="([^"]+)"/.exec(attrs)?.[1]?.split('/').pop() ?? ''
      const rawTarget = /Target="([^"]+)"/.exec(attrs)?.[1] ?? ''
      const target = rawTarget.startsWith('/')
        ? rawTarget.slice(1)
        : posix.normalize(posix.join(owner ? posix.dirname(owner) : '', rawTarget))
      allRels.push({ owner, type, target })
      expect(zip.hasEntry(target), `${label}: dangling rel ${owner} -> ${target}`).toBe(true)
    }
  }

  // Every master (slideMaster + notesMaster) must own a distinct theme part.
  const masterThemes = allRels.filter((r) => r.type === 'theme' && r.owner.includes('Masters/'))
  expect(new Set(masterThemes.map((r) => r.target)).size, `${label}: masters share a theme`).toBe(masterThemes.length)

  // No two slides may share a chart, notesSlide, tag, or embedded workbook.
  for (const uniqueType of ['chart', 'notesSlide', 'tags']) {
    const refs = allRels.filter((r) => r.owner.startsWith('ppt/slides/') && r.type === uniqueType)
    expect(new Set(refs.map((r) => r.target)).size, `${label}: shared ${uniqueType}`).toBe(refs.length)
  }
  const embedRefs = allRels.filter((r) => r.target.startsWith('ppt/embeddings/'))
  expect(new Set(embedRefs.map((r) => r.target)).size, `${label}: shared embeddings`).toBe(embedRefs.length)

  // Places and sizes: the real PowerPoint refuses a whole deck for one `<a:chExt cx="0" y="0"/>`.
  for (const part of zip.listEntries().filter((e) => /^ppt\/.*\.xml$/.test(e))) {
    const wrong = [...zip.readXmlEntry(part)!.matchAll(/<a:(off|chOff|ext|chExt)\b([^>]*?)\/?>/g)].filter(([, tag, attrs]) => {
      const names = [...attrs!.matchAll(/([\w:]+)="/g)].map((m) => m[1]).join(' ')
      return names !== (tag!.toLowerCase().endsWith('off') ? 'x y' : 'cx cy') && !(tag === 'ext' && names.startsWith('uri'))
    })
    expect(wrong.map((m) => m[0]), `${label} ${part}`).toEqual([])
  }

  // Slide XML invariants: unique cNvPr id, non-empty txBody, no xml:space on a:t.
  for (const slidePath of zip.listEntries().filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e))) {
    const xml = zip.readXmlEntry(slidePath)!
    const ids = [...xml.matchAll(/<p:cNvPr\b[^>]*\bid="(\d+)"/g)].map((m) => m[1]!)
    expect(new Set(ids).size, `${label} ${slidePath}: duplicate cNvPr id`).toBe(ids.length)
    expect(xml, `${label} ${slidePath}: forbidden xml:space on a:t`).not.toMatch(/<a:t\s+xml:space=/)
    for (const tx of xml.matchAll(/<p:txBody\b[^>]*>([\s\S]*?)<\/p:txBody>/g)) {
      expect(tx[1]!, `${label} ${slidePath}: empty txBody`).toMatch(/<a:p[\s/>]/)
    }
  }

  // app.xml Slides count and HeadingPairs/TitlesOfParts parity.
  const presXml = zip.readXmlEntry('ppt/presentation.xml')!
  const slideCount = [...presXml.matchAll(/<p:sldId\b/g)].length
  const appXml = zip.readXmlEntry('docProps/app.xml')
  if (appXml) {
    const appSlides = /<Slides>(\d+)<\/Slides>/.exec(appXml)?.[1]
    if (appSlides) { expect(Number(appSlides)).toBe(slideCount) }
    const hpBlock = /<HeadingPairs>([\s\S]*?)<\/HeadingPairs>/.exec(appXml)?.[1]
    const tpSize = /<TitlesOfParts>\s*<vt:vector\b[^>]*\bsize="(\d+)"/.exec(appXml)?.[1]
    if (hpBlock && tpSize) {
      const hpSum = [...hpBlock.matchAll(/<vt:i4>(\d+)<\/vt:i4>/g)].reduce((s, m) => s + Number(m[1]), 0)
      expect(hpSum, `${label}: HeadingPairs sum != TitlesOfParts size`).toBe(Number(tpSize))
    }
  }
}

/** Builds a realistic multi-layout template deck (EN or ZH layout names, inherited xfrm, sections, custom shows). */
function buildTemplateDeck(opts: { zh?: boolean; withSections?: boolean; withCustShow?: boolean; slide2HasPicPh?: boolean } = {}): Buffer {
  const nTitleContent = opts.zh ? '\u6807\u9898\u548c\u5185\u5bb9' : 'Title and Content'
  const nTitleOnly = opts.zh ? '\u4ec5\u6807\u9898' : 'Title Only'
  const nSecHead = opts.zh ? '\u8282\u6807\u9898' : 'Section Header'
  const nVert = opts.zh ? '\u5782\u76f4\u6392\u5217\u6807\u9898\u4e0e\u6587\u672c' : 'Vertical Title and Text'
  const nPicCap = opts.zh ? '\u56fe\u7247\u4e0e\u6807\u9898' : 'Picture with Caption'

  const theme =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Corp"><a:themeElements>' +
    '<a:clrScheme name="Corp"><a:dk1><a:srgbClr val="111827"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>' +
    '<a:dk2><a:srgbClr val="374151"/></a:dk2><a:lt2><a:srgbClr val="F3F4F6"/></a:lt2>' +
    '<a:accent1><a:srgbClr val="2563EB"/></a:accent1><a:accent2><a:srgbClr val="10B981"/></a:accent2>' +
    '<a:accent3><a:srgbClr val="F59E0B"/></a:accent3><a:accent4><a:srgbClr val="EF4444"/></a:accent4>' +
    '<a:accent5><a:srgbClr val="8B5CF6"/></a:accent5><a:accent6><a:srgbClr val="06B6D4"/></a:accent6>' +
    '<a:hlink><a:srgbClr val="2563EB"/></a:hlink><a:folHlink><a:srgbClr val="6B7280"/></a:folHlink></a:clrScheme>' +
    '<a:fontScheme name="Corp"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>' +
    '<a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
    '<a:fmtScheme name="Corp"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"/></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>' +
    '</a:themeElements></a:theme>'

  const spHeader = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>'
  const phSp = (id: number, name: string, phAttrs: string, rect?: { x: number; y: number; cx: number; cy: number }, text?: string) => {
    const spPr = rect
      ? `<p:spPr><a:xfrm><a:off x="${rect.x}" y="${rect.y}"/><a:ext cx="${rect.cx}" cy="${rect.cy}"/></a:xfrm></p:spPr>`
      : '<p:spPr/>'
    const body = text ? `<a:r><a:t>${text}</a:t></a:r>` : '<a:endParaRPr lang="en-US"/>'
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr/><p:nvPr><p:ph ${phAttrs}/></p:nvPr></p:nvSpPr>${spPr}<p:txBody><a:bodyPr/><a:lstStyle/><a:p>${body}</a:p></p:txBody></p:sp>`
  }

  const master = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">',
    `<p:cSld><p:spTree>${spHeader}`,
    phSp(2, 'Title Placeholder', 'type="title"', { x: 838_200, y: 365_125, cx: 10_515_600, cy: 1_143_000 }),
    phSp(3, 'Body Placeholder', 'type="body" idx="1"', { x: 838_200, y: 1_825_625, cx: 10_515_600, cy: 4_351_338 }),
    '</p:spTree></p:cSld>',
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>',
    '<p:sldLayoutIdLst>',
    '<p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/>',
    '<p:sldLayoutId id="2147483651" r:id="rId3"/><p:sldLayoutId id="2147483652" r:id="rId4"/>',
    '<p:sldLayoutId id="2147483653" r:id="rId5"/>',
    '</p:sldLayoutIdLst></p:sldMaster>'
  ].join('')

  const wrapLayout = (type: string, name: string, body: string) =>
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="${type}">` +
    `<p:cSld name="${name}"><p:spTree>${spHeader}${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`

  // Layout 1: Section Header decoy (title + body sz="half", type="secHead")
  const l1 = wrapLayout('secHead', nSecHead, phSp(2, 'Title', 'type="title"') + phSp(3, 'Text', 'type="body" sz="half" idx="1"'))
  // Layout 2: Vertical decoy
  const l2 = wrapLayout('vertTitleAndTx', nVert, phSp(2, 'VTitle', 'type="title" orient="vert"') + phSp(3, 'VBody', 'type="body" orient="vert" idx="1"'))
  // Layout 3: Title and Content (empty spPr -> inherits from master!)
  const l3 = wrapLayout('obj', nTitleContent, phSp(2, 'Title 1', 'type="title"') + phSp(3, 'Content 2', 'idx="1"'))
  // Layout 4: Title Only
  const l4 = wrapLayout('titleOnly', nTitleOnly, phSp(2, 'Title 1', 'type="title"'))
  // Layout 5: Picture with Caption
  const l5 = wrapLayout(
    'picTx',
    nPicCap,
    phSp(2, 'Title 1', 'type="title"') +
      phSp(3, 'Picture 2', 'type="pic" idx="1"', { x: 5_400_000, y: 1_500_000, cx: 5_900_000, cy: 4_500_000 }) +
      phSp(4, 'Caption 3', 'type="body" sz="half" idx="2"', { x: 838_200, y: 1_800_000, cx: 4_200_000, cy: 3_600_000 })
  )

  const wrapSlide = (body: string) =>
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
    `<p:cSld><p:spTree>${spHeader}${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`

  // Slide 1: inherited full-width title + body (empty spPr -> inherits from layout 3 -> master!)
  const slide1 = wrapSlide(
    phSp(2, 'Title 1', 'type="title"', undefined, 'Quarterly Plan') +
      phSp(3, 'Content 2', 'idx="1"', undefined, 'Revenue target grew across all regions')
  )
  // Slide 2: either PicCap with unmaterialized pic placeholder, or Title Only (open space)
  const slide2 = opts.slide2HasPicPh
    ? wrapSlide(
        phSp(2, 'Title 1', 'type="title"', undefined, 'Product Showcase') +
          phSp(4, 'Caption 3', 'type="body" sz="half" idx="2"', undefined, 'Key feature summary')
      )
    : wrapSlide(phSp(2, 'Title 1', 'type="title"', undefined, 'Open Canvas Slide'))

  const relXml = (rels: readonly [string, string, string][]) => {
    const body = rels
      .map(([id, type, target]) => `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${type}" Target="${target}"/>`)
      .join('')
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${body}</Relationships>`
  }

  const custShowXml = opts.withCustShow
    ? '<p:custShowLst><p:custShow name="All Slides" id="0"><p:sldLst><p:sld r:id="rId3"/><p:sld r:id="rId4"/></p:sldLst></p:custShow></p:custShowLst>'
    : ''
  const secXml = opts.withSections
    ? '<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"><p14:section name="Main" id="{11111111-1111-1111-1111-111111111111}"><p14:sldIdLst><p14:sldId id="256"/><p14:sldId id="257"/></p14:sldIdLst></p14:section></p14:sectionLst></p:ext></p:extLst>'
    : ''

  const presXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">',
    '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>',
    '<p:sldIdLst><p:sldId id="256" r:id="rId3"/><p:sldId id="257" r:id="rId4"/></p:sldIdLst>',
    '<p:sldSz cx="12192000" cy="6858000"/>',
    '<p:notesSz cx="6858000" cy="9144000"/>',
    custShowXml,
    secXml,
    '</p:presentation>'
  ].join('')

  const appXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes">' +
    '<Slides>2</Slides><Notes>0</Notes>' +
    '<HeadingPairs><vt:vector size="4" baseType="variant"><vt:variant><vt:lpstr>Theme</vt:lpstr></vt:variant><vt:variant><vt:i4>1</vt:i4></vt:variant><vt:variant><vt:lpstr>Slide Titles</vt:lpstr></vt:variant><vt:variant><vt:i4>2</vt:i4></vt:variant></vt:vector></HeadingPairs>' +
    '<TitlesOfParts><vt:vector size="3" baseType="lpstr"><vt:lpstr>Corp</vt:lpstr><vt:lpstr>Quarterly Plan</vt:lpstr><vt:lpstr>Slide 2</vt:lpstr></vt:vector></TitlesOfParts>' +
    '</Properties>'

  const ctXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>',
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>',
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
    ...[1, 2, 3, 4, 5].map(
      (i) => `<Override PartName="/ppt/slideLayouts/slideLayout${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>`
    ),
    '<Override PartName="/ppt/slides/slide1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>',
    '<Override PartName="/ppt/slides/slide2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>',
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>',
    '</Types>'
  ].join('')

  return buildOoxmlZipBuffer([
    { path: '[Content_Types].xml', data: ctXml },
    { path: '_rels/.rels', data: relXml([['rId1', 'officeDocument', 'ppt/presentation.xml'], ['rId2', 'extended-properties', 'docProps/app.xml']]) },
    { path: 'docProps/app.xml', data: appXml },
    { path: 'ppt/presentation.xml', data: presXml },
    { path: 'ppt/_rels/presentation.xml.rels', data: relXml([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'theme', 'theme/theme1.xml'], ['rId3', 'slide', 'slides/slide1.xml'], ['rId4', 'slide', 'slides/slide2.xml']]) },
    { path: 'ppt/theme/theme1.xml', data: theme },
    { path: 'ppt/slideMasters/slideMaster1.xml', data: master },
    { path: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: relXml([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'slideLayout', '../slideLayouts/slideLayout2.xml'], ['rId3', 'slideLayout', '../slideLayouts/slideLayout3.xml'], ['rId4', 'slideLayout', '../slideLayouts/slideLayout4.xml'], ['rId5', 'slideLayout', '../slideLayouts/slideLayout5.xml'], ['rId6', 'theme', '../theme/theme1.xml']]) },
    { path: 'ppt/slideLayouts/slideLayout1.xml', data: l1 },
    { path: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: relXml([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]) },
    { path: 'ppt/slideLayouts/slideLayout2.xml', data: l2 },
    { path: 'ppt/slideLayouts/_rels/slideLayout2.xml.rels', data: relXml([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]) },
    { path: 'ppt/slideLayouts/slideLayout3.xml', data: l3 },
    { path: 'ppt/slideLayouts/_rels/slideLayout3.xml.rels', data: relXml([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]) },
    { path: 'ppt/slideLayouts/slideLayout4.xml', data: l4 },
    { path: 'ppt/slideLayouts/_rels/slideLayout4.xml.rels', data: relXml([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]) },
    { path: 'ppt/slideLayouts/slideLayout5.xml', data: l5 },
    { path: 'ppt/slideLayouts/_rels/slideLayout5.xml.rels', data: relXml([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]) },
    { path: 'ppt/slides/slide1.xml', data: slide1 },
    { path: 'ppt/slides/_rels/slide1.xml.rels', data: relXml([['rId1', 'slideLayout', '../slideLayouts/slideLayout3.xml']]) },
    { path: 'ppt/slides/slide2.xml', data: slide2 },
    { path: 'ppt/slides/_rels/slide2.xml.rels', data: relXml([['rId1', 'slideLayout', opts.slide2HasPicPh ? '../slideLayouts/slideLayout5.xml' : '../slideLayouts/slideLayout4.xml']]) }
  ])
}

function buildPelagoChartDeck(chartType: 'column' | 'bar' | 'line' | 'pie' = 'column'): Buffer {
  const spec = PelagoPresentationSpecSchema.parse({
    title: 'Sales Review',
    themeId: 'corporate-clean',
    design: { requireCitations: false },
    slides: [
      { id: 's1', layout: 'cover', title: 'Sales Review', citations: [] },
      {
        id: 's2',
        layout: 'chart',
        title: 'Monthly Sales',
        chart: {
          chartType,
          title: 'Revenue vs Target',
          categories: ['Oct', 'Nov', '\u5341\u4e8c\u6708'],
          series:
            chartType === 'pie'
              ? [{ name: 'Share', values: [30, 45, 25] }]
              : [
                  { name: 'Actual', values: [900, 1100, 1200] },
                  { name: 'Target', values: [1000, 1050, 1300] }
                ]
        },
        citations: []
      },
      { id: 's3', layout: 'summary', title: 'Summary', bullets: ['Item A', 'Item B'], citations: [] }
    ]
  })
  return compilePresentationToPptxBuffer(spec).buffer
}

describe('add_picture on PPTX slides', () => {
  it('places into an empty picture placeholder preserving exact aspect ratio and cm receipt', () => {
    const base = buildTemplateDeck({ slide2HasPicPh: true })
    const images = new Map([['photo.jpg', makeJpegAsset(800, 600, 'photo.jpg')]])
    const res = editPptxBytes(base, parseEditPresentationChanges([{ slide: 2, add_picture: 'photo.jpg', alt: 'Storefront' }]), { images })
    assertRealPowerPointStructure(res.bytes)
    expect(res.applied[0]).toMatch(/empty picture placeholder/i)
    expect(res.applied[0]).toMatch(/\d+\.\d+\s*x\s*\d+\.\d+\s*cm/i)
    const xml = openOoxmlZipArchive(res.bytes, 'out.pptx').readXmlEntry('ppt/slides/slide2.xml')!
    expect(xml).toContain('<p:pic>')
    expect(xml).toContain('<p:ph type="pic" idx="1"/>')
    expect(xml).not.toContain('<a:srcRect')
    const [, cx, cy] = /<p:pic>[\s\S]*?<a:ext cx="(\d+)" cy="(\d+)"/.exec(xml)!
    expect(Number(cx) / Number(cy)).toBeCloseTo(800 / 600, 2)
  })

  it('places in open space when no placeholder exists, and narrows inherited body box on right/left/bottom without touching layout/master', () => {
    const base = buildTemplateDeck({ slide2HasPicPh: false })
    const baseZip = openOoxmlZipArchive(base, 'base.pptx')
    const origLayout = baseZip.readXmlEntry('ppt/slideLayouts/slideLayout3.xml')!
    const origMaster = baseZip.readXmlEntry('ppt/slideMasters/slideMaster1.xml')!
    const images = new Map([['wide.jpg', makeJpegAsset(1200, 800, 'wide.jpg')]])

    // Slide 2 (Title Only) -> auto puts in open space; Slide 1 (inherited full-width body) -> auto falls back to right and shrinks body box!
    const res = editPptxBytes(
      base,
      parseEditPresentationChanges([
        { slide: 2, add_picture: 'wide.jpg' },
        { slide: 1, add_picture: 'wide.jpg' }
      ]),
      { images }
    )
    assertRealPowerPointStructure(res.bytes)
    expect(res.applied[0]).toContain('open space')
    expect(res.applied[1]).toContain('right side')
    expect(res.applied[1]).toContain('resized 1 text box')

    const outZip = openOoxmlZipArchive(res.bytes, 'out.pptx')
    expect(outZip.readXmlEntry('ppt/slideLayouts/slideLayout3.xml')).toBe(origLayout)
    expect(outZip.readXmlEntry('ppt/slideMasters/slideMaster1.xml')).toBe(origMaster)

    const s1 = outZip.readXmlEntry('ppt/slides/slide1.xml')!
    // Body placeholder gained explicit narrowed xfrm on slide 1 while title still has empty <p:spPr/>.
    expect(s1).toMatch(/name="Title 1"[\s\S]*?<p:spPr\/>/)
    const bodyExt = /name="Content 2"[\s\S]*?<a:off x="(\d+)" y="(\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"/.exec(s1)!
    const picExt = /<p:pic>[\s\S]*?<a:off x="(\d+)" y="(\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"/.exec(s1)!
    expect(Number(bodyExt[1]) + Number(bodyExt[3])).toBeLessThan(Number(picExt[1]))

    // Explicit left and bottom also shrink cleanly without overlapping.
    for (const place of ['left', 'bottom'] as const) {
      const r = editPptxBytes(base, parseEditPresentationChanges([{ slide: 1, add_picture: 'wide.jpg', place }]), { images })
      assertRealPowerPointStructure(r.bytes)
      expect(r.applied[0]).toContain(`${place} side`)
    }
  })

  it('refuses with a clear inventory and guidance when fixed obstacles prevent overlap-free placement', () => {
    const chartDeck = buildPelagoChartDeck('column')
    const images = new Map([['photo.jpg', makeJpegAsset(600, 400)]])
    expect(() =>
      editPptxBytes(chartDeck, parseEditPresentationChanges([{ slide: 2, add_picture: 'photo.jpg', place: 'full' }]), { images })
    ).toThrow(/chart|add_slide|place/i)
  })
})

describe('add_slide on real templates and Pelago decks', () => {
  it('selects Title+Content vs Title-Only purely by placeholder types on both EN and ZH templates, inheriting style and syncing sections/shows/app.xml', () => {
    for (const zh of [false, true]) {
      const base = buildTemplateDeck({ zh, withSections: true, withCustShow: true })
      const changes = parseEditPresentationChanges([
        { add_slide: { after: 'end', title: 'Next Year Plan', bullets: ['Expand APAC', 'Ship v2'], notes: 'Mention budget.' } },
        { add_slide: { after: 1, title: 'Section Divider' } }
      ])
      const res = editPptxBytes(base, changes)
      assertRealPowerPointStructure(res.bytes)
      expect(res.slideCount).toBe(4)

      const zip = openOoxmlZipArchive(res.bytes, 'out.pptx')
      const presXml = zip.readXmlEntry('ppt/presentation.xml')!
      expect([...presXml.matchAll(/<p14:sldId\b/g)].length).toBe(4)
      expect([...presXml.matchAll(/<p:custShow[\s\S]*?<p:sld\b/g)].length).toBeGreaterThanOrEqual(1)
      expect([...presXml.matchAll(/<p:sld r:id="/g)].length).toBe(4)

      // Slide 4 (with bullets) uses layout 3 (Title and Content), NOT layout 1 (secHead) or layout 2 (vertical)!
      const s4Rels = zip.readXmlEntry('ppt/slides/_rels/slide3.xml.rels')!
      expect(s4Rels).toContain('slideLayout3.xml')
      const s4Xml = zip.readXmlEntry('ppt/slides/slide3.xml')!
      expect(s4Xml).toContain('<p:spPr/>')
      expect(s4Xml).not.toMatch(/<a:rPr[^>]*\bsz=/)
      expect(s4Xml).not.toContain('srgbClr')

      // Inserted title-only slide uses layout 4 (Title Only).
      const sTitleOnlyRels = zip.readXmlEntry('ppt/slides/_rels/slide4.xml.rels')!
      expect(sTitleOnlyRels).toContain('slideLayout4.xml')
    }
  })

  it('adds a summary-styled slide with accurate slide numbers on Pelago blank-layout decks', () => {
    const base = buildPelagoChartDeck('column')
    const res = editPptxBytes(
      base,
      parseEditPresentationChanges([
        { add_slide: { after: 'end', title: 'Next Steps', bullets: ['Launch Q1', 'Hire team'], notes: 'Wrap up.' } }
      ])
    )
    assertRealPowerPointStructure(res.bytes)
    expect(res.slideCount).toBe(4)
    const zip = openOoxmlZipArchive(res.bytes, 'out.pptx')
    const s4 = zip.readXmlEntry('ppt/slides/slide4.xml')!
    expect(s4).toContain('name="slide-title"')
    expect(s4).toContain('name="slide-body"')
    expect(s4).toContain('name="slide-number"')
    expect(s4).toMatch(/type="slidenum"[\s\S]*?<a:t>4<\/a:t>/)
  })
})

describe('charts: embedded workbooks, read_file listing (<=24 pts), and edit_presentation chart edits', () => {
  it('embeds one Excel workbook per generated chart and lists charts with <=24 points in read_file', () => {
    const deck = buildPelagoChartDeck('column')
    assertRealPowerPointStructure(deck)
    const zip = openOoxmlZipArchive(deck, 'chart.pptx')
    expect(zip.hasEntry('ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx')).toBe(true)
    expect(zip.readXmlEntry('ppt/charts/chart1.xml')).toContain('<c:externalData r:id="rId1">')

    const parsed = extractPptxGroundingSource(deck, 'chart.pptx')
    expect(parsed.text).toContain('[Chart #1 (column)')
    expect(parsed.text).toContain('3 categories')
    expect(parsed.text).toContain('Actual: Oct=900, Nov=1100, \u5341\u4e8c\u6708=1200')
    expect(parsed.documentMap).toContain('Charts: #1 (column, 3 cats, series: Actual, Target)')

    // 40-point chart must cap displayed values at 24 points.
    const bigSpec = PelagoPresentationSpecSchema.parse({
      title: 'Big Chart',
      themeId: 'corporate-clean',
      design: { requireCitations: false },
      slides: [
        {
          id: 's1',
          layout: 'chart',
          title: 'Many Points',
          chart: {
            chartType: 'line',
            categories: Array.from({ length: 20 }, (_, i) => `M${i + 1}`),
            series: [
              { name: 'S1', values: Array.from({ length: 20 }, (_, i) => i + 1) },
              { name: 'S2', values: Array.from({ length: 20 }, (_, i) => i + 101) }
            ]
          },
          citations: []
        }
      ]
    })
    const bigRead = extractPptxGroundingSource(compilePresentationToPptxBuffer(bigSpec).buffer, 'big.pptx')
    expect(bigRead.text).toContain('(24 of 40 data points shown)')
    expect(bigRead.text).not.toContain('M5=105')
  })

  it('updates both chart XML cache and embedded xlsx on `set` and full replacement while preserving styling', () => {
    const base = buildPelagoChartDeck('column')
    // Inject a trendline into series 1 to confirm styling/trendlines are untouched.
    const z0 = openOoxmlZipArchive(base, 'base.pptx')
    const withTrendline = buildOoxmlZipBuffer(
      z0.listEntries().map((p) => ({
        path: p,
        data:
          p === 'ppt/charts/chart1.xml'
            ? z0.readXmlEntry(p)!.replace('<c:cat>', '<c:trendline><c:trendlineType val="linear"/></c:trendline><c:cat>')
            : z0.readEntryBytes(p)!
      }))
    )

    // 1) Partial `set` by series name + Chinese category and by 1-based index.
    const setRes = editPptxBytes(
      withTrendline,
      parseEditPresentationChanges([
        { slide: 2, chart: 1, set: { Actual: { '\u5341\u4e8c\u6708': 1400 }, '2': { Oct: 950 } } }
      ])
    )
    assertRealPowerPointStructure(setRes.bytes)
    expect(setRes.applied[0]).toContain('embedded Excel workbook')
    const zSet = openOoxmlZipArchive(setRes.bytes, 'set.pptx')
    const cXml = zSet.readXmlEntry('ppt/charts/chart1.xml')!
    expect(cXml).toContain('<c:v>1400</c:v>')
    expect(cXml).toContain('<c:v>950</c:v>')
    expect(cXml).toContain('<c:trendline><c:trendlineType val="linear"/></c:trendline>')
    expect(cXml).toContain('<c:dLbls>')
    const xlsxText = extractXlsxGroundingSource(zSet.readEntryBytes('ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx')!, 'embed.xlsx').text
    expect(xlsxText).toContain('1400')
    expect(xlsxText).toContain('950')

    // 2) Full replacement growing categories (3 -> 5) and series (2 -> 3), updating formulas & embedded xlsx!
    const fullRes = editPptxBytes(
      setRes.bytes,
      parseEditPresentationChanges([
        {
          slide: 2,
          chart: 1,
          categories: ['Q1', 'Q2', 'Q3', 'Q4', 'Q5'],
          series: [
            { name: 'Actual', values: [10, 20, 30, 40, 50] },
            { name: 'Plan', values: [12, 22, 32, 42, 52] },
            { name: 'Stretch', values: [15, 25, 35, 45, 55] }
          ]
        }
      ])
    )
    assertRealPowerPointStructure(fullRes.bytes)
    const zFull = openOoxmlZipArchive(fullRes.bytes, 'full.pptx')
    const fullChartXml = zFull.readXmlEntry('ppt/charts/chart1.xml')!
    expect(fullChartXml).toContain('Sheet1!$A$2:$A$6')
    expect(fullChartXml).toContain('Sheet1!$D$1')
    expect(fullChartXml).toContain('Sheet1!$D$2:$D$6')
    expect(fullChartXml).toContain('<c:trendline><c:trendlineType val="linear"/></c:trendline>')
    const fullXlsx = extractXlsxGroundingSource(zFull.readEntryBytes('ppt/embeddings/Microsoft_Excel_Worksheet1.xlsx')!, 'embed.xlsx').text
    expect(fullXlsx).toContain('Stretch')
    expect(fullXlsx).toContain('Q5')
    expect(fullXlsx).toContain('55')

    // 3) No embedded workbook (older Pelago deck): updates cache only and states so in receipt.
    const noWb = buildOoxmlZipBuffer(
      z0
        .listEntries()
        .filter((p) => !p.includes('embeddings/') && p !== 'ppt/charts/_rels/chart1.xml.rels')
        .map((p) => ({
          path: p,
          data:
            p === 'ppt/charts/chart1.xml'
              ? z0.readXmlEntry(p)!.replace(/<c:externalData[\s\S]*?<\/c:externalData>/, '')
              : z0.readEntryBytes(p)!
        }))
    )
    const cacheOnly = editPptxBytes(
      noWb,
      parseEditPresentationChanges([{ slide: 2, chart: 1, set: { Actual: { Nov: 1234 } } }])
    )
    expect(cacheOnly.applied[0]).toMatch(/no embedded Excel workbook/i)
    expect(openOoxmlZipArchive(cacheOnly.bytes, 'c.pptx').readXmlEntry('ppt/charts/chart1.xml')).toContain('<c:v>1234</c:v>')
  })

  it('rejects unsupported chart types (scatter, radar, combo) with a clear error', () => {
    const base = buildPelagoChartDeck('column')
    const z0 = openOoxmlZipArchive(base, 'base.pptx')
    const scatterDeck = buildOoxmlZipBuffer(
      z0.listEntries().map((p) => ({
        path: p,
        data:
          p === 'ppt/charts/chart1.xml'
            ? z0.readXmlEntry(p)!.replace('<c:barChart>', '<c:scatterChart>').replace('</c:barChart>', '</c:scatterChart>')
            : z0.readEntryBytes(p)!
      }))
    )
    expect(() =>
      editPptxBytes(scatterDeck, parseEditPresentationChanges([{ slide: 2, chart: 1, set: { '1': { '1': 99 } } }]))
    ).toThrow(/scatterChart.*not supported/i)
  })
})
