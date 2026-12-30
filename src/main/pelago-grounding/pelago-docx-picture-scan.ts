// Pure zero-dependency Word (.docx) picture scanner shared by read_file/doc read and edit_document.
import { posix } from 'node:path'
import { extractXmlAttr, scanXmlElements, stripXmlElements } from './pelago-ooxml-xml-scan'

const EMU_PER_CM = 360_000
const SKIP_SCAN_TAGS = new Set(['Fallback', 'del'])
const DRAWING_TAGS = new Set(['drawing', 'pict'])
const DRAWING_META_TAGS = new Set(['extent', 'ext', 'docPr', 'cNvPr', 'blip', 'imagedata', 'shape'])
const REL_TAGS = new Set(['Relationship'])

export type DocxPictureSummary = {
  index: number
  partKind: 'body' | 'header' | 'footer'
  partPath: string
  widthCm: number | null
  heightCm: number | null
  cx: number | null
  cy: number | null
  name: string
  alt: string
  targetName: string
  embedRelId: string
  isVml: boolean
}

function roundCm(emu: number): number {
  return Math.round((emu / EMU_PER_CM) * 10) / 10
}

function parseRelTargets(relsXml: string | null | undefined): Map<string, string> {
  const map = new Map<string, string>()
  if (!relsXml) {
    return map
  }
  scanXmlElements(relsXml, REL_TAGS, (el) => {
    const id = extractXmlAttr(el.attrs, 'Id')
    const target = extractXmlAttr(el.attrs, 'Target')
    if (id && target) {
      map.set(id, target)
    }
  })
  return map
}

