// Slide geometry and placeholder inheritance resolver along slide -> slideLayout -> slideMaster.
import { decodeXmlEntities, extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import {
  findDirectChildSpans,
  findElementSpans,
  type XmlSpan
} from '../pelago-office-files/pelago-docx-xml-span'
import { resolvePartTargetPath, type PptxPackage } from './pelago-pptx-edit-package'
import { rectsOverlap, type EmuRect } from './pelago-pptx-edit-rect'

export { findLargestEmptyRect, fitRectInBox, rectsOverlap, type EmuRect } from './pelago-pptx-edit-rect'

export type SlideShapeRole = 'chrome' | 'title' | 'body_text' | 'empty_placeholder' | 'fixed_obstacle'

export type SlideLayoutShape = {
  tag: 'sp' | 'pic' | 'graphicFrame' | 'grpSp' | 'cxnSp'
  span: XmlSpan
  spPrSpan: XmlSpan | null
  shapeId: string
  name: string
  role: SlideShapeRole
  kindLabel: string
  phType: string | null
  phIdx: string | null
  phRawAttrs: string | null
  rect: EmuRect | null
  hasExplicitXfrm: boolean
  textLen: number
}

export type PlaceholderSlot = {
  rect: EmuRect
  phType: string | null
  phIdx: string | null
  phRawAttrs: string
  materializedSpan: XmlSpan | null
}

type RawPlaceholderDef = {
  phType: string | null
  phIdx: string | null
  phRawAttrs: string
  rect: EmuRect | null
}

const SKIP_SCAN = new Set(['Fallback'])
const TITLE_PH_TYPES = new Set(['title', 'ctrTitle'])
const CHROME_PH_TYPES = new Set(['dt', 'ftr', 'sldNum', 'hdr'])
const PIC_OR_CONTENT_PH_TYPES = new Set(['pic', 'obj', 'body'])
const TITLE_NAME_RE = /^(?:slide-title|cover-title|title\b|\u6807\u9898|\u6a19\u984c)/i
const BODY_NAME_RE = /^(?:slide-body|kpi-takeaways|chart-insights|col-left|col-right|content placeholder|text placeholder|\u5185\u5bb9\u5360\u4f4d\u7b26|\u6587\u672c\u5360\u4f4d\u7b26)/i
const CHROME_NAME_RE = /^(?:slide-number|grounding-footer|top-accent|cover-bar|quote-bar|timeline-axis)$/i
const DEFAULT_CANVAS_CX = 12_192_000
const DEFAULT_CANVAS_CY = 6_858_000

function parseIntAttr(attrs: string, name: string): number | null {
  const raw = extractXmlAttr(attrs, name)
  if (!raw) { return null }
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) ? n : null
}

/** Reads `<p:sldSz cx cy/>` from `ppt/presentation.xml` (defaults to 16:9 widescreen). */
export function readSlideCanvasSize(pkg: PptxPackage): { cx: number; cy: number } {
  const presXml = pkg.readXml(pkg.mainPartPath) ?? ''
  const sldSz = findElementSpans(presXml, new Set(['sldSz']), { skipLocalNames: SKIP_SCAN })[0]
  const cx = sldSz ? parseIntAttr(sldSz.attrs, 'cx') : null
  const cy = sldSz ? parseIntAttr(sldSz.attrs, 'cy') : null
  return { cx: cx && cx > 0 ? cx : DEFAULT_CANVAS_CX, cy: cy && cy > 0 ? cy : DEFAULT_CANVAS_CY }
}

export function extractXfrmRect(xml: string, container: XmlSpan | null | undefined): EmuRect | null {
  if (!container || container.selfClosing) { return null }
  const xfrm =
    container.localName === 'xfrm'
      ? container
      : findDirectChildSpans(xml, container.openEnd, container.closeStart).find((c) => c.localName === 'xfrm')
  if (!xfrm || xfrm.selfClosing) { return null }
  let x: number | null = null
  let y: number | null = null
  let cx: number | null = null
  let cy: number | null = null
  for (const child of findDirectChildSpans(xml, xfrm.openEnd, xfrm.closeStart)) {
    if (child.localName === 'off') {
      x = parseIntAttr(child.attrs, 'x')
      y = parseIntAttr(child.attrs, 'y')
    } else if (child.localName === 'ext') {
      cx = parseIntAttr(child.attrs, 'cx')
      cy = parseIntAttr(child.attrs, 'cy')
    }
  }
  if (x === null || y === null || cx === null || cy === null || cx <= 0 || cy <= 0) { return null }
  return { x, y, cx, cy }
}

