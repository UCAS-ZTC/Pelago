// Shared non-XSD OOXML structural & schema-order conformance assertions for docx/xlsx/pptx test suites.
import { posix } from 'node:path'
import { extractXmlAttr, stripXmlElements } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { openOoxmlZipArchive, type OoxmlZipReader } from '../pelago-grounding/pelago-ooxml-zip'
import { PPR_ORDER, SECTPR_ORDER, STYLE_ORDER } from './pelago-docx-xml-mutate'
import { findDirectChildSpans, findElementSpans } from './pelago-docx-xml-span'
import {
  STYLESHEET_CHILD_ORDER,
  WORKBOOK_CHILD_ORDER,
  WORKSHEET_CHILD_ORDER
} from './pelago-xlsx-xml-splice'

const SKIP_FALLBACK = new Set(['Fallback'])
const SKIP_EXT_FALLBACK = new Set(['extLst', 'Fallback'])
const TCPR_ORDER = ['cnfStyle', 'tcW', 'gridSpan', 'hMerge', 'vMerge', 'tcBorders', 'shd', 'noWrap', 'tcMar', 'textDirection', 'tcFitText', 'vAlign', 'hideMark', 'headers', 'cellIns', 'cellDel', 'cellMerge', 'tcPrChange'] as const
const NUMBERING_ORDER = ['numPicBullet', 'abstractNum', 'num', 'numIdMacAtCleanup'] as const
const SPPR_ORDER = ['xfrm', 'custGeom', 'prstGeom', 'noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill', 'ln', 'effectLst', 'effectDag', 'scene3d', 'sp3d', 'extLst'] as const
const CHART_SER_ORDER = ['idx', 'order', 'tx', 'spPr', 'invertIfNegative', 'marker', 'explosion', 'pictureOptions', 'dPt', 'dLbls', 'trendline', 'errBars', 'cat', 'xVal', 'val', 'yVal', 'bubbleSize', 'bubble3D', 'shape', 'smooth', 'extLst'] as const
const PRES_ORDER = ['sldMasterIdLst', 'notesMasterIdLst', 'handoutMasterIdLst', 'sldIdLst', 'sldSz', 'notesSz', 'smartTags', 'embeddedFontLst', 'custShowLst', 'photoAlbum', 'custDataLst', 'kinsoku', 'defaultTextStyle', 'modifyVerifier', 'extLst'] as const

const ORDER_BY_TAG: Readonly<Record<string, readonly string[]>> = {
  'w:pPr': PPR_ORDER, 'w:tcPr': TCPR_ORDER, 'w:style': STYLE_ORDER, 'w:sectPr': SECTPR_ORDER,
  'w:numbering': NUMBERING_ORDER, 'p:spPr': SPPR_ORDER, 'a:spPr': SPPR_ORDER, 'pic:spPr': SPPR_ORDER,
  'xdr:spPr': SPPR_ORDER, 'c:ser': CHART_SER_ORDER, 'p:presentation': PRES_ORDER,
  worksheet: WORKSHEET_CHILD_ORDER, workbook: WORKBOOK_CHILD_ORDER, styleSheet: STYLESHEET_CHILD_ORDER
}
const ORDER_SCAN_LOCALS = new Set(['pPr', 'tcPr', 'style', 'sectPr', 'numbering', 'spPr', 'ser', 'presentation', 'worksheet', 'workbook', 'styleSheet', 'rPr'])

function assertChildOrder(xml: string, part: string): void {
  const clean = stripXmlElements(xml, SKIP_FALLBACK)
  for (const el of findElementSpans(clean, ORDER_SCAN_LOCALS, { skipLocalNames: SKIP_FALLBACK })) {
    if (el.selfClosing) { continue }
    const children = findDirectChildSpans(clean, el.openEnd, el.closeStart).filter((c) => c.localName !== 'AlternateContent')
    if (el.tagName === 'w:rPr') {
      const idx = children.findIndex((c) => c.localName === 'rPrChange')
      if (idx !== -1 && idx !== children.length - 1) { throw new Error(`${part}: <w:rPrChange> must be last in <w:rPr>`) }
      continue
    }
    const order = ORDER_BY_TAG[el.tagName]
    if (!order) { continue }
    let lastRank = -1
    let lastName = ''
    for (const ch of children) {
      const rank = order.indexOf(ch.localName)
      if (rank === -1) { continue }
      if (rank < lastRank) {
        throw new Error(`${part}: <${el.tagName}> child <${ch.tagName}> appears after <${lastName}> (violates ECMA-376 order)`)
      }
      lastRank = rank
      lastName = ch.tagName
    }
  }
}

