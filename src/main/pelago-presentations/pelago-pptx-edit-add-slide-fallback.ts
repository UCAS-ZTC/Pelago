// Fallback slide builders for `add_slide`: Pelago summary-style decks and cloning the most similar slide.
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import {
  applySpanEdits,
  findDirectChildSpans,
  findElementSpans,
  type XmlTextEdit
} from '../pelago-office-files/pelago-docx-xml-span'
import { escapeOfficeXml } from '../pelago-office-files/pelago-office-xml'
import { allocateNextSlideShapeId, readSlideCanvasSize } from './pelago-pptx-edit-geometry'
import { resolvePartTargetPath, type PptxPackage } from './pelago-pptx-edit-package'
import { buildTextBoxXml } from './pelago-pptx-xml-helpers'

const EMU_PER_INCH = 914_400

const SKIP_SCAN = new Set(['Fallback'])
const PELAGO_DROP_NAMES = new Set(['grounding-footer', 'slide-subtitle', 'media-caption'])

function readThemeSummaryColors(pkg: PptxPackage): {
  bg: string
  fg: string
  surface: string
  border: string
  accent: string
  headFont: string
  bodyFont: string
} {
  const themeXml = pkg.readXml('ppt/theme/theme1.xml') ?? ''
  const clr = (tag: string, fallback: string): string => {
    const sp = findElementSpans(themeXml, new Set([tag]))[0]
    const srgb = sp
      ? findElementSpans(themeXml, new Set(['srgbClr']), { rangeStart: sp.openEnd, rangeEnd: sp.closeStart })[0]
      : undefined
    return (srgb ? extractXmlAttr(srgb.attrs, 'val') : null) ?? fallback
  }
  const fontOf = (tag: string, fallback: string): string => {
    const sp = findElementSpans(themeXml, new Set([tag]))[0]
    const latin = sp
      ? findElementSpans(themeXml, new Set(['latin']), { rangeStart: sp.openEnd, rangeEnd: sp.closeStart })[0]
      : undefined
    return (latin ? extractXmlAttr(latin.attrs, 'typeface') : null) ?? fallback
  }
  return {
    bg: clr('lt1', 'F8FAFC'),
    fg: clr('dk1', '0F172A'),
    surface: clr('lt2', 'FFFFFF'),
    border: 'CBD5E1',
    accent: clr('accent1', '4F46E5'),
    headFont: fontOf('majorFont', 'Segoe UI'),
    bodyFont: fontOf('minorFont', 'Segoe UI')
  }
}

function stripHyperlinkElements(xml: string): string {
  const edits: XmlTextEdit[] = findElementSpans(xml, new Set(['hlinkClick', 'hlinkHover'])).map((sp) => ({
    start: sp.start,
    end: sp.end,
    replacement: ''
  }))
  return edits.length > 0 ? applySpanEdits(xml, edits) : xml
}

