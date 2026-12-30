// Compiles one Layer 1 slide into valid OOXML slide XML, relationships, notes trail, and chart/media parts.
import {
  getPresentationLayoutContract,
  PELAGO_SLIDE_DIMENSIONS,
  type PelagoPresentationThemePalette
} from '../../shared/pelago-presentations/pelago-presentation-themes'
import type {
  PelagoPresentationSlideSpec,
  PelagoPresentationSpec
} from '../../shared/pelago-presentations/pelago-presentation-types'
import { emitSlideBodyShapes } from './pelago-pptx-layout-shapes'
import {
  buildAccentShapeXml,
  buildNotesSlideXml,
  buildPictureXml,
  buildTextBoxXml,
  escapeXml,
  formatCitationFooterText,
  type BoxRect
} from './pelago-pptx-xml-helpers'
import { fitPictureInRect, type ResolvedSlideMediaAsset } from './pelago-pptx-slide-picture'

export type { ResolvedSlideMediaAsset } from './pelago-pptx-slide-picture'

export type CompiledSlideBundle = {
  slideNumber: number
  slideXml: string
  slideRelsXml: string
  notesXml: string
  notesRelsXml: string
  chartEntry?: { index: number; xml: string; workbookBytes?: Buffer }
  mediaEntry?: {
    filename: string
    extension: ResolvedSlideMediaAsset['extension']
    bytes: Uint8Array
  }
}

type SlideRel = { id: string; type: string; target: string }