function assertDrawingGeometryAndText(xml: string, part: string): void {
  const clean = stripXmlElements(xml, SKIP_FALLBACK)
  for (const m of clean.matchAll(/<a:(off|chOff|ext|chExt)\b([^>]*?)\/?>/g)) {
    const tag = m[1]!
    const attrs = m[2] ?? ''
    const names = [...attrs.matchAll(/([\w:.-]+)\s*=/g)].map((a) => a[1]!)
    if (tag === 'ext' && names.includes('uri')) { continue }
    const isOff = tag === 'off' || tag === 'chOff'
    const expected = isOff ? ['x', 'y'] : ['cx', 'cy']
    if ([...names].toSorted().join(' ') !== [...expected].toSorted().join(' ')) {
      throw new Error(`${part}: <a:${tag}> has invalid attributes (${m[0]}), expected only ${expected.join(' ')}`)
    }
    for (const k of expected) {
      const val = extractXmlAttr(attrs, k) ?? ''
      if (!/^-?\d+$/.test(val) || (!isOff && Number(val) < 0)) {
        throw new Error(`${part}: <a:${tag}> attribute ${k}="${val}" is not a valid coordinate`)
      }
    }
  }
  if (/<a:t\s+[^>]*xml:space=/.test(clean)) {
    throw new Error(`${part}: forbidden xml:space attribute on DrawingML <a:t>`)
  }
}

function assertRelsAndTargets(zip: OoxmlZipReader, parts: ReadonlyMap<string, string>, label: string): void {
  const entries = new Set(zip.listEntries())
  const relsByOwner = new Map<string, Map<string, { type: string; target: string; external: boolean }>>()
  for (const [path, xml] of parts) {
    if (!path.endsWith('.rels')) { continue }
    const owner = path === '_rels/.rels'
      ? ''
      : path.replace(/\/_rels\/([^/]+)\.rels$/, '/$1').replace(/^_rels\/([^/]+)\.rels$/, '$1')
    const map = new Map<string, { type: string; target: string; external: boolean }>()
    for (const m of xml.matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
      const attrs = m[1] ?? ''
      const id = extractXmlAttr(attrs, 'Id') ?? ''
      const type = extractXmlAttr(attrs, 'Type') ?? ''
      const target = extractXmlAttr(attrs, 'Target') ?? ''
      const external = (extractXmlAttr(attrs, 'TargetMode') ?? '').toLowerCase() === 'external'
      if (!id || map.has(id)) { throw new Error(`${label} ${path}: missing or duplicate Relationship Id="${id}"`) }
      if (!external) {
        const resolved = target.startsWith('/')
          ? target.slice(1)
          : posix.normalize(posix.join(owner ? posix.dirname(owner) : '', decodeURIComponent(target)))
        if (!entries.has(resolved)) { throw new Error(`${label} ${path}: relationship ${id} points to missing part "${resolved}"`) }
        map.set(id, { type, target: resolved, external })
      } else {
        map.set(id, { type, target, external })
      }
    }
    relsByOwner.set(owner, map)
  }
  for (const [path, xml] of parts) {
    if (path.endsWith('.rels') || path === '[Content_Types].xml') { continue }
    const clean = stripXmlElements(xml, SKIP_FALLBACK)
    const rels = relsByOwner.get(path)
    for (const m of clean.matchAll(/\br:(id|embed|link)="([^"]+)"/g)) {
      if (!rels?.has(m[2]!)) { throw new Error(`${label} ${path}: unresolved relationship reference r:${m[1]}="${m[2]}"`) }
    }
  }
  const masterThemes = new Map<string, string>()
  for (const [owner, rels] of relsByOwner) {
    if (!/^ppt\/(?:slide|notes|handout)Masters\//.test(owner)) { continue }
    for (const rel of rels.values()) {
      if (!rel.external && rel.type.toLowerCase().endsWith('/theme')) {
        const prev = masterThemes.get(rel.target)
        if (prev && prev !== owner) { throw new Error(`${label}: masters ${prev} and ${owner} share theme ${rel.target}`) }
        masterThemes.set(rel.target, owner)
      }
    }
  }
}

