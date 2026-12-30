// Adds a picture to an existing PPTX slide preserving aspect ratio, layout placeholders, and zero overlap.
import type { DocxImageAsset } from '../pelago-office-files/pelago-docx-image-codec'
import { imageSizeInCm } from '../pelago-office-files/pelago-docx-image-size'
import {
  applySpanEdits,
  findElementSpans,
  type XmlSpan,
  type XmlTextEdit
} from '../pelago-office-files/pelago-docx-xml-span'
import { OfficeInputError } from '../pelago-office-files/pelago-office-xml'
import {
  buildNewPictureXml,
  buildUpdatedSpPrEdit,
  describeSlideInventory
} from './pelago-pptx-edit-add-picture-xml'
import {
  allocateNextSlideShapeId,
  findLargestEmptyRect,
  fitRectInBox,
  readSlideCanvasSize,
  rectsOverlap,
  scanSlideLayoutShapes,
  type EmuRect,
  type SlideLayoutShape
} from './pelago-pptx-edit-geometry'
import { OFFICE_REL_NS, type PptxPackage } from './pelago-pptx-edit-package'

export type PptxAddPicturePlace = 'right' | 'left' | 'bottom' | 'full' | 'center'

export type PptxAddPictureChange = {
  kind: 'add_picture'
  slide: number
  add_picture: string
  place?: PptxAddPicturePlace
  alt?: string
}

const MIN_OPEN_DIM_EMU = 720_000 // 2.0 cm
const MIN_BODY_WIDTH_EMU = 1_800_000 // 5.0 cm
const MIN_BODY_HEIGHT_EMU = 1_080_000 // 3.0 cm

function computeContentBox(
  canvas: { cx: number; cy: number },
  shapes: readonly SlideLayoutShape[]
): { box: EmuRect; gap: number } {
  const marginX = Math.round(canvas.cx * 0.045)
  const marginY = Math.round(canvas.cy * 0.055)
  const gap = Math.round(canvas.cx * 0.024)

  let titleBottom = marginY
  for (const s of shapes) {
    if (s.role === 'title' && s.rect) {
      titleBottom = Math.max(titleBottom, s.rect.y + s.rect.cy + Math.round(gap * 0.65))
    }
  }
  let footerTop = canvas.cy - marginY
  for (const s of shapes) {
    if (s.role === 'chrome' && s.rect && s.rect.y >= canvas.cy * 0.8) {
      footerTop = Math.min(footerTop, s.rect.y - Math.round(gap * 0.4))
    }
  }
  const top = Math.min(titleBottom, Math.round(canvas.cy * 0.45))
  const bottom = Math.max(top + MIN_OPEN_DIM_EMU, footerTop)
  return {
    box: { x: marginX, y: top, cx: Math.max(MIN_OPEN_DIM_EMU, canvas.cx - 2 * marginX), cy: bottom - top },
    gap
  }
}

function tryShrinkBodyBoxes(args: {
  place: 'right' | 'left' | 'bottom'
  picRect: EmuRect
  bodyShapes: readonly SlideLayoutShape[]
  contentBox: EmuRect
  gap: number
}): Map<SlideLayoutShape, EmuRect> | null {
  const { place, picRect, bodyShapes, contentBox, gap } = args
  const minBodyW = Math.max(MIN_BODY_WIDTH_EMU, Math.round(contentBox.cx * 0.3))
  const minBodyH = Math.max(MIN_BODY_HEIGHT_EMU, Math.round(contentBox.cy * 0.25))
  const paddedPic: EmuRect = { x: picRect.x - gap, y: picRect.y - gap, cx: picRect.cx + 2 * gap, cy: picRect.cy + 2 * gap }
  const shrunk = new Map<SlideLayoutShape, EmuRect>()
  for (const body of bodyShapes) {
    if (!body.rect || !rectsOverlap(body.rect, paddedPic, 0)) { continue }
    const r = body.rect
    if (place === 'right') {
      const newCx = picRect.x - gap - r.x
      if (newCx < minBodyW) { return null }
      shrunk.set(body, { x: r.x, y: r.y, cx: newCx, cy: r.cy })
    } else if (place === 'left') {
      const newX = picRect.x + picRect.cx + gap
      const newCx = r.x + r.cx - newX
      if (newCx < minBodyW) { return null }
      shrunk.set(body, { x: newX, y: r.y, cx: newCx, cy: r.cy })
    } else {
      const newCy = picRect.y - gap - r.y
      if (newCy < minBodyH) { return null }
      shrunk.set(body, { x: r.x, y: r.y, cx: r.cx, cy: newCy })
    }
  }
  return shrunk
}