/** Builds a new slide matching a Pelago-generated deck's `summary` slide styling and slide number shape. */
export function buildPelagoSummarySlideXml(
  pkg: PptxPackage,
  title: string,
  bullets: readonly string[] | undefined,
  newSlideNumber: number
): { slideXml: string; layoutPath: string; needsTitleFill: boolean; needsBodyFill: boolean } {
  const slides = pkg.listSlides()
  const palette = readThemeSummaryColors(pkg)
  const canvas = readSlideCanvasSize(pkg)
  const scaleX = canvas.cx / EMU_PER_INCH / 13.333
  const sx = (v: number): number => Number((v * scaleX).toFixed(3))

  const sourceSlide =
    slides.find((s) => {
      const x = pkg.readXml(s.partPath) ?? ''
      return x.includes('name="slide-body"') && x.includes('prst="roundRect"')
    }) ??
    slides.find((s) => {
      const x = pkg.readXml(s.partPath) ?? ''
      return x.includes('name="slide-title"') && x.includes('name="slide-body"')
    }) ??
    slides.find((s) => (pkg.readXml(s.partPath) ?? '').includes('name="slide-title"'))

  const refSlide = sourceSlide ?? slides[0]!
  const layoutRel = pkg
    .readPartRels(refSlide.partPath)
    .find((r) => r.targetMode !== 'External' && r.type.toLowerCase().endsWith('/slidelayout'))
  const layoutPath = layoutRel
    ? resolvePartTargetPath(refSlide.partPath, layoutRel.target)
    : 'ppt/slideLayouts/slideLayout1.xml'

  const srcXml = sourceSlide ? (pkg.readXml(sourceSlide.partPath) ?? '') : ''
  const bgEl = findElementSpans(srcXml, new Set(['bg']))[0]
  const bgSrgb = bgEl
    ? findElementSpans(srcXml, new Set(['srgbClr']), { rangeStart: bgEl.openEnd, rangeEnd: bgEl.closeStart })[0]
    : undefined
  const bgHex = (bgSrgb ? extractXmlAttr(bgSrgb.attrs, 'val') : null) ?? palette.bg

  const keepNames = new Set(['top-accent', 'slide-title', 'slide-number'])
  const keptShapes: string[] = []
  let clonedTitle = false
  let clonedBody = false
  if (srcXml) {
    const spTree = findElementSpans(srcXml, new Set(['spTree']), { skipLocalNames: SKIP_SCAN })[0]
    if (spTree) {
      for (const ch of findDirectChildSpans(srcXml, spTree.openEnd, spTree.closeStart)) {
        if (ch.localName !== 'sp') {
          continue
        }
        const cNvPr = findElementSpans(srcXml, new Set(['cNvPr']), { rangeStart: ch.openEnd, rangeEnd: ch.closeStart })[0]
        const name = (cNvPr ? extractXmlAttr(cNvPr.attrs, 'name') : null)?.trim() ?? ''
        if (PELAGO_DROP_NAMES.has(name)) {
          continue
        }
        if (keepNames.has(name)) {
          if (name === 'slide-title') {
            clonedTitle = true
          }
          keptShapes.push(stripHyperlinkElements(srcXml.slice(ch.start, ch.end)))
        } else if (name === 'slide-body' && bullets && bullets.length > 0) {
          clonedBody = true
          // Widen cloned slide-body to full width in case the source slide was narrowed beside media.
          const widened = stripHyperlinkElements(srcXml.slice(ch.start, ch.end)).replace(
            /(<a:ext\b[^>]*\bcx=")\d+(")/,
            `$1${Math.round(sx(11.8) * 914_400)}$2`
          )
          keptShapes.push(widened)
        }
      }
    }
  }

  let nextId = allocateNextSlideShapeId(keptShapes.join(''))
  if (!keptShapes.some((s) => s.includes('name="top-accent"'))) {
    keptShapes.unshift(
      `<p:sp><p:nvSpPr><p:cNvPr id="${nextId++}" name="top-accent"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${canvas.cx}" cy="${Math.round(0.08 * 914_400)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="${escapeOfficeXml(palette.accent)}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>`
    )
  }
  if (!clonedTitle) {
    keptShapes.push(
      buildTextBoxXml({
        shapeId: nextId++,
        name: 'slide-title',
        rect: { x: sx(0.72), y: 0.42, w: sx(11.8), h: 0.8 },
        paragraphs: [{ text: title, fontFace: palette.headFont, fontSizePt: 26, color: palette.fg, bold: true }]
      })
    )
  }
  if (bullets && bullets.length > 0 && !clonedBody) {
    keptShapes.push(
      buildTextBoxXml({
        shapeId: nextId++,
        name: 'slide-body',
        rect: { x: sx(0.72), y: 1.38, w: sx(11.8), h: 4.95 },
        paragraphs: bullets.map((text) => ({
          text,
          fontFace: palette.bodyFont,
          fontSizePt: 16,
          color: palette.fg,
          bulletChar: '\u2022',
          spaceAfterPt: 10,
          lineSpacingPct: 122
        })),
        fillHex: palette.surface,
        borderHex: palette.border,
        rounded: true,
        padIn: 0.18
      })
    )
  }
  if (!keptShapes.some((s) => s.includes('name="slide-number"'))) {
    keptShapes.push(
      buildTextBoxXml({
        shapeId: nextId++,
        name: 'slide-number',
        rect: { x: sx(11.4), y: 6.88, w: sx(1.2), h: 0.36 },
        paragraphs: [
          { text: String(newSlideNumber), slideNumber: true, fontFace: palette.bodyFont, fontSizePt: 9, color: palette.fg, align: 'r' }
        ],
        padIn: 0.02
      })
    )
  }

  const slideXml = [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">',
    `<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${escapeOfficeXml(bgHex)}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>`,
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>',
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>',
    keptShapes.join(''),
    '</p:spTree></p:cSld>',
    '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>',
    '</p:sld>'
  ].join('')
  return { slideXml, layoutPath, needsTitleFill: clonedTitle, needsBodyFill: clonedBody }
}