function parseVmlDimensionCm(style: string, prop: 'width' | 'height'): number | null {
  const re = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([0-9]+(?:\\.[0-9]+)?)\\s*(pt|in|cm|mm|px)`, 'i')
  const m = re.exec(style)
  if (!m) {
    return null
  }
  const value = Number(m[1])
  if (!Number.isFinite(value) || value <= 0) {
    return null
  }
  const unit = m[2]!.toLowerCase()
  const cm =
    unit === 'cm'
      ? value
      : unit === 'mm'
        ? value / 10
        : unit === 'in'
          ? value * 2.54
          : unit === 'pt'
            ? (value / 72) * 2.54
            : (value / 96) * 2.54
  return Math.round(cm * 10) / 10
}

function extractDrawingMeta(
  localName: string,
  inner: string,
  relTargets: ReadonlyMap<string, string>
): Omit<DocxPictureSummary, 'index' | 'partKind' | 'partPath'> | null {
  if (localName === 'pict') {
    let embedRelId = ''
    let name = ''
    let alt = ''
    let widthCm: number | null = null
    let heightCm: number | null = null
    scanXmlElements(inner, DRAWING_META_TAGS, (el) => {
      if (el.localName === 'imagedata') {
        embedRelId =
          extractXmlAttr(el.attrs, 'r:id') ??
          extractXmlAttr(el.attrs, 'o:relid') ??
          embedRelId
        alt = extractXmlAttr(el.attrs, 'o:title') ?? alt
      } else if (el.localName === 'shape') {
        const style = extractXmlAttr(el.attrs, 'style') ?? ''
        widthCm = parseVmlDimensionCm(style, 'width') ?? widthCm
        heightCm = parseVmlDimensionCm(style, 'height') ?? heightCm
        alt = extractXmlAttr(el.attrs, 'alt') ?? alt
        name = extractXmlAttr(el.attrs, 'id') ?? name
      }
    })
    if (!embedRelId) {
      return null
    }
    const target = relTargets.get(embedRelId) ?? ''
    const targetName = target ? posix.basename(target.replace(/\\/g, '/')) : ''
    return {
      widthCm,
      heightCm,
      cx: widthCm !== null ? Math.round(widthCm * EMU_PER_CM) : null,
      cy: heightCm !== null ? Math.round(heightCm * EMU_PER_CM) : null,
      name,
      alt,
      targetName,
      embedRelId,
      isVml: true
    }
  }

  // Skip drawings that are purely textboxes/charts without an embedded/linked picture blip.
  let embedRelId = ''
  let cx: number | null = null
  let cy: number | null = null
  let fallbackCx: number | null = null
  let fallbackCy: number | null = null
  let name = ''
  let alt = ''
  scanXmlElements(inner, DRAWING_META_TAGS, (el) => {
    if (el.localName === 'extent' && cx === null) {
      const w = Number.parseInt(extractXmlAttr(el.attrs, 'cx') ?? '', 10)
      const h = Number.parseInt(extractXmlAttr(el.attrs, 'cy') ?? '', 10)
      if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
        cx = w
        cy = h
      }
    } else if (el.localName === 'ext' && fallbackCx === null) {
      const w = Number.parseInt(extractXmlAttr(el.attrs, 'cx') ?? '', 10)
      const h = Number.parseInt(extractXmlAttr(el.attrs, 'cy') ?? '', 10)
      if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
        fallbackCx = w
        fallbackCy = h
      }
    } else if (el.localName === 'docPr' || el.localName === 'cNvPr') {
      if (!name) {
        name = (extractXmlAttr(el.attrs, 'name') ?? '').trim()
      }
      if (!alt) {
        alt = (extractXmlAttr(el.attrs, 'descr') ?? extractXmlAttr(el.attrs, 'title') ?? '').trim()
      }
    } else if (el.localName === 'blip' && !embedRelId) {
      embedRelId = (extractXmlAttr(el.attrs, 'r:embed') ?? extractXmlAttr(el.attrs, 'r:link') ?? '').trim()
    }
  })
  if (!embedRelId) {
    return null
  }
  const finalCx = cx ?? fallbackCx
  const finalCy = cy ?? fallbackCy
  const target = relTargets.get(embedRelId) ?? ''
  const targetName = target ? posix.basename(target.replace(/\\/g, '/')) : ''
  return {
    widthCm: finalCx !== null ? roundCm(finalCx) : null,
    heightCm: finalCy !== null ? roundCm(finalCy) : null,
    cx: finalCx,
    cy: finalCy,
    name,
    alt,
    targetName,
    embedRelId,
    isVml: false
  }
}

function scanPartPictures(
  xml: string,
  relsXml: string | null | undefined,
  partKind: 'body' | 'header' | 'footer',
  partPath: string,
  into: DocxPictureSummary[]
): void {
  const clean = stripXmlElements(xml, SKIP_SCAN_TAGS)
  const relTargets = parseRelTargets(relsXml)
  scanXmlElements(clean, DRAWING_TAGS, (el) => {
    if (!el.inner) {
      return true
    }
    if (el.localName === 'drawing' && el.inner.includes('txbxContent')) {
      scanXmlElements(el.inner, DRAWING_TAGS, (nested) => {
        if (!nested.inner) {
          return true
        }
        const nestedMeta = extractDrawingMeta(nested.localName, nested.inner, relTargets)
        if (nestedMeta) {
          into.push({ index: into.length + 1, partKind, partPath, ...nestedMeta })
        }
        return true
      })
      return true
    }
    const meta = extractDrawingMeta(el.localName, el.inner, relTargets)
    if (meta) {
      into.push({ index: into.length + 1, partKind, partPath, ...meta })
    }
    return true
  })
}

export type DocxPicturePartInput = {
  partPath: string
  xml: string
  relsXml?: string | null
}

/** Scans body pictures first (#1..#N), then header/footer pictures, with stable numbering shared by read & edit. */
export function scanDocxPictureSummaries(args: {
  docXml: string
  docRelsXml?: string | null
  docPartPath?: string
  headers?: readonly DocxPicturePartInput[]
  footers?: readonly DocxPicturePartInput[]
}): DocxPictureSummary[] {
  const out: DocxPictureSummary[] = []
  scanPartPictures(args.docXml, args.docRelsXml, 'body', args.docPartPath ?? 'word/document.xml', out)
  for (const h of args.headers ?? []) {
    scanPartPictures(h.xml, h.relsXml, 'header', h.partPath, out)
  }
  for (const f of args.footers ?? []) {
    scanPartPictures(f.xml, f.relsXml, 'footer', f.partPath, out)
  }
  return out
}

function formatPictureLabel(pic: DocxPictureSummary): string {
  const size =
    pic.widthCm !== null && pic.heightCm !== null ? `${pic.widthCm} x ${pic.heightCm} cm` : 'size unknown'
  const where = pic.partKind === 'body' ? '' : ` [${pic.partKind}]`
  const clip = (s: string): string => (s.length > 40 ? `${s.slice(0, 39)}\u2026` : s)
  const alt = clip(pic.alt)
  const name = clip(pic.name)
  const file = clip(pic.targetName)
  const parts: string[] = [`#${pic.index}${where} ${size}`]
  if (alt && name && alt.toLowerCase() !== name.toLowerCase()) {
    parts.push(`"${name}" (alt: ${alt})`)
  } else if (alt) {
    parts.push(`"${alt}"`)
  } else if (name) {
    parts.push(`"${name}"`)
  } else if (file) {
    parts.push(`"${file}"`)
  }
  if (
    file &&
    file.toLowerCase() !== name.toLowerCase() &&
    file.toLowerCase() !== alt.toLowerCase()
  ) {
    parts.push(`[${file}]`)
  }
  return parts.join(' ')
}

/** Formats a concise one-line picture inventory for read_file / doc read / edit_document. */
export function formatDocxPicturesLine(pictures: readonly DocxPictureSummary[], limit = 10): string {
  if (pictures.length === 0) {
    return ''
  }
  const shown = pictures.slice(0, limit).map(formatPictureLabel)
  const extra = pictures.length > limit ? ` (+${pictures.length - limit} more)` : ''
  return `Pictures: ${shown.join('; ')}${extra}`
}