function solveDirectionalPlacement(args: {
  place: 'right' | 'left' | 'bottom'
  imgRatio: number
  contentBox: EmuRect
  gap: number
  fixedObstacles: readonly EmuRect[]
  bodyShapes: readonly SlideLayoutShape[]
}): { rect: EmuRect; shrunkBodies: Map<SlideLayoutShape, EmuRect> } | null {
  const { place, imgRatio, contentBox, gap, fixedObstacles, bodyShapes } = args
  const baseZone: EmuRect =
    place === 'right'
      ? { x: contentBox.x + contentBox.cx - Math.round(contentBox.cx * 0.42), y: contentBox.y, cx: Math.round(contentBox.cx * 0.42), cy: contentBox.cy }
      : place === 'left'
        ? { x: contentBox.x, y: contentBox.y, cx: Math.round(contentBox.cx * 0.42), cy: contentBox.cy }
        : { x: contentBox.x, y: contentBox.y + contentBox.cy - Math.round(contentBox.cy * 0.44), cx: contentBox.cx, cy: Math.round(contentBox.cy * 0.44) }
  const alignX = place === 'right' ? 'right' : place === 'left' ? 'left' : 'center'
  const alignY = place === 'bottom' ? 'bottom' : 'center'
  const candidateBoxes: EmuRect[] = [baseZone]
  const freeSub = findLargestEmptyRect(baseZone, fixedObstacles, Math.round(gap * 0.6))
  if (freeSub && freeSub.cx >= MIN_OPEN_DIM_EMU && freeSub.cy >= MIN_OPEN_DIM_EMU) {
    candidateBoxes.push(freeSub)
  }
  for (const box of candidateBoxes) {
    const fitted = fitRectInBox(box, imgRatio, alignX, alignY)
    if (fitted.cx < MIN_OPEN_DIM_EMU || fitted.cy < MIN_OPEN_DIM_EMU) { continue }
    if (fixedObstacles.some((obs) => rectsOverlap(fitted, obs))) { continue }
    const shrunkBodies = tryShrinkBodyBoxes({ place, picRect: fitted, bodyShapes, contentBox, gap })
    if (!shrunkBodies) { continue }
    if (!bodyShapes.some((b) => { const eff = shrunkBodies.get(b) ?? b.rect; return eff !== null && rectsOverlap(fitted, eff) })) {
      return { rect: fitted, shrunkBodies }
    }
  }
  return null
}