/** Clones the closest matching existing slide and clears charts/pictures/tables/extra shapes when no layout fits. */
export function cloneMostSimilarSlide(
  pkg: PptxPackage,
  hasBullets: boolean
): { slideXml: string; layoutPath: string; sourceSlidePath: string } {
  const slides = pkg.listSlides()
  let best = slides.at(-1)!
  let bestScore = -1_000
  for (const s of slides) {
    const xml = pkg.readXml(s.partPath) ?? ''
    const hasPic = /<p:pic\b/.test(xml)
    const hasFrame = /<p:graphicFrame\b/.test(xml)
    const hasTitle = /<p:ph\b[^>]*\btype="(?:title|ctrTitle)"/.test(xml)
    const hasBody = /<p:ph\b(?![^>]*\btype="(?:title|ctrTitle|dt|ftr|sldNum|hdr|pic|tbl|chart)")/.test(xml)
    let score = (hasTitle ? 20 : 0) + (hasBullets ? (hasBody ? 30 : 0) : hasBody ? -10 : 15)
    if (hasPic) { score -= 15 }
    if (hasFrame) { score -= 20 }
    if (score > bestScore) {
      bestScore = score
      best = s
    }
  }
  const srcXml = pkg.readXml(best.partPath) ?? ''
  const layoutRel = pkg
    .readPartRels(best.partPath)
    .find((r) => r.targetMode !== 'External' && r.type.toLowerCase().endsWith('/slidelayout'))
  const layoutPath = layoutRel
    ? resolvePartTargetPath(best.partPath, layoutRel.target)
    : 'ppt/slideLayouts/slideLayout1.xml'

  const spTree = findElementSpans(srcXml, new Set(['spTree']), { skipLocalNames: SKIP_SCAN })[0]
  if (!spTree) {
    return { slideXml: stripHyperlinkElements(srcXml), layoutPath, sourceSlidePath: best.partPath }
  }
  const edits: XmlTextEdit[] = []
  let keptTitle = false
  let keptBody = false
  for (const ch of findDirectChildSpans(srcXml, spTree.openEnd, spTree.closeStart)) {
    if (ch.localName === 'nvGrpSpPr' || ch.localName === 'grpSpPr') {
      continue
    }
    if (ch.localName !== 'sp') {
      edits.push({ start: ch.start, end: ch.end, replacement: '' })
      continue
    }
    const ph = findElementSpans(srcXml, new Set(['ph']), { rangeStart: ch.openEnd, rangeEnd: ch.closeStart })[0]
    const phType = ph ? extractXmlAttr(ph.attrs, 'type') : null
    if (phType === 'dt' || phType === 'ftr' || phType === 'sldNum') {
      continue
    }
    if (phType === 'title' || phType === 'ctrTitle') {
      keptTitle = true
      continue
    }
    const hasTxBody = /<p:txBody\b/.test(srcXml.slice(ch.openEnd, ch.closeStart))
    if (!keptTitle && hasTxBody && phType === null) {
      keptTitle = true
      continue
    }
    if (hasBullets && !keptBody && (ph !== undefined || hasTxBody)) {
      keptBody = true
      continue
    }
    edits.push({ start: ch.start, end: ch.end, replacement: '' })
  }
  for (const timing of findElementSpans(srcXml, new Set(['timing']))) {
    edits.push({ start: timing.start, end: timing.end, replacement: '' })
  }
  return { slideXml: stripHyperlinkElements(applySpanEdits(srcXml, edits)), layoutPath, sourceSlidePath: best.partPath }
}