function buildRelsXml(rels: readonly SlideRel[]): string {
  const items = rels
    .map(
      (r) =>
        `<Relationship Id="${escapeXml(r.id)}" Type="${escapeXml(r.type)}" Target="${escapeXml(r.target)}"/>`
    )
    .join('')
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items}</Relationships>`
}

/** Compiles one Layer 1 slide into valid OOXML slide XML, relationships, notes trail, and optional chart/media parts. */
export function compileSlideToOoxml(args: {
  slide: PelagoPresentationSlideSpec
  slideNumber: number
  spec: PelagoPresentationSpec
  palette: PelagoPresentationThemePalette
  nextChartIndex: number
  nextMediaIndex: number
  resolvedMedia?: ResolvedSlideMediaAsset
}): CompiledSlideBundle {
  const { slide, slideNumber, spec, resolvedMedia } = args
  // Why: text in the slide's own colours must stay readable on the cards too.
  const palette = slide.overrides?.background
    ? { ...args.palette, surface: slide.overrides.background }
    : args.palette
  const dims = PELAGO_SLIDE_DIMENSIONS[spec.aspectRatio]
  const scaleX = dims.widthIn / 13.333
  const sx = (v: number) => Number((v * scaleX).toFixed(3))
  const contract = getPresentationLayoutContract(slide.layout)
  const bg = slide.overrides?.background ?? palette.background
  const fg = slide.overrides?.foreground ?? palette.foreground
  const accent = slide.overrides?.accent ?? palette.accent
  const titlePt = slide.overrides?.titleFontPt ?? contract.recommendedTitlePt
  const bodyPt = slide.overrides?.bodyFontPt ?? contract.recommendedBodyPt
  const compact = slide.overrides?.compactSpacing === true || spec.design.density === 'dense'

  let shapeId = 2
  const nextId = () => shapeId++
  const shapes: string[] = []
  const rels: SlideRel[] = [
    {
      id: 'rId1',
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout',
      target: '../slideLayouts/slideLayout1.xml'
    },
    {
      id: 'rId2',
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide',
      target: `../notesSlides/notesSlide${slideNumber}.xml`
    }
  ]

  let chartEntry: CompiledSlideBundle['chartEntry']
  let mediaEntry: CompiledSlideBundle['mediaEntry']

  const attachMediaInRect = (rect: BoxRect): void => {
    if (!resolvedMedia) {
      return
    }
    const relId = `rId${rels.length + 1}`
    const filename = `media${args.nextMediaIndex}.${resolvedMedia.extension}`
    rels.push({
      id: relId,
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image',
      target: `../media/${filename}`
    })
    mediaEntry = { filename, extension: resolvedMedia.extension, bytes: resolvedMedia.bytes }
    const caption = slide.media?.caption
    const place = fitPictureInRect(
      caption ? { ...rect, h: rect.h - 0.45 } : rect,
      resolvedMedia.size
    )
    shapes.push(
      buildPictureXml({
        shapeId: nextId(),
        name: `media-${slide.id}`,
        altText: resolvedMedia.altText,
        relId,
        rect: place
      })
    )
    if (caption) {
      shapes.push(
        buildTextBoxXml({
          shapeId: nextId(),
          name: 'media-caption',
          rect: { x: rect.x, y: place.y + place.h + 0.05, w: rect.w, h: 0.4 },
          paragraphs: [
            {
              text: caption,
              fontFace: palette.bodyFontFace,
              fontSizePt: 12,
              color: slide.overrides?.foreground ?? palette.muted,
              align: 'ctr'
            }
          ]
        })
      )
    }
  }

  const registerChart = (xml: string, workbookBytes?: Buffer): string => {
    const relId = `rId${rels.length + 1}`
    rels.push({
      id: relId,
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart',
      target: `../charts/chart${args.nextChartIndex}.xml`
    })
    chartEntry = { index: args.nextChartIndex, xml, ...(workbookBytes ? { workbookBytes } : {}) }
    return relId
  }

  if (slide.layout === 'cover') {
    shapes.push(
      buildAccentShapeXml({
        shapeId: nextId(),
        name: 'cover-bar',
        rect: { x: sx(0.85), y: 1.55, w: sx(1.2), h: 0.1 },
        fillHex: accent
      }),
      buildTextBoxXml({
        shapeId: nextId(),
        name: 'cover-title',
        rect: { x: sx(0.85), y: 1.85, w: sx(11.4), h: 1.9 },
        paragraphs: [
          { text: slide.title, fontFace: palette.headFontFace, fontSizePt: titlePt, color: fg, bold: true }
        ]
      })
    )
    if (slide.subtitle || spec.subtitle) {
      shapes.push(
        buildTextBoxXml({
          shapeId: nextId(),
          name: 'cover-subtitle',
          rect: { x: sx(0.85), y: 3.9, w: sx(10.5), h: 1.05 },
          paragraphs: [
            {
              text: slide.subtitle ?? spec.subtitle ?? '',
              fontFace: palette.bodyFontFace,
              fontSizePt: bodyPt,
              color: palette.muted
            }
          ]
        })
      )
    }
    // "Pelago" stands there when nobody was named; the owner's partners need not read it.
    const metaLine = [spec.company, spec.author === 'Pelago' ? '' : spec.author].filter(Boolean).join('  |  ')
    if (metaLine) {
      shapes.push(
        buildTextBoxXml({
          shapeId: nextId(),
          name: 'cover-meta',
          rect: { x: sx(0.85), y: 5.55, w: sx(8.5), h: 0.55 },
          paragraphs: [{ text: metaLine, fontFace: palette.bodyFontFace, fontSizePt: 13, color: palette.muted }]
        })
      )
    }
  } else {
    shapes.push(
      buildAccentShapeXml({
        shapeId: nextId(),
        name: 'top-accent',
        rect: { x: 0, y: 0, w: dims.widthIn, h: 0.08 },
        fillHex: accent
      }),
      buildTextBoxXml({
        shapeId: nextId(),
        name: 'slide-title',
        rect: { x: sx(0.72), y: 0.42, w: sx(11.8), h: 0.8 },
        paragraphs: [
          { text: slide.title, fontFace: palette.headFontFace, fontSizePt: titlePt, color: fg, bold: true }
        ]
      })
    )
    if (slide.subtitle) {
      shapes.push(
        buildTextBoxXml({
          shapeId: nextId(),
          name: 'slide-subtitle',
          rect: { x: sx(0.72), y: 1.15, w: sx(11.6), h: 0.4 },
          paragraphs: [{ text: slide.subtitle, fontFace: palette.bodyFontFace, fontSizePt: 13, color: palette.muted }]
        })
      )
    }
    emitSlideBodyShapes({
      slide,
      palette,
      fg,
      accent,
      bodyPt,
      compact,
      contentY: slide.subtitle ? 1.62 : 1.38,
      sx,
      nextId,
      shapes,
      attachMediaInRect,
      hasMedia: Boolean(resolvedMedia),
      registerChart
    })
  }

  const footerText = formatCitationFooterText(slide.citations, slide.title)
  if (footerText) {
    shapes.push(
      buildTextBoxXml({
        shapeId: nextId(),
        name: 'grounding-footer',
        rect: { x: sx(0.72), y: 6.88, w: sx(10.5), h: 0.36 },
        paragraphs: [{ text: footerText, fontFace: palette.bodyFontFace, fontSizePt: 9, color: palette.muted }],
        padIn: 0.02
      })
    )
  }
  shapes.push(
    buildTextBoxXml({
      shapeId: nextId(),
      name: 'slide-number',
      rect: { x: sx(11.4), y: 6.88, w: sx(1.2), h: 0.36 },
      paragraphs: [
        { text: String(slideNumber), slideNumber: true, fontFace: palette.bodyFontFace, fontSizePt: 9, color: slide.overrides?.foreground ?? palette.muted, align: 'r' }
      ],
      padIn: 0.02
    })
  )

  const slideXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">',
    `<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${escapeXml(bg)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>`,
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>',
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>',
    shapes.join(''),
    '</p:spTree></p:cSld>',
    '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>',
    '</p:sld>'
  ].join('')

  const notesRelsXml = buildRelsXml([
    {
      id: 'rId1',
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesMaster',
      target: '../notesMasters/notesMaster1.xml'
    },
    {
      id: 'rId2',
      type: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide',
      target: `../slides/slide${slideNumber}.xml`
    }
  ])

  return {
    slideNumber,
    slideXml,
    slideRelsXml: buildRelsXml(rels),
    notesXml: buildNotesSlideXml({
      slideNumber,
      speakerNotes: slide.speakerNotes,
      citations: slide.citations
    }),
    notesRelsXml,
    ...(chartEntry ? { chartEntry } : {}),
    ...(mediaEntry ? { mediaEntry } : {})
  }
}