function assertXlsxInvariants(parts: ReadonlyMap<string, string>, label: string): void {
  const sstXml = parts.get('xl/sharedStrings.xml')
  const siCount = sstXml ? findElementSpans(sstXml, new Set(['si'])).length : 0
  if (sstXml) {
    const decl = extractXmlAttr(sstXml.slice(0, sstXml.indexOf('>') + 1), 'uniqueCount')
    if (decl !== null && Number(decl) !== siCount) { throw new Error(`${label} xl/sharedStrings.xml: uniqueCount="${decl}" != ${siCount}`) }
  }
  const stylesXml = parts.get('xl/styles.xml')
  let cellXfCount = 0
  if (stylesXml) {
    const csXfs = findElementSpans(stylesXml, new Set(['cellStyleXfs']))[0]
    const csCount = csXfs ? findDirectChildSpans(stylesXml, csXfs.openEnd, csXfs.closeStart).filter((c) => c.localName === 'xf').length : 0
    const cXfs = findElementSpans(stylesXml, new Set(['cellXfs']))[0]
    const xfs = cXfs ? findDirectChildSpans(stylesXml, cXfs.openEnd, cXfs.closeStart).filter((c) => c.localName === 'xf') : []
    cellXfCount = xfs.length
    for (const xf of xfs) {
      const xfId = extractXmlAttr(xf.attrs, 'xfId')
      if (xfId !== null && (csCount === 0 || Number(xfId) < 0 || Number(xfId) >= csCount)) {
        throw new Error(`${label} xl/styles.xml: cellXfs xfId="${xfId}" out of bounds (cellStyleXfs=${csCount})`)
      }
    }
  }
  for (const [path, xml] of parts) {
    if (!/^xl\/worksheets\/sheet\d+\.xml$/i.test(path)) { continue }
    for (const c of findElementSpans(xml, new Set(['c']))) {
      const s = extractXmlAttr(c.attrs, 's')
      if (s !== null && stylesXml && (Number(s) < 0 || Number(s) >= cellXfCount)) {
        throw new Error(`${label} ${path}: cell s="${s}" out of bounds (cellXfs=${cellXfCount})`)
      }
      if (extractXmlAttr(c.attrs, 't') === 's') {
        const v = findDirectChildSpans(xml, c.openEnd, c.closeStart).find((ch) => ch.localName === 'v')
        const idx = v ? Number(xml.slice(v.openEnd, v.closeStart).trim()) : -1
        if (!Number.isInteger(idx) || idx < 0 || idx >= siCount) {
          throw new Error(`${label} ${path}: shared string index ${idx} out of bounds (0..${siCount - 1})`)
        }
      }
    }
  }
}

