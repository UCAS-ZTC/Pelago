// Pure zero-dependency PPTX slide inventory scanner (pictures, tables, notes) shared by read_file & edit_presentation.
import { posix } from 'node:path'
import { extractXmlAttr, scanXmlElements, stripXmlElements } from './pelago-ooxml-xml-scan'
import { extractSlideGraphicFrameChart, type PptxChartSummary } from './pelago-pptx-chart-scan'

export type { PptxChartSeriesSummary, PptxChartSummary } from './pelago-pptx-chart-scan'
export { MAX_PPTX_CHART_DISPLAY_POINTS } from './pelago-pptx-chart-scan'

const EMU_PER_CM = 360_000
const FALLBACK_TAGS = new Set(['Fallback'])
const REL_TAGS = new Set(['Relationship'])
const SP_TREE_TAGS = new Set(['spTree'])
const SHAPE_CONTAINER_TAGS = new Set(['pic', 'graphicFrame', 'grpSp'])
const PIC_CHILD_TAGS = new Set(['nvPicPr', 'blipFill', 'spPr'])
const GRP_PR_TAGS = new Set(['grpSpPr'])
const FRAME_CHILD_TAGS = new Set(['nvGraphicFramePr', 'tbl'])
const CNVPR_TAGS = new Set(['cNvPr'])
const BLIP_TAGS = new Set(['blip'])
const XFRM_TAGS = new Set(['xfrm'])
const EXT_TAGS = new Set(['ext', 'chExt'])
const TBL_CHILD_TAGS = new Set(['tblGrid', 'tr'])
const GRID_COL_TAGS = new Set(['gridCol'])
const TC_TAGS = new Set(['tc'])

export type PptxPictureSummary = {
  index: number
  shapeId: string
  name: string
  alt: string
  targetName: string
  embedRelId: string
  cx: number | null
  cy: number | null
  widthCm: number | null
  heightCm: number | null
}

export type PptxTableSummary = {
  index: number
  shapeId: string
  name: string
  rows: number
  cols: number
}

export type PptxSlideInventory = {
  pictures: PptxPictureSummary[]
  tables: PptxTableSummary[]
  charts: PptxChartSummary[]
}

