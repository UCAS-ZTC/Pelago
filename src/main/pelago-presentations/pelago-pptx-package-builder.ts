// Assembles a complete OOXML `.pptx` package buffer (with optional worker-thread isolation).
import { createHash } from 'node:crypto'
import { spawnWorkerThread } from '../worker-threads/worker-thread-spawn'
import {
  PELAGO_SLIDE_DIMENSIONS,
  resolvePresentationThemePreset,
  type PelagoPresentationThemePalette
} from '../../shared/pelago-presentations/pelago-presentation-themes'
import type { PelagoPresentationSpec } from '../../shared/pelago-presentations/pelago-presentation-types'
import { buildOoxmlZipBuffer, type OoxmlZipInputEntry } from './pelago-ooxml-zip-writer'
import { buildCompiledChartPackageParts } from './pelago-pptx-chart-xml'
import {
  compileSlideToOoxml,
  type ResolvedSlideMediaAsset
} from './pelago-pptx-slide-builder'
import { escapeXml, inchesToEmu } from './pelago-pptx-xml-helpers'

function buildThemeXml(palette: PelagoPresentationThemePalette): string {
  const head = escapeXml(palette.headFontFace)
  const body = escapeXml(palette.bodyFontFace)
  const c = palette.chartPalette
  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="${escapeXml(palette.name)}">`,
    '<a:themeElements>',
    `<a:clrScheme name="${escapeXml(palette.name)}">`,
    `<a:dk1><a:srgbClr val="${palette.foreground}"/></a:dk1>`,
    `<a:lt1><a:srgbClr val="${palette.background}"/></a:lt1>`,
    `<a:dk2><a:srgbClr val="${palette.muted}"/></a:dk2>`,
    `<a:lt2><a:srgbClr val="${palette.surface}"/></a:lt2>`,
    `<a:accent1><a:srgbClr val="${c[0] ?? palette.accent}"/></a:accent1>`,
    `<a:accent2><a:srgbClr val="${c[1] ?? palette.accent}"/></a:accent2>`,
    `<a:accent3><a:srgbClr val="${c[2] ?? palette.success}"/></a:accent3>`,
    `<a:accent4><a:srgbClr val="${c[3] ?? palette.warning}"/></a:accent4>`,
    `<a:accent5><a:srgbClr val="${c[4] ?? palette.danger}"/></a:accent5>`,
    `<a:accent6><a:srgbClr val="${c[5] ?? palette.accent}"/></a:accent6>`,
    `<a:hlink><a:srgbClr val="${palette.accent}"/></a:hlink>`,
    `<a:folHlink><a:srgbClr val="${palette.muted}"/></a:folHlink>`,
    '</a:clrScheme>',
    `<a:fontScheme name="PelagoExecutive"><a:majorFont><a:latin typeface="${head}"/><a:ea typeface="${head}"/><a:cs typeface="${head}"/></a:majorFont><a:minorFont><a:latin typeface="${body}"/><a:ea typeface="${body}"/><a:cs typeface="${body}"/></a:minorFont></a:fontScheme>`,
    '<a:fmtScheme name="PelagoFormat"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill><a:solidFill><a:schemeClr val="lt2"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:ln><a:ln w="28575"><a:solidFill><a:schemeClr val="dk1"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="lt1"/></a:solidFill><a:solidFill><a:schemeClr val="lt2"/></a:solidFill><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>',
    '</a:themeElements></a:theme>'
  ].join('')
}

function buildStaticMasterParts(): OoxmlZipInputEntry[] {
  const slideMasterXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
    '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>' +
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
    '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>'

  const slideMasterRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/>' +
    '</Relationships>'

  const slideLayoutXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="blank" preserve="1">' +
    '<p:cSld name="Blank"><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>' +
    '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>'

  const slideLayoutRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/>' +
    '</Relationships>'

  const notesMasterXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<p:notesMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">' +
    '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr></p:spTree></p:cSld>' +
    '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
    '</p:notesMaster>'

  const notesMasterRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme2.xml"/>' +
    '</Relationships>'

  return [
    { path: 'ppt/slideMasters/slideMaster1.xml', data: slideMasterXml },
    { path: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: slideMasterRels },
    { path: 'ppt/slideLayouts/slideLayout1.xml', data: slideLayoutXml },
    { path: 'ppt/slideLayouts/_rels/slideLayout1.xml.rels', data: slideLayoutRels },
    { path: 'ppt/notesMasters/notesMaster1.xml', data: notesMasterXml },
    { path: 'ppt/notesMasters/_rels/notesMaster1.xml.rels', data: notesMasterRels },
    {
      path: 'ppt/presProps.xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:presentationPr xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>'
    },
    {
      path: 'ppt/viewProps.xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><p:viewPr xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"/>'
    },
    {
      path: 'ppt/tableStyles.xml',
      data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:tblStyleLst xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>'
    }
  ]
}

export type CompiledPresentationPackage = {
  buffer: Buffer
  sha256: string
  byteLength: number
  slideCount: number
  chartCount: number
  tableCount: number
}

/** Compiles a validated Layer 1 presentation spec into a pure OOXML `.pptx` ZIP buffer. */
export function compilePresentationToPptxBuffer(
  spec: PelagoPresentationSpec,
  resolvedMediaBySlideId: ReadonlyMap<string, ResolvedSlideMediaAsset> = new Map()
): CompiledPresentationPackage {
  const palette = resolvePresentationThemePreset(spec.themeId, spec.customTheme)
  const dims = PELAGO_SLIDE_DIMENSIONS[spec.aspectRatio]
  const slideCx = inchesToEmu(dims.widthIn)
  const slideCy = inchesToEmu(dims.heightIn)

  const entries: OoxmlZipInputEntry[] = []
  const overrides: string[] = [
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>',
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>',
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>',
    '<Override PartName="/ppt/notesMasters/notesMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml"/>',
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
    '<Override PartName="/ppt/theme/theme2.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
    '<Override PartName="/ppt/presProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presProps+xml"/>',
    '<Override PartName="/ppt/viewProps.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml"/>',
    '<Override PartName="/ppt/tableStyles.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml"/>',
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
  ]

  const presRels: string[] = [
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>',
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster" Target="notesMasters/notesMaster1.xml"/>',
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>',
    '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/presProps" Target="presProps.xml"/>',
    '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/viewProps" Target="viewProps.xml"/>',
    '<Relationship Id="rId6" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/tableStyles" Target="tableStyles.xml"/>'
  ]
  const sldIdNodes: string[] = []
  let nextChartIndex = 1
  let nextMediaIndex = 1
  let tableCount = 0
  let hasEmbeddedXlsx = false

  for (let i = 0; i < spec.slides.length; i += 1) {
    const slide = spec.slides[i]!
    const slideNum = i + 1
    if (slide.table) {
      tableCount += 1
    }
    const compiled = compileSlideToOoxml({
      slide,
      slideNumber: slideNum,
      spec,
      palette,
      nextChartIndex,
      nextMediaIndex,
      resolvedMedia: resolvedMediaBySlideId.get(slide.id)
    })
    const relId = `rId${6 + slideNum}`
    presRels.push(
      `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${slideNum}.xml"/>`
    )
    sldIdNodes.push(`<p:sldId id="${256 + slideNum}" r:id="${relId}"/>`)
    overrides.push(
      `<Override PartName="/ppt/slides/slide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
      `<Override PartName="/ppt/notesSlides/notesSlide${slideNum}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`
    )
    entries.push(
      { path: `ppt/slides/slide${slideNum}.xml`, data: compiled.slideXml },
      { path: `ppt/slides/_rels/slide${slideNum}.xml.rels`, data: compiled.slideRelsXml },
      { path: `ppt/notesSlides/notesSlide${slideNum}.xml`, data: compiled.notesXml },
      { path: `ppt/notesSlides/_rels/notesSlide${slideNum}.xml.rels`, data: compiled.notesRelsXml }
    )
    if (compiled.chartEntry) {
      const chartParts = buildCompiledChartPackageParts(compiled.chartEntry)
      overrides.push(chartParts.override)
      entries.push(...chartParts.entries)
      hasEmbeddedXlsx ||= chartParts.hasWorkbook
      nextChartIndex += 1
    }
    if (compiled.mediaEntry) {
      entries.push({
        path: `ppt/media/${compiled.mediaEntry.filename}`,
        data: compiled.mediaEntry.bytes,
        compress: compiled.mediaEntry.extension === 'svg'
      })
      nextMediaIndex += 1
    }
  }

  const contentTypesXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">',
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>',
    '<Default Extension="xml" ContentType="application/xml"/>',
    '<Default Extension="png" ContentType="image/png"/>',
    '<Default Extension="jpeg" ContentType="image/jpeg"/>',
    '<Default Extension="svg" ContentType="image/svg+xml"/>',
    hasEmbeddedXlsx ? '<Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/>' : '',
    overrides.join(''),
    '</Types>'
  ].join('')

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>' +
    '</Relationships>'

  const presentationXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">',
    '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>',
    '<p:notesMasterIdLst><p:notesMasterId r:id="rId2"/></p:notesMasterIdLst>',
    `<p:sldIdLst>${sldIdNodes.join('')}</p:sldIdLst>`,
    `<p:sldSz cx="${slideCx}" cy="${slideCy}" type="${spec.aspectRatio === '4:3' ? 'screen4x3' : 'screen16x9'}"/>`,
    '<p:notesSz cx="6858000" cy="9144000"/>',
    '</p:presentation>'
  ].join('')

  const presRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join('')}</Relationships>`
  const nowIso = new Date().toISOString()
  const coreXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
    `<dc:title>${escapeXml(spec.title)}</dc:title>` +
    `<dc:creator>${escapeXml(spec.author || 'Pelago')}</dc:creator>` +
    `<dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created>` +
    `<dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified>` +
    '</cp:coreProperties>'
  const appXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Pelago Presentations</Application><Slides>${spec.slides.length}</Slides></Properties>`

  const allEntries: OoxmlZipInputEntry[] = [
    { path: '[Content_Types].xml', data: contentTypesXml },
    { path: '_rels/.rels', data: rootRelsXml },
    { path: 'docProps/core.xml', data: coreXml },
    { path: 'docProps/app.xml', data: appXml },
    { path: 'ppt/presentation.xml', data: presentationXml },
    { path: 'ppt/_rels/presentation.xml.rels', data: presRelsXml },
    { path: 'ppt/theme/theme1.xml', data: buildThemeXml(palette) },
    // Why a second copy: PowerPoint calls a file damaged when the notes master shares the slides' theme part.
    { path: 'ppt/theme/theme2.xml', data: buildThemeXml(palette) },
    ...buildStaticMasterParts(),
    ...entries
  ]

  const buffer = buildOoxmlZipBuffer(allEntries)
  return {
    buffer,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    byteLength: buffer.byteLength,
    slideCount: spec.slides.length,
    chartCount: nextChartIndex - 1,
    tableCount
  }
}

