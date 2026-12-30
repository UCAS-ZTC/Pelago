// XML builders and slide-inventory formatting helpers for `add_picture`.
import { findDirectChildSpans, type XmlTextEdit } from '../pelago-office-files/pelago-docx-xml-span'
import { escapeOfficeXml } from '../pelago-office-files/pelago-office-xml'
import type { EmuRect, SlideLayoutShape } from './pelago-pptx-edit-geometry'

export function describeSlideInventory(shapes: readonly SlideLayoutShape[]): string {
  const counts = new Map<string, number>()
  for (const s of shapes) {
    if (s.role === 'chrome' || s.role === 'empty_placeholder') {
      continue
    }
    counts.set(s.kindLabel, (counts.get(s.kindLabel) ?? 0) + 1)
  }
  if (counts.size === 0) {
    return 'no blocking content'
  }
  return [...counts.entries()]
    .map(([k, n]) => (n === 1 ? `1 ${k}` : `${n} ${k}s`))
    .join(', ')
}

export function buildXfrmXml(r: EmuRect): string {
  return `<a:xfrm><a:off x="${Math.round(r.x)}" y="${Math.round(r.y)}"/><a:ext cx="${Math.round(r.cx)}" cy="${Math.round(r.cy)}"/></a:xfrm>`
}

export function buildUpdatedSpPrEdit(
  slideXml: string,
  shape: SlideLayoutShape,
  newRect: EmuRect
): XmlTextEdit {
  const xfrmXml = buildXfrmXml(newRect)
  if (!shape.spPrSpan) {
    const nv = findDirectChildSpans(slideXml, shape.span.openEnd, shape.span.closeStart).find(
      (c) => c.localName === 'nvSpPr'
    )
    const insertAt = nv ? nv.end : shape.span.openEnd
    return { start: insertAt, end: insertAt, replacement: `<p:spPr>${xfrmXml}</p:spPr>` }
  }
  const spPr = shape.spPrSpan
  if (spPr.selfClosing) {
    return {
      start: spPr.start,
      end: spPr.end,
      replacement: `<${spPr.tagName}${spPr.attrs}>${xfrmXml}</${spPr.tagName}>`
    }
  }
  const existingXfrm = findDirectChildSpans(slideXml, spPr.openEnd, spPr.closeStart).find(
    (c) => c.localName === 'xfrm'
  )
  if (existingXfrm) {
    return { start: existingXfrm.start, end: existingXfrm.end, replacement: xfrmXml }
  }
  return { start: spPr.openEnd, end: spPr.openEnd, replacement: xfrmXml }
}

export function buildNewPictureXml(args: {
  shapeId: number
  name: string
  alt: string
  relId: string
  rect: EmuRect
  phRawAttrs: string | null
}): string {
  const descrAttr = args.alt ? ` descr="${escapeOfficeXml(args.alt)}"` : ''
  const nvPrXml =
    args.phRawAttrs !== null
      ? `<p:nvPr><p:ph${args.phRawAttrs ? ` ${args.phRawAttrs}` : ''}/></p:nvPr>`
      : '<p:nvPr/>'
  return [
    '<p:pic>',
    `<p:nvPicPr><p:cNvPr id="${args.shapeId}" name="${escapeOfficeXml(args.name)}"${descrAttr}/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr>${nvPrXml}</p:nvPicPr>`,
    `<p:blipFill><a:blip r:embed="${escapeOfficeXml(args.relId)}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>`,
    `<p:spPr>${buildXfrmXml(args.rect)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>`,
    '</p:pic>'
  ].join('')
}