/** Inserts a new picture onto a slide preserving aspect ratio, zero overlap, and template layout rules. */
export function applyPptxAddPicture(
  pkg: PptxPackage,
  changeNumber: number,
  op: PptxAddPictureChange,
  loadedImages: ReadonlyMap<string, DocxImageAsset>
): string {
  const slideRef = pkg.getSlide(op.slide, changeNumber, 'add_picture')
  const asset = loadedImages.get(op.add_picture)
  if (!asset) {
    throw new OfficeInputError(
      `Change #${changeNumber} (add_picture): image "${op.add_picture}" could not be loaded.`
    )
  }
  const slideXml = pkg.readXml(slideRef.partPath) ?? ''
  const spTree = findElementSpans(slideXml, new Set(['spTree']), { skipLocalNames: new Set(['Fallback']) })[0]
  if (!spTree) {
    throw new OfficeInputError(`Change #${changeNumber} (add_picture): slide ${op.slide} has no shape tree.`)
  }

  const canvas = readSlideCanvasSize(pkg)
  const slideArea = canvas.cx * canvas.cy
  const imgRatio = (asset.widthPx / asset.dpiX) / (asset.heightPx / asset.dpiY)
  const { shapes, emptyPlaceholders } = scanSlideLayoutShapes(pkg, slideRef.partPath, slideXml, canvas)
  const { box: contentBox, gap } = computeContentBox(canvas, shapes)

  const fixedObstacles = shapes
    .filter((s) => (s.role === 'title' || s.role === 'fixed_obstacle') && s.rect !== null)
    .map((s) => s.rect!)
  const bodyShapes = shapes.filter((s) => s.role === 'body_text' && s.rect !== null)
  const allNonChromeObstacles = [
    ...fixedObstacles,
    ...bodyShapes.map((s) => s.rect!)
  ]

  let chosenRect: EmuRect | null = null
  let phRawAttrs: string | null = null
  let replaceSpan: XmlSpan | null = null
  let shrunkBodies = new Map<SlideLayoutShape, EmuRect>()
  let whereLabel = ''

  if (!op.place) {
    const ph = emptyPlaceholders[0]
    if (ph) {
      chosenRect = fitRectInBox(ph.rect, imgRatio, 'center', 'center')
      phRawAttrs = ph.phRawAttrs
      replaceSpan = ph.materializedSpan
      whereLabel = ph.phType === 'pic' ? 'empty picture placeholder' : 'empty content placeholder'
    } else {
      const openRect = findLargestEmptyRect(contentBox, allNonChromeObstacles, Math.round(gap * 0.7))
      if (
        openRect &&
        openRect.cx * openRect.cy >= slideArea / 8 &&
        openRect.cx >= MIN_OPEN_DIM_EMU &&
        openRect.cy >= MIN_OPEN_DIM_EMU
      ) {
        chosenRect = fitRectInBox(openRect, imgRatio, 'center', 'center')
        whereLabel = 'open space'
      } else {
        const rightSol = solveDirectionalPlacement({
          place: 'right',
          imgRatio,
          contentBox,
          gap,
          fixedObstacles,
          bodyShapes
        })
        if (rightSol) {
          chosenRect = rightSol.rect
          shrunkBodies = rightSol.shrunkBodies
          whereLabel = 'right side'
        }
      }
    }
  } else if (op.place === 'right' || op.place === 'left' || op.place === 'bottom') {
    const sol = solveDirectionalPlacement({
      place: op.place,
      imgRatio,
      contentBox,
      gap,
      fixedObstacles,
      bodyShapes
    })
    if (sol) {
      chosenRect = sol.rect
      shrunkBodies = sol.shrunkBodies
      whereLabel = `${op.place} side`
    }
  } else if (op.place === 'center') {
    const centerBox: EmuRect = {
      x: contentBox.x + Math.round(contentBox.cx * 0.16),
      y: contentBox.y + Math.round(contentBox.cy * 0.08),
      cx: Math.round(contentBox.cx * 0.68),
      cy: Math.round(contentBox.cy * 0.84)
    }
    const candidate = fitRectInBox(centerBox, imgRatio, 'center', 'center')
    if (!allNonChromeObstacles.some((obs) => rectsOverlap(candidate, obs))) {
      chosenRect = candidate
      whereLabel = 'center'
    } else {
      const openInCenter = findLargestEmptyRect(centerBox, allNonChromeObstacles, Math.round(gap * 0.6))
      if (
        openInCenter &&
        openInCenter.cx * openInCenter.cy >= slideArea / 12 &&
        openInCenter.cx >= MIN_OPEN_DIM_EMU &&
        openInCenter.cy >= MIN_OPEN_DIM_EMU
      ) {
        chosenRect = fitRectInBox(openInCenter, imgRatio, 'center', 'center')
        whereLabel = 'center'
      }
    }
  } else if (op.place === 'full') {
    const nonTitleObstacles = shapes
      .filter((s) => s.role !== 'chrome' && s.role !== 'empty_placeholder' && s.role !== 'title' && s.rect !== null)
      .map((s) => s.rect!)
    if (nonTitleObstacles.length === 0) {
      const hasTitle = shapes.some((s) => s.role === 'title' && s.rect !== null)
      const fullBox: EmuRect = hasTitle ? contentBox : { x: 0, y: 0, cx: canvas.cx, cy: canvas.cy }
      chosenRect = fitRectInBox(fullBox, imgRatio, 'center', 'center')
      whereLabel = hasTitle ? 'full content area below title' : 'full slide'
    }
  }

  if (!chosenRect) {
    const inventory = describeSlideInventory(shapes)
    const placeDesc = op.place ? `at "${op.place}"` : 'without overlapping existing content'
    throw new OfficeInputError(
      `Change #${changeNumber} (add_picture): cannot place "${asset.displayName}" on slide ${op.slide} ${placeDesc} without overlapping existing elements (slide ${op.slide} currently has: ${inventory}). Try another "place" ("right", "left", or "bottom"), replace/delete an existing picture, or add a new slide with "add_slide".`
    )
  }

  const fileExt = asset.ext === 'jpeg' ? 'jpg' : 'png'
  const mediaPath = pkg.allocateNumberedPart('ppt/media', 'image', fileExt)
  pkg.writeBytes(mediaPath, asset.bytes)
  pkg.ensureDefaultContentType(fileExt, asset.mime)
  const relId = pkg.addPartRel(slideRef.partPath, {
    type: `${OFFICE_REL_NS}/image`,
    target: pkg.relativeTarget(slideRef.partPath, mediaPath)
  })

  const shapeId = allocateNextSlideShapeId(slideXml)
  const picXml = buildNewPictureXml({
    shapeId,
    name: `Picture ${shapeId}`,
    alt: (op.alt ?? asset.displayName).trim(),
    relId,
    rect: chosenRect,
    phRawAttrs
  })

  const edits: XmlTextEdit[] = []
  for (const [bodyShape, newRect] of shrunkBodies) {
    edits.push(buildUpdatedSpPrEdit(slideXml, bodyShape, newRect))
  }
  if (replaceSpan) {
    edits.push({ start: replaceSpan.start, end: replaceSpan.end, replacement: picXml })
  } else {
    edits.push({ start: spTree.closeStart, end: spTree.closeStart, replacement: picXml })
  }
  pkg.writeXml(slideRef.partPath, applySpanEdits(slideXml, edits))

  const shrunkNote =
    shrunkBodies.size > 0
      ? `; resized ${shrunkBodies.size} text box${shrunkBodies.size === 1 ? '' : 'es'} to make room`
      : ''
  const sizeCm = imageSizeInCm({ cx: chosenRect.cx, cy: chosenRect.cy })
  return `Added picture "${asset.displayName}" on slide ${op.slide} in ${whereLabel} (${sizeCm}${shrunkNote})`
}