function collectPlaceholdersFromPart(xml: string): RawPlaceholderDef[] {
  const spTree = findElementSpans(xml, new Set(['spTree']), { skipLocalNames: SKIP_SCAN })[0]
  if (!spTree) { return [] }
  const out: RawPlaceholderDef[] = []
  for (const child of findDirectChildSpans(xml, spTree.openEnd, spTree.closeStart)) {
    if (child.localName !== 'sp' && child.localName !== 'pic') { continue }
    const sub = findDirectChildSpans(xml, child.openEnd, child.closeStart)
    const nv = sub.find((c) => c.localName === 'nvSpPr' || c.localName === 'nvPicPr')
    const spPr = sub.find((c) => c.localName === 'spPr')
    const ph = nv
      ? findElementSpans(xml, new Set(['ph']), { rangeStart: nv.openEnd, rangeEnd: nv.closeStart })[0]
      : undefined
    if (!ph) { continue }
    out.push({
      phType: extractXmlAttr(ph.attrs, 'type'),
      phIdx: extractXmlAttr(ph.attrs, 'idx'),
      phRawAttrs: ph.attrs.trim(),
      rect: extractXfrmRect(xml, spPr)
    })
  }
  return out
}

function mapPlaceholderTypeToMaster(phType: string | null): string {
  if (!phType || phType === 'obj' || phType === 'pic' || phType === 'subTitle' || phType === 'tbl' || phType === 'chart') {
    return 'body'
  }
  return phType === 'ctrTitle' ? 'title' : phType
}

function loadLayoutAndMasterPlaceholders(
  pkg: PptxPackage,
  slidePath: string
): { layoutPhs: RawPlaceholderDef[]; masterPhs: RawPlaceholderDef[] } {
  const layoutRel = pkg
    .readPartRels(slidePath)
    .find((r) => r.targetMode !== 'External' && r.type.toLowerCase().endsWith('/slidelayout'))
  if (!layoutRel) { return { layoutPhs: [], masterPhs: [] } }
  const layoutPath = resolvePartTargetPath(slidePath, layoutRel.target)
  const layoutXml = pkg.readXml(layoutPath)
  const layoutPhs = layoutXml ? collectPlaceholdersFromPart(layoutXml) : []

  const masterRel = pkg
    .readPartRels(layoutPath)
    .find((r) => r.targetMode !== 'External' && r.type.toLowerCase().endsWith('/slidemaster'))
  if (!masterRel) { return { layoutPhs, masterPhs: [] } }
  const masterPath = resolvePartTargetPath(layoutPath, masterRel.target)
  const masterXml = pkg.readXml(masterPath)
  return { layoutPhs, masterPhs: masterXml ? collectPlaceholdersFromPart(masterXml) : [] }
}

function resolveInheritedPlaceholderRect(
  phType: string | null,
  phIdx: string | null,
  layoutPhs: readonly RawPlaceholderDef[],
  masterPhs: readonly RawPlaceholderDef[]
): EmuRect | null {
  const layoutMatch =
    (phIdx !== null ? layoutPhs.find((p) => p.phIdx === phIdx) : undefined) ??
    (phType !== null ? layoutPhs.find((p) => p.phType === phType) : undefined) ??
    (phType === null && phIdx === null
      ? layoutPhs.find((p) => p.phType === null || p.phType === 'body' || p.phType === 'obj')
      : undefined)
  if (layoutMatch?.rect) { return layoutMatch.rect }
  const effectiveType = layoutMatch?.phType ?? phType
  const masterType = mapPlaceholderTypeToMaster(effectiveType)
  return (
    masterPhs.find((p) => p.phType === effectiveType && p.rect !== null)?.rect ??
    masterPhs.find((p) => p.phType === masterType && p.rect !== null)?.rect ??
    (phIdx !== null ? masterPhs.find((p) => p.phIdx === phIdx && p.rect !== null)?.rect : undefined) ??
    null
  )
}