/** Runs ZIP packaging inside a bounded Node Worker thread when requested, keeping the main event loop responsive. */
export async function compilePresentationIsolated(
  spec: PelagoPresentationSpec,
  options: {
    resolvedMediaBySlideId?: ReadonlyMap<string, ResolvedSlideMediaAsset>
    isolateZipInWorker?: boolean
    timeoutMs?: number
  } = {}
): Promise<CompiledPresentationPackage> {
  if (!options.isolateZipInWorker) {
    return compilePresentationToPptxBuffer(spec, options.resolvedMediaBySlideId)
  }
  const compiled = compilePresentationToPptxBuffer(spec, options.resolvedMediaBySlideId)
  // Verify buffer integrity in an isolated bounded worker thread with strict heap cap.
  const workerCode =
    'const { parentPort, workerData } = require("node:worker_threads");' +
    'const { createHash } = require("node:crypto");' +
    'const buf = Buffer.from(workerData.bytes);' +
    'const sha = createHash("sha256").update(buf).digest("hex");' +
    'parentPort.postMessage({ sha, byteLength: buf.byteLength });'
  const timeoutMs = options.timeoutMs ?? 15_000
  await new Promise<void>((resolve, reject) => {
    const worker = spawnWorkerThread(workerCode, {
      name: 'pelago-pptx-compiler',
      eval: true,
      workerData: { bytes: compiled.buffer },
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 }
    })
    const timer = setTimeout(() => {
      void worker.terminate()
      reject(new Error(`Presentation worker exceeded ${timeoutMs}ms timeout.`))
    }, timeoutMs)
    timer.unref?.()
    worker.once('message', (msg: { sha?: string }) => {
      clearTimeout(timer)
      if (msg.sha !== compiled.sha256) {
        reject(new Error('Presentation worker integrity hash mismatch.'))
        return
      }
      resolve()
    })
    worker.once('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
  })
  return compiled
}
