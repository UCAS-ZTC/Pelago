// DrawingML XML builders for editable PowerPoint frames, cards, tables, pictures & grounding trails.
import type { PelagoPresentationThemePalette } from '../../shared/pelago-presentations/pelago-presentation-themes'
import type {
  PelagoPresentationCitation,
  PelagoPresentationTableSpec
} from '../../shared/pelago-presentations/pelago-presentation-types'

const EMU_PER_INCH = 914_400

function stripInvalidXmlControlChars(raw: string): string {
  const out: string[] = []
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i)
    if (
      (code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f
    ) {
      continue
    }
    out.push(raw[i]!)
  }
  return out.join('')
}

export function inchesToEmu(inches: number): number {
  return Math.max(0, Math.round(inches * EMU_PER_INCH))
}

export function ptToHundredths(pt: number): number {
  return Math.max(0, Math.round(pt * 100))
}

function fontPtToHundredths(pt: number): number {
  return Math.max(600, ptToHundredths(pt))
}

export function escapeXml(raw: string): string {
  return stripInvalidXmlControlChars(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

export type BoxRect = { x: number; y: number; w: number; h: number }

export type TextParagraphInput = {
  text: string
  fontSizePt: number
  fontFace: string
  color: string
  bold?: boolean
  italic?: boolean
  align?: 'l' | 'ctr' | 'r'
  bulletChar?: string
  /** The text is the slide's own number, kept right by PowerPoint when slides move. */
  slideNumber?: boolean
  spaceAfterPt?: number
  lineSpacingPct?: number
}

const SLIDE_NUMBER_OPEN = '<a:fld id="{5B0A6C1E-3D7B-4E55-9C58-2D1F0E4B7A11}" type="slidenum">'

export function buildTextBoxXml(args: {
  shapeId: number
  name: string
  rect: BoxRect
  paragraphs: readonly TextParagraphInput[]
  fillHex?: string
  borderHex?: string
  borderWidthPt?: number
  rounded?: boolean
  valign?: 't' | 'ctr' | 'b'
  padIn?: number
}): string {
  const { shapeId, name, rect, paragraphs } = args
  const padEmu = inchesToEmu(args.padIn ?? 0.08)
  const geom = args.rounded ? 'roundRect' : 'rect'
  // Why: without a number every corner is a sixth of the card's shorter side, so big cards look like pills.
  const corners = args.rounded
    ? `<a:gd name="adj" fmla="val ${Math.round(Math.min(0.5, 0.12 / Math.min(rect.w, rect.h)) * 100_000)}"/>`
    : ''
  const fillXml = args.fillHex
    ? `<a:solidFill><a:srgbClr val="${escapeXml(args.fillHex)}"/></a:solidFill>`
    : '<a:noFill/>'
  const lineXml =
    args.borderHex && (args.borderWidthPt ?? 1) > 0
      ? `<a:ln w="${Math.round((args.borderWidthPt ?? 1) * 12_700)}"><a:solidFill><a:srgbClr val="${escapeXml(args.borderHex)}"/></a:solidFill></a:ln>`
      : '<a:ln><a:noFill/></a:ln>'

  const paraXmls = paragraphs.map((p) => {
    const pPrParts: string[] = []
    if (p.align) {
      pPrParts.push(`algn="${p.align}"`)
    }
    if (p.bulletChar) {
      pPrParts.push('marL="228600" indent="-228600"')
    }
    const pPrChildren: string[] = []
    if (p.lineSpacingPct) {
      pPrChildren.push(`<a:lnSpc><a:spcPct val="${Math.round(p.lineSpacingPct * 1_000)}"/></a:lnSpc>`)
    }
    if (p.spaceAfterPt !== undefined) {
      pPrChildren.push(`<a:spcAft><a:spcPts val="${ptToHundredths(p.spaceAfterPt)}"/></a:spcAft>`)
    }
    if (p.bulletChar) {
      pPrChildren.push(`<a:buChar char="${escapeXml(p.bulletChar)}"/>`)
    } else {
      pPrChildren.push('<a:buNone/>')
    }
    const rPrAttrs = [
      'lang="en-US"',
      `sz="${fontPtToHundredths(p.fontSizePt)}"`,
      ...(p.bold ? ['b="1"'] : []),
      ...(p.italic ? ['i="1"'] : []),
      'dirty="0"'
    ].join(' ')
    const safeFont = escapeXml(p.fontFace)
    return [
      `<a:p><a:pPr ${pPrParts.join(' ')}>${pPrChildren.join('')}</a:pPr>`,
      `${p.slideNumber ? SLIDE_NUMBER_OPEN : '<a:r>'}<a:rPr ${rPrAttrs}><a:solidFill><a:srgbClr val="${escapeXml(p.color)}"/></a:solidFill><a:latin typeface="${safeFont}"/><a:ea typeface="${safeFont}"/></a:rPr>`,
      `<a:t>${escapeXml(p.text)}</a:t>${p.slideNumber ? '</a:fld>' : '</a:r>'}</a:p>`
    ].join('')
  })

  return [
    '<p:sp>',
    `<p:nvSpPr><p:cNvPr id="${shapeId}" name="${escapeXml(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr>`,
    '<p:spPr>',
    `<a:xfrm><a:off x="${inchesToEmu(rect.x)}" y="${inchesToEmu(rect.y)}"/><a:ext cx="${inchesToEmu(rect.w)}" cy="${inchesToEmu(rect.h)}"/></a:xfrm>`,
    `<a:prstGeom prst="${geom}"><a:avLst>${corners}</a:avLst></a:prstGeom>`,
    fillXml,
    lineXml,
    '</p:spPr>',
    `<p:txBody><a:bodyPr wrap="square" lIns="${padEmu}" tIns="${padEmu}" rIns="${padEmu}" bIns="${padEmu}" anchor="${args.valign ?? 't'}"><a:normAutofit/></a:bodyPr><a:lstStyle/>`,
    paraXmls.join(''),
    '</p:txBody>',
    '</p:sp>'
  ].join('')
}

export function buildAccentShapeXml(args: {
  shapeId: number
  name: string
  rect: BoxRect
  fillHex: string
  rounded?: boolean
}): string {
  const geom = args.rounded ? 'roundRect' : 'rect'
  return [
    '<p:sp>',
    `<p:nvSpPr><p:cNvPr id="${args.shapeId}" name="${escapeXml(args.name)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>`,
    '<p:spPr>',
    `<a:xfrm><a:off x="${inchesToEmu(args.rect.x)}" y="${inchesToEmu(args.rect.y)}"/><a:ext cx="${inchesToEmu(args.rect.w)}" cy="${inchesToEmu(args.rect.h)}"/></a:xfrm>`,
    `<a:prstGeom prst="${geom}"><a:avLst/></a:prstGeom>`,
    `<a:solidFill><a:srgbClr val="${escapeXml(args.fillHex)}"/></a:solidFill>`,
    '<a:ln><a:noFill/></a:ln>',
    '</p:spPr>',
    '</p:sp>'
  ].join('')
}

export function buildTableXml(args: {
  shapeId: number
  name: string
  rect: BoxRect
  table: PelagoPresentationTableSpec
  palette: PelagoPresentationThemePalette
  fontSizePt: number
}): string {
  const { shapeId, name, rect, table, palette, fontSizePt } = args
  const colCount = Math.max(1, table.headers.length)
  const colWidthEmu = Math.floor(inchesToEmu(rect.w) / colCount)
  const totalRows = table.rows.length + 1
  const rowHeightEmu = Math.max(280_000, Math.floor(inchesToEmu(rect.h) / Math.max(2, totalRows)))
  const highlightSet = new Set(table.highlightRows ?? [])
  const fontFace = escapeXml(palette.bodyFontFace)

  const gridCols = Array.from({ length: colCount }, () => `<a:gridCol w="${colWidthEmu}"/>`).join('')
  const borderXml = [
    `<a:lnL w="12700"><a:solidFill><a:srgbClr val="${palette.border}"/></a:solidFill></a:lnL>`,
    `<a:lnR w="12700"><a:solidFill><a:srgbClr val="${palette.border}"/></a:solidFill></a:lnR>`,
    `<a:lnT w="12700"><a:solidFill><a:srgbClr val="${palette.border}"/></a:solidFill></a:lnT>`,
    `<a:lnB w="12700"><a:solidFill><a:srgbClr val="${palette.border}"/></a:solidFill></a:lnB>`
  ].join('')

  const makeCell = (text: string, fillHex: string, fgHex: string, bold: boolean): string =>
    [
      '<a:tc>',
      `<a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="${fontPtToHundredths(fontSizePt)}"${bold ? ' b="1"' : ''} dirty="0"><a:solidFill><a:srgbClr val="${fgHex}"/></a:solidFill><a:latin typeface="${fontFace}"/><a:ea typeface="${fontFace}"/></a:rPr><a:t>${escapeXml(text)}</a:t></a:r></a:p></a:txBody>`,
      `<a:tcPr marL="91440" marR="91440" marT="45720" marB="45720" anchor="ctr">${borderXml}<a:solidFill><a:srgbClr val="${fillHex}"/></a:solidFill></a:tcPr>`,
      '</a:tc>'
    ].join('')

  const headerRow = `<a:tr h="${rowHeightEmu}">${table.headers.map((h) => makeCell(h, palette.accent, 'FFFFFF', true)).join('')}</a:tr>`
  const bodyRows = table.rows.map((row, rIdx) => {
    const isHighlighted = highlightSet.has(rIdx)
    const fillHex = isHighlighted
      ? palette.accentSoft
      : rIdx % 2 === 1
        ? palette.background
        : palette.surface
    return `<a:tr h="${rowHeightEmu}">${row.map((cell, cIdx) => makeCell(cell, fillHex, palette.foreground, isHighlighted || cIdx === 0)).join('')}</a:tr>`
  })

  return [
    '<p:graphicFrame>',
    `<p:nvGraphicFramePr><p:cNvPr id="${shapeId}" name="${escapeXml(name)}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>`,
    `<p:xfrm><a:off x="${inchesToEmu(rect.x)}" y="${inchesToEmu(rect.y)}"/><a:ext cx="${inchesToEmu(rect.w)}" cy="${inchesToEmu(rect.h)}"/></p:xfrm>`,
    '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">',
    `<a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>${gridCols}</a:tblGrid>${headerRow}${bodyRows.join('')}</a:tbl>`,
    '</a:graphicData></a:graphic>',
    '</p:graphicFrame>'
  ].join('')
}

export function buildPictureXml(args: {
  shapeId: number
  name: string
  altText: string
  relId: string
  rect: BoxRect
}): string {
  return [
    '<p:pic>',
    `<p:nvPicPr><p:cNvPr id="${args.shapeId}" name="${escapeXml(args.name)}" descr="${escapeXml(args.altText)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>`,
    `<p:blipFill><a:blip r:embed="${escapeXml(args.relId)}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>`,
    `<p:spPr><a:xfrm><a:off x="${inchesToEmu(args.rect.x)}" y="${inchesToEmu(args.rect.y)}"/><a:ext cx="${inchesToEmu(args.rect.w)}" cy="${inchesToEmu(args.rect.h)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>`,
    '</p:pic>'
  ].join('')
}

export function formatCitationRef(c: PelagoPresentationCitation): string {
  const loc =
    c.lineStart !== undefined
      ? c.lineEnd && c.lineEnd !== c.lineStart
        ? `:L${c.lineStart}-L${c.lineEnd}`
        : `:L${c.lineStart}`
      : c.pageNumber !== undefined
        ? ` p.${c.pageNumber}`
        : ''
  const art = c.artifactId ? ` [${c.artifactId}${c.spanId ? `#${c.spanId}` : ''}]` : ''
  return `${c.sourceLabel}${loc}${art}`
}

/** For the audience: only the names of the sources, in the slide's language; lines and ids are in the notes. */
export function formatCitationFooterText(
  citations: readonly PelagoPresentationCitation[],
  slideTitle = ''
): string {
  const names = [
    ...new Set(
      citations.map((c) => `${c.sourceLabel}${c.pageNumber === undefined ? '' : ` p.${c.pageNumber}`}`)
    )
  ]
  if (names.length === 0) {
    return ''
  }
  const chinese = /[\u3400-\u9fff]/.test(slideTitle || names.join(''))
  const more = names.length > 3 ? ` (+${names.length - 3})` : ''
  return `${chinese ? '\u6765\u6e90\uff1a' : 'Sources: '}${names.slice(0, 3).join(' | ')}${more}`
}

export function buildNotesSlideXml(args: {
  slideNumber: number
  speakerNotes?: string
  citations: readonly PelagoPresentationCitation[]
}): string {
  const lines: string[] = []
  if (args.speakerNotes?.trim()) {
    for (const ln of args.speakerNotes.trim().split(/\r?\n/)) {
      if (ln.trim()) {
        lines.push(ln.trim())
      }
    }
  }
  if (args.citations.length > 0) {
    lines.push('Source Grounding Trail:')
    for (const c of args.citations) {
      lines.push(`- ${c.claimText} -> ${formatCitationRef(c)}`)
    }
  }
  const bodyParas =
    lines.length > 0
      ? lines.map((l) => `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${escapeXml(l)}</a:t></a:r></a:p>`).join('')
      : '<a:p><a:endParaRPr lang="en-US"/></a:p>'

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
    '<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">',
    '<p:cSld><p:spTree>',
    '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>',
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>',
    '<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>',
    '<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/>',
    `<p:txBody><a:bodyPr/><a:lstStyle/>${bodyParas}</p:txBody></p:sp>`,
    `<p:sp><p:nvSpPr><p:cNvPr id="4" name="Slide Number Placeholder 3"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldNum" sz="quarter" idx="10"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${args.slideNumber}</a:t></a:r></a:p></p:txBody></p:sp>`,
    '</p:spTree></p:cSld>',
    '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>',
    '</p:notes>'
  ].join('')
}