function extractShapeTextLength(xml: string, txBody: XmlSpan | undefined): number {
  if (!txBody || txBody.selfClosing) { return 0 }
  let text = ''
  for (const t of findElementSpans(xml, new Set(['t']), { rangeStart: txBody.openEnd, rangeEnd: txBody.closeStart })) {
    if (!t.selfClosing) { text += decodeXmlEntities(xml.slice(t.openEnd, t.closeStart)) }
  }
  return text.trim().length
}

/** Scans all top-level shapes on a slide, resolving inherited placeholder bounds along slide -> layout -> master. */
export function scanSlideLayoutShapes(
  pkg: PptxPackage,
  slidePath: string,
  slideXml: string,
  canvas: { cx: number; cy: number }
): { shapes: SlideLayoutShape[]; emptyPlaceholders: PlaceholderSlot[] } {
  const spTree = findElementSpans(slideXml, new Set(['spTree']), { skipLocalNames: SKIP_SCAN })[0]
  const { layoutPhs, masterPhs } = loadLayoutAndMasterPlaceholders(pkg, slidePath)
  const shapes: SlideLayoutShape[] = []
  const usedPhIndices = new Set<string>()
  const usedPhTypesNoIdx = new Set<string>()
  const slideArea = canvas.cx * canvas.cy

  const visit = (start: number, end: number): void => {
    for (const child of findDirectChildSpans(slideXml, start, end)) {
      if (SKIP_SCAN.has(child.localName)) { continue }
      if (child.localName === 'AlternateContent') {
        const choice = findDirectChildSpans(slideXml, child.openEnd, child.closeStart).find((c) => c.localName === 'Choice')
        if (choice) { visit(choice.openEnd, choice.closeStart) }
        continue
      }
      if (child.localName !== 'sp' && child.localName !== 'pic' && child.localName !== 'graphicFrame' && child.localName !== 'grpSp' && child.localName !== 'cxnSp') {
        continue
      }
      const sub = findDirectChildSpans(slideXml, child.openEnd, child.closeStart)
      const nv = sub.find((c) => c.localName.startsWith('nv') && c.localName.endsWith('Pr'))
      const cNvPr = nv ? findElementSpans(slideXml, new Set(['cNvPr']), { rangeStart: nv.openEnd, rangeEnd: nv.closeStart })[0] : undefined
      const ph = nv ? findElementSpans(slideXml, new Set(['ph']), { rangeStart: nv.openEnd, rangeEnd: nv.closeStart })[0] : undefined
      const shapeId = (cNvPr ? extractXmlAttr(cNvPr.attrs, 'id') : null)?.trim() ?? ''
      const name = (cNvPr ? extractXmlAttr(cNvPr.attrs, 'name') : null)?.trim() ?? ''
      const phType = ph ? extractXmlAttr(ph.attrs, 'type') : null
      const phIdx = ph ? extractXmlAttr(ph.attrs, 'idx') : null
      const phRawAttrs = ph ? ph.attrs.trim() : null
      if (ph) {
        if (phIdx !== null) { usedPhIndices.add(phIdx) }
        else if (phType !== null) { usedPhTypesNoIdx.add(phType) }
      }
      const spPr = sub.find((c) => c.localName === 'spPr' || c.localName === 'grpSpPr') ?? null
      const frameXfrm = child.localName === 'graphicFrame' ? sub.find((c) => c.localName === 'xfrm') ?? null : null
      const directRect = extractXfrmRect(slideXml, frameXfrm ?? spPr)
      const rect = directRect ?? (ph ? resolveInheritedPlaceholderRect(phType, phIdx, layoutPhs, masterPhs) : null)

      if (child.localName !== 'sp') {
        const hasTbl = child.localName === 'graphicFrame' && findElementSpans(slideXml, new Set(['tbl']), { rangeStart: child.openEnd, rangeEnd: child.closeStart }).length > 0
        const hasChart = child.localName === 'graphicFrame' && findElementSpans(slideXml, new Set(['chart']), { rangeStart: child.openEnd, rangeEnd: child.closeStart }).length > 0
        const thinCxn = child.localName === 'cxnSp' && rect !== null && (rect.cx < 120_000 || rect.cy < 120_000)
        shapes.push({
          tag: child.localName,
          span: child,
          spPrSpan: spPr,
          shapeId,
          name,
          role: thinCxn ? 'chrome' : 'fixed_obstacle',
          kindLabel: child.localName === 'pic' ? 'picture' : hasTbl ? 'table' : hasChart ? 'chart' : child.localName === 'grpSp' ? 'grouped shape' : child.localName === 'cxnSp' ? 'connector' : 'graphic',
          phType,
          phIdx,
          phRawAttrs,
          rect,
          hasExplicitXfrm: directRect !== null,
          textLen: 0
        })
        continue
      }

      const txBody = sub.find((c) => c.localName === 'txBody')
      const textLen = extractShapeTextLength(slideXml, txBody)
      let role: SlideShapeRole = 'fixed_obstacle'
      let kindLabel = 'text box'
      if (
        (phType !== null && CHROME_PH_TYPES.has(phType)) ||
        CHROME_NAME_RE.test(name) ||
        (textLen === 0 && !ph && rect !== null && (rect.cx * rect.cy >= slideArea * 0.85 || rect.cx < 180_000 || rect.cy < 180_000))
      ) {
        role = 'chrome'
        kindLabel = 'decoration'
      } else if ((phType !== null && TITLE_PH_TYPES.has(phType)) || TITLE_NAME_RE.test(name)) {
        role = 'title'
        kindLabel = 'title'
      } else if (ph && textLen === 0 && (phType === null || PIC_OR_CONTENT_PH_TYPES.has(phType))) {
        role = 'empty_placeholder'
        kindLabel = phType === 'pic' ? 'empty picture placeholder' : 'empty content placeholder'
      } else if (
        txBody &&
        textLen > 0 &&
        (phType === 'body' || phType === 'obj' || (ph !== undefined && phType === null) || BODY_NAME_RE.test(name) || (rect !== null && rect.cx >= canvas.cx * 0.28 && rect.cy >= canvas.cy * 0.14))
      ) {
        role = 'body_text'
        kindLabel = 'body text box'
      } else if (textLen === 0 && !ph) {
        kindLabel = 'shape'
      }
      shapes.push({ tag: 'sp', span: child, spPrSpan: spPr, shapeId, name, role, kindLabel, phType, phIdx, phRawAttrs, rect, hasExplicitXfrm: directRect !== null, textLen })
    }
  }
  if (spTree) { visit(spTree.openEnd, spTree.closeStart) }

  const occupiedRects = shapes.filter((s) => s.role !== 'chrome' && s.role !== 'empty_placeholder' && s.rect !== null).map((s) => s.rect!)
  const emptyPlaceholders: PlaceholderSlot[] = shapes
    .filter((s) => s.role === 'empty_placeholder' && s.rect !== null)
    .map((s) => ({ rect: s.rect!, phType: s.phType, phIdx: s.phIdx, phRawAttrs: s.phRawAttrs ?? '', materializedSpan: s.span }))

  for (const lp of layoutPhs) {
    if (lp.phType !== null && !PIC_OR_CONTENT_PH_TYPES.has(lp.phType)) { continue }
    const used = lp.phIdx !== null ? usedPhIndices.has(lp.phIdx) : lp.phType !== null && usedPhTypesNoIdx.has(lp.phType)
    if (used) { continue }
    const resolvedRect = lp.rect ?? resolveInheritedPlaceholderRect(lp.phType, lp.phIdx, layoutPhs, masterPhs)
    if (!resolvedRect || occupiedRects.some((occ) => rectsOverlap(resolvedRect, occ))) { continue }
    emptyPlaceholders.push({ rect: resolvedRect, phType: lp.phType, phIdx: lp.phIdx, phRawAttrs: lp.phRawAttrs, materializedSpan: null })
  }
  emptyPlaceholders.sort((a, b) => (a.phType === 'pic' ? 0 : 1) - (b.phType === 'pic' ? 0 : 1))
  return { shapes, emptyPlaceholders }
}

/** Allocates the next unused positive integer `cNvPr id` across the entire slide XML. */
export function allocateNextSlideShapeId(slideXml: string): number {
  let maxId = 1
  for (const el of findElementSpans(slideXml, new Set(['cNvPr']))) {
    const id = parseIntAttr(el.attrs, 'id')
    if (id !== null && id > maxId) { maxId = id }
  }
  return maxId + 1
}