export type PptxSlideScanOptions = {
  slidePath?: string
  readPartXml?: (partPath: string) => string | null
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

function parsePosInt(raw: string | null): number | null {
  if (!raw) {
    return null
  }
  const n = Number.parseInt(raw, 10)
  return Number.isFinite(n) && n > 0 ? n : null
}

function readGroupScale(grpInner: string): { scaleX: number; scaleY: number } {
  let scaleX = 1
  let scaleY = 1
  scanXmlElements(grpInner, GRP_PR_TAGS, (grpPr) => {
    if (!grpPr.inner) {
      return false
    }
    scanXmlElements(grpPr.inner, XFRM_TAGS, (xfrm) => {
      if (!xfrm.inner) {
        return false
      }
      let extCx: number | null = null
      let extCy: number | null = null
      let chCx: number | null = null
      let chCy: number | null = null
      scanXmlElements(xfrm.inner, EXT_TAGS, (el) => {
        if (el.localName === 'ext') {
          extCx = parsePosInt(extractXmlAttr(el.attrs, 'cx'))
          extCy = parsePosInt(extractXmlAttr(el.attrs, 'cy'))
        } else if (el.localName === 'chExt') {
          chCx = parsePosInt(extractXmlAttr(el.attrs, 'cx'))
          chCy = parsePosInt(extractXmlAttr(el.attrs, 'cy'))
        }
      })
      if (extCx && chCx) {
        scaleX = extCx / chCx
      }
      if (extCy && chCy) {
        scaleY = extCy / chCy
      }
      return false
    })
    return false
  })
  return { scaleX, scaleY }
}

function extractPictureMeta(
  picInner: string,
  relTargets: ReadonlyMap<string, string>,
  scaleX: number,
  scaleY: number
): Omit<PptxPictureSummary, 'index'> | null {
  let shapeId = ''
  let name = ''
  let alt = ''
  let embedRelId = ''
  let cx: number | null = null
  let cy: number | null = null

  scanXmlElements(picInner, PIC_CHILD_TAGS, (child) => {
    if (!child.inner) {
      return
    }
    if (child.localName === 'nvPicPr') {
      scanXmlElements(child.inner, CNVPR_TAGS, (el) => {
        shapeId = (extractXmlAttr(el.attrs, 'id') ?? '').trim()
        name = (extractXmlAttr(el.attrs, 'name') ?? '').trim()
        alt = (extractXmlAttr(el.attrs, 'descr') ?? extractXmlAttr(el.attrs, 'title') ?? '').trim()
        return false
      })
    } else if (child.localName === 'blipFill') {
      scanXmlElements(child.inner, BLIP_TAGS, (el) => {
        embedRelId = (extractXmlAttr(el.attrs, 'r:embed') ?? extractXmlAttr(el.attrs, 'r:link') ?? '').trim()
        return false
      })
    } else if (child.localName === 'spPr') {
      scanXmlElements(child.inner, XFRM_TAGS, (xfrm) => {
        if (!xfrm.inner) {
          return false
        }
        scanXmlElements(xfrm.inner, EXT_TAGS, (ext) => {
          if (ext.localName === 'ext') {
            const rawCx = parsePosInt(extractXmlAttr(ext.attrs, 'cx'))
            const rawCy = parsePosInt(extractXmlAttr(ext.attrs, 'cy'))
            if (rawCx !== null && rawCy !== null) {
              cx = Math.max(1, Math.round(rawCx * scaleX))
              cy = Math.max(1, Math.round(rawCy * scaleY))
            }
            return false
          }
          return true
        })
        return false
      })
    }
  })

  if (!embedRelId && !shapeId) {
    return null
  }
  const target = embedRelId ? (relTargets.get(embedRelId) ?? '') : ''
  const targetName = target ? posix.basename(target.replace(/\\/g, '/')) : ''
  return {
    shapeId,
    name,
    alt,
    targetName,
    embedRelId,
    cx,
    cy,
    widthCm: cx !== null ? roundCm(cx) : null,
    heightCm: cy !== null ? roundCm(cy) : null
  }
}

function extractTableMeta(frameInner: string): Omit<PptxTableSummary, 'index'> | null {
  let shapeId = ''
  let name = ''
  let foundTable = false
  let gridCols = 0
  let rows = 0
  let maxRowCols = 0

  scanXmlElements(frameInner, FRAME_CHILD_TAGS, (child) => {
    if (!child.inner) {
      return
    }
    if (child.localName === 'nvGraphicFramePr') {
      scanXmlElements(child.inner, CNVPR_TAGS, (el) => {
        shapeId = (extractXmlAttr(el.attrs, 'id') ?? '').trim()
        name = (extractXmlAttr(el.attrs, 'name') ?? '').trim()
        return false
      })
    } else if (child.localName === 'tbl') {
      foundTable = true
      scanXmlElements(child.inner, TBL_CHILD_TAGS, (tChild) => {
        if (tChild.localName === 'tblGrid' && tChild.inner) {
          scanXmlElements(tChild.inner, GRID_COL_TAGS, () => {
            gridCols += 1
          })
        } else if (tChild.localName === 'tr') {
          rows += 1
          if (tChild.inner) {
            let cellCount = 0
            scanXmlElements(tChild.inner, TC_TAGS, () => {
              cellCount += 1
            })
            if (cellCount > maxRowCols) {
              maxRowCols = cellCount
            }
          }
        }
      })
    }
  })

  if (!foundTable) {
    return null
  }
  return { shapeId, name, rows, cols: gridCols > 0 ? gridCols : maxRowCols }
}

function walkShapeContainer(
  innerXml: string,
  relTargets: ReadonlyMap<string, string>,
  scaleX: number,
  scaleY: number,
  into: PptxSlideInventory,
  options?: PptxSlideScanOptions
): void {
  scanXmlElements(innerXml, SHAPE_CONTAINER_TAGS, (el) => {
    if (!el.inner) {
      return
    }
    if (el.localName === 'pic') {
      const pic = extractPictureMeta(el.inner, relTargets, scaleX, scaleY)
      if (pic) {
        into.pictures.push({ index: into.pictures.length + 1, ...pic })
      }
    } else if (el.localName === 'graphicFrame') {
      const tbl = extractTableMeta(el.inner)
      if (tbl) {
        into.tables.push({ index: into.tables.length + 1, ...tbl })
      } else {
        const ch = extractSlideGraphicFrameChart(el.inner, relTargets, options)
        if (ch) {
          into.charts.push({ index: into.charts.length + 1, ...ch })
        }
      }
    } else if (el.localName === 'grpSp') {
      const grpScale = readGroupScale(el.inner)
      walkShapeContainer(el.inner, relTargets, scaleX * grpScale.scaleX, scaleY * grpScale.scaleY, into, options)
    }
  })
}

/** Scans pictures (#1..#N), tables (#1..#M), and charts (#1..#K) on a slide in exact document order. */
export function scanPptxSlideInventory(
  slideXml: string,
  slideRelsXml?: string | null,
  options?: PptxSlideScanOptions
): PptxSlideInventory {
  const out: PptxSlideInventory = { pictures: [], tables: [], charts: [] }
  const clean = stripXmlElements(slideXml, FALLBACK_TAGS)
  const relTargets = parseRelTargets(slideRelsXml)
  let foundSpTree = false
  scanXmlElements(clean, SP_TREE_TAGS, (tree) => {
    if (tree.inner) {
      foundSpTree = true
      walkShapeContainer(tree.inner, relTargets, 1, 1, out, options)
    }
    return false
  })
  if (!foundSpTree) {
    walkShapeContainer(clean, relTargets, 1, 1, out, options)
  }
  return out
}

export { formatPptxSlideChartLines, formatPptxSlideExtras } from './pelago-pptx-slide-format'