function assertDocxAndPptxInvariants(parts: ReadonlyMap<string, string>, label: string): void {
  for (const [path, xml] of parts) {
    if (!path.startsWith('word/') || !path.endsWith('.xml')) { continue }
    const clean = stripXmlElements(xml, SKIP_FALLBACK)
    for (const tc of findElementSpans(clean, new Set(['tc']), { skipLocalNames: SKIP_FALLBACK })) {
      const nonPr = findDirectChildSpans(clean, tc.openEnd, tc.closeStart).filter((c) => c.localName !== 'tcPr')
      if (!nonPr.some((c) => c.localName === 'p') || nonPr.at(-1)?.localName !== 'p') {
        throw new Error(`${label} ${path}: <w:tc> must contain and end with <w:p>`)
      }
    }
  }
  const presXml = parts.get('ppt/presentation.xml')
  if (presXml) {
    const cleanPres = stripXmlElements(presXml, SKIP_FALLBACK)
    const sldIds = new Set<number>()
    const sldIdLst = findElementSpans(cleanPres, new Set(['sldIdLst']), { skipLocalNames: SKIP_EXT_FALLBACK })[0]
    if (sldIdLst) {
      for (const el of findDirectChildSpans(cleanPres, sldIdLst.openEnd, sldIdLst.closeStart)) {
        if (el.localName !== 'sldId') { continue }
        const id = Number(extractXmlAttr(el.attrs, 'id') ?? '0')
        if (!Number.isInteger(id) || id < 256 || sldIds.has(id)) { throw new Error(`${label} ppt/presentation.xml: invalid or duplicate p:sldId id="${id}"`) }
        sldIds.add(id)
      }
    }
    const masterIds = new Set<string>()
    const masterLst = findElementSpans(cleanPres, new Set(['sldMasterIdLst']), { skipLocalNames: SKIP_EXT_FALLBACK })[0]
    if (masterLst) {
      for (const el of findDirectChildSpans(cleanPres, masterLst.openEnd, masterLst.closeStart)) {
        if (el.localName !== 'sldMasterId') { continue }
        const id = extractXmlAttr(el.attrs, 'id')
        if (id !== null) {
          if (masterIds.has(id)) { throw new Error(`${label} ppt/presentation.xml: duplicate p:sldMasterId id="${id}"`) }
          masterIds.add(id)
        }
      }
    }
  }
  const layoutIds = new Set<string>()
  for (const [path, xml] of parts) {
    const clean = stripXmlElements(xml, SKIP_FALLBACK)
    if (/^ppt\/slideMasters\/slideMaster\d+\.xml$/i.test(path)) {
      for (const el of findElementSpans(clean, new Set(['sldLayoutId']))) {
        const id = extractXmlAttr(el.attrs, 'id') ?? ''
        if (!id || layoutIds.has(id)) { throw new Error(`${label} ${path}: missing or duplicate p:sldLayoutId id="${id}"`) }
        layoutIds.add(id)
      }
    } else if (/^ppt\/slides\/slide\d+\.xml$/i.test(path)) {
      const cnvIds = new Set<string>()
      for (const el of findElementSpans(clean, new Set(['cNvPr']))) {
        if (el.tagName !== 'p:cNvPr') { continue }
        const id = extractXmlAttr(el.attrs, 'id') ?? ''
        if (!id || cnvIds.has(id)) { throw new Error(`${label} ${path}: missing or duplicate p:cNvPr id="${id}"`) }
        cnvIds.add(id)
      }
      for (const tx of findElementSpans(clean, new Set(['txBody']))) {
        if (tx.selfClosing || !findDirectChildSpans(clean, tx.openEnd, tx.closeStart).some((c) => c.localName === 'p')) {
          throw new Error(`${label} ${path}: empty <${tx.tagName}> without <a:p>`)
        }
      }
    }
  }
}

/** Runs all shared non-XSD OOXML structural and schema-order invariants on an open ZIP + parsed XML map. */
export function assertOoxmlPackageInvariants(
  zip: OoxmlZipReader,
  parts: ReadonlyMap<string, string>,
  label = 'written file'
): void {
  const ctXml = parts.get('[Content_Types].xml') ?? ''
  for (const m of ctXml.matchAll(/<Override\b[^>]*\bPartName="\/([^"]+)"/g)) {
    if (!zip.hasEntry(m[1]!)) { throw new Error(`${label}: [Content_Types].xml Override points to missing part "/${m[1]}"`) }
  }
  for (const [path, xml] of parts) {
    if (!path.endsWith('.rels') && path !== '[Content_Types].xml') {
      assertChildOrder(xml, `${label}:${path}`)
      assertDrawingGeometryAndText(xml, `${label}:${path}`)
    }
  }
  assertRelsAndTargets(zip, parts, label)
  assertXlsxInvariants(parts, label)
  assertDocxAndPptxInvariants(parts, label)

  for (const entry of zip.listEntries()) {
    if (!/\.xlsx$/i.test(entry)) { continue }
    const subBytes = zip.readEntryBytes(entry)
    if (!subBytes) { continue }
    const subZip = openOoxmlZipArchive(subBytes, `${label}!${entry}`)
    const subParts = new Map<string, string>()
    for (const p of subZip.listEntries()) {
      if (p.endsWith('.xml') || p.endsWith('.rels')) { subParts.set(p, subZip.readXmlEntry(p) ?? '') }
    }
    assertOoxmlPackageInvariants(subZip, subParts, `${label}!${entry}`)
  }
}
