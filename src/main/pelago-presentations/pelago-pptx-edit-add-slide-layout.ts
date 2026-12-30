// Structural slide-layout discovery and placeholder-type classifier for `add_slide` (language-independent).
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { findDirectChildSpans, findElementSpans } from '../pelago-office-files/pelago-docx-xml-span'
import { OfficeInputError } from '../pelago-office-files/pelago-office-xml'
import { resolvePartTargetPath, type PptxPackage } from './pelago-pptx-edit-package'

const SKIP_SCAN = new Set(['Fallback'])
const TITLE_PH_TYPES = new Set(['title', 'ctrTitle'])
const CHROME_PH_TYPES = new Set(['dt', 'ftr', 'sldNum', 'hdr'])
const BODY_PH_TYPES = new Set(['body', 'obj'])

export type LayoutPlaceholderSpec = {
  phType: string | null
  phIdx: string | null
  phSz: string | null
  phAttrs: string
  name: string
  isVertical: boolean
}

export type InspectedSlideLayout = {
  partPath: string
  name: string
  layoutType: string
  titlePh: LayoutPlaceholderSpec | null
  bodyPhs: LayoutPlaceholderSpec[]
  otherContentCount: number
  usedBySlideCount: number
}

export type SlideLayoutChoice =
  | { kind: 'layout'; layout: InspectedSlideLayout }
  | { kind: 'pelago_summary' }
  | { kind: 'clone_similar' }

function parseLayoutPart(partPath: string, xml: string, usedCount: number): InspectedSlideLayout {
  const root = findElementSpans(xml, new Set(['sldLayout']), { skipLocalNames: SKIP_SCAN })[0]
  const cSld = findElementSpans(xml, new Set(['cSld']), { skipLocalNames: SKIP_SCAN })[0]
  const spTree = findElementSpans(xml, new Set(['spTree']), { skipLocalNames: SKIP_SCAN })[0]
  const layoutType = (root ? extractXmlAttr(root.attrs, 'type') : null)?.trim() ?? ''
  const name = (cSld ? extractXmlAttr(cSld.attrs, 'name') : null)?.trim() ?? ''

  let titlePh: LayoutPlaceholderSpec | null = null
  const bodyPhs: LayoutPlaceholderSpec[] = []
  let otherContentCount = 0

  if (spTree) {
    for (const child of findDirectChildSpans(xml, spTree.openEnd, spTree.closeStart)) {
      if (child.localName !== 'sp' && child.localName !== 'pic') {
        continue
      }
      const sub = findDirectChildSpans(xml, child.openEnd, child.closeStart)
      const nv = sub.find((c) => c.localName === 'nvSpPr' || c.localName === 'nvPicPr')
      if (!nv) {
        continue
      }
      const ph = findElementSpans(xml, new Set(['ph']), { rangeStart: nv.openEnd, rangeEnd: nv.closeStart })[0]
      if (!ph) {
        continue
      }
      const cNvPr = findElementSpans(xml, new Set(['cNvPr']), { rangeStart: nv.openEnd, rangeEnd: nv.closeStart })[0]
      const phType = extractXmlAttr(ph.attrs, 'type')
      const phIdx = extractXmlAttr(ph.attrs, 'idx')
      const phSz = extractXmlAttr(ph.attrs, 'sz')
      const isVertical = (extractXmlAttr(ph.attrs, 'orient') ?? '').toLowerCase() === 'vert'
      const spec: LayoutPlaceholderSpec = {
        phType,
        phIdx,
        phSz,
        phAttrs: ph.attrs.trim(),
        name: (cNvPr ? extractXmlAttr(cNvPr.attrs, 'name') : null)?.trim() ?? '',
        isVertical
      }

      if (phType !== null && CHROME_PH_TYPES.has(phType)) {
        continue
      }
      if (phType !== null && TITLE_PH_TYPES.has(phType)) {
        if (!isVertical && (!titlePh || (titlePh.phType === 'ctrTitle' && phType === 'title'))) {
          titlePh = spec
        } else if (isVertical) {
          otherContentCount += 1
        }
        continue
      }
      if (!isVertical && (phType === null || BODY_PH_TYPES.has(phType))) {
        bodyPhs.push(spec)
      } else {
        otherContentCount += 1
      }
    }
  }

  return {
    partPath,
    name,
    layoutType,
    titlePh,
    bodyPhs,
    otherContentCount,
    usedBySlideCount: usedCount
  }
}

/** Collects and inspects every slideLayout in the presentation in master-defined order. */
export function inspectDeckSlideLayouts(pkg: PptxPackage): InspectedSlideLayout[] {
  const usage = new Map<string, number>()
  for (const s of pkg.listSlides()) {
    const rel = pkg
      .readPartRels(s.partPath)
      .find((r) => r.targetMode !== 'External' && r.type.toLowerCase().endsWith('/slidelayout'))
    if (rel) {
      const target = resolvePartTargetPath(s.partPath, rel.target).toLowerCase()
      usage.set(target, (usage.get(target) ?? 0) + 1)
    }
  }

  const orderedPaths: string[] = []
  const seen = new Set<string>()
  const addPath = (p: string): void => {
    const low = p.toLowerCase()
    if (!seen.has(low) && pkg.hasPart(p)) {
      seen.add(low)
      orderedPaths.push(p)
    }
  }

  for (const rel of pkg.readPartRels(pkg.mainPartPath)) {
    if (rel.targetMode === 'External' || !rel.type.toLowerCase().endsWith('/slidemaster')) {
      continue
    }
    const masterPath = resolvePartTargetPath(pkg.mainPartPath, rel.target)
    const masterXml = pkg.readXml(masterPath) ?? ''
    const masterRels = new Map(pkg.readPartRels(masterPath).map((r) => [r.id, r]))
    for (const lid of findElementSpans(masterXml, new Set(['sldLayoutId']))) {
      const rid = (extractXmlAttr(lid.attrs, 'r:id') ?? '').trim()
      const lRel = rid ? masterRels.get(rid) : undefined
      if (lRel && lRel.targetMode !== 'External') {
        addPath(resolvePartTargetPath(masterPath, lRel.target))
      }
    }
  }
  for (const part of pkg.listParts()) {
    if (/^ppt\/slideLayouts\/slideLayout\d+\.xml$/i.test(part)) {
      addPath(part)
    }
  }

  const out: InspectedSlideLayout[] = []
  for (const p of orderedPaths) {
    const xml = pkg.readXml(p)
    if (xml) {
      out.push(parseLayoutPart(p, xml, usage.get(p.toLowerCase()) ?? 0))
    }
  }
  return out
}

/** Detects whether a presentation was generated by Pelago (blank-only layouts + Pelago named textboxes). */
export function isPelagoBlankLayoutDeck(
  pkg: PptxPackage,
  layouts: readonly InspectedSlideLayout[]
): boolean {
  if (layouts.some((l) => l.titlePh !== null || l.bodyPhs.length > 0)) {
    return false
  }
  for (const s of pkg.listSlides()) {
    const xml = pkg.readXml(s.partPath) ?? ''
    if (/\bname="(?:slide-title|cover-title|slide-body|slide-number)"/.test(xml)) {
      return true
    }
  }
  return false
}

/** Picks the best slide layout purely by placeholder types (or exact/substring name when `requestedLayout` is set). */
export function chooseSlideLayoutForAdd(args: {
  pkg: PptxPackage
  layouts: readonly InspectedSlideLayout[]
  hasBullets: boolean
  requestedLayout?: string
  changeNumber: number
}): SlideLayoutChoice {
  const { pkg, layouts, hasBullets, requestedLayout, changeNumber } = args

  if (requestedLayout !== undefined) {
    const needle = requestedLayout.trim().toLowerCase()
    const exact = layouts.filter(
      (l) => l.name.trim().toLowerCase() === needle || l.layoutType.toLowerCase() === needle
    )
    if (exact.length === 1) {
      return { kind: 'layout', layout: exact[0]! }
    }
    if (exact.length > 1) {
      return { kind: 'layout', layout: [...exact].sort((a, b) => b.usedBySlideCount - a.usedBySlideCount)[0]! }
    }
    const partial = layouts.filter((l) => l.name.trim().toLowerCase().includes(needle))
    if (partial.length === 1) {
      return { kind: 'layout', layout: partial[0]! }
    }
    const avail = layouts.map((l) => `"${l.name || l.layoutType || l.partPath}"`).join(', ')
    if (partial.length > 1) {
      throw new OfficeInputError(
        `Change #${changeNumber} (add_slide): layout "${requestedLayout}" matched multiple layouts (${partial.map((l) => `"${l.name}"`).join(', ')}). Specify the exact layout name.`
      )
    }
    throw new OfficeInputError(
      `Change #${changeNumber} (add_slide): layout "${requestedLayout}" was not found. Available layouts: ${avail || '(none)'}.`
    )
  }

  if (isPelagoBlankLayoutDeck(pkg, layouts)) {
    return { kind: 'pelago_summary' }
  }

  if (hasBullets) {
    const candidates = layouts.filter(
      (l) =>
        l.titlePh !== null &&
        l.titlePh.phType === 'title' &&
        l.bodyPhs.length === 1 &&
        l.otherContentCount === 0 &&
        l.layoutType.toLowerCase() !== 'sechead'
    )
    if (candidates.length > 0) {
      const scored = candidates.map((l) => {
        const body = l.bodyPhs[0]!
        let score = 0
        if (l.layoutType === 'obj') { score += 30 }
        else if (l.layoutType === 'tx') { score += 25 }
        if (body.phType === null || body.phType === 'obj') { score += 12 }
        else if (body.phType === 'body') { score += 8 }
        if (!body.phSz) { score += 10 }
        if (l.usedBySlideCount > 0) { score += 3 }
        return { l, score }
      })
      scored.sort((a, b) => b.score - a.score)
      return { kind: 'layout', layout: scored[0]!.l }
    }
    return { kind: 'clone_similar' }
  }

  const titleOnlyCandidates = layouts.filter(
    (l) => l.titlePh !== null && l.bodyPhs.length === 0 && l.otherContentCount === 0
  )
  if (titleOnlyCandidates.length > 0) {
    const scored = titleOnlyCandidates.map((l) => {
      let score = 0
      if (l.layoutType === 'titleOnly') { score += 35 }
      if (l.titlePh?.phType === 'title') { score += 15 }
      if (l.usedBySlideCount > 0) { score += 3 }
      return { l, score }
    })
    scored.sort((a, b) => b.score - a.score)
    return { kind: 'layout', layout: scored[0]!.l }
  }

  return { kind: 'clone_similar' }
}
