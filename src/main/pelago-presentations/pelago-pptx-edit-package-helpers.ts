// Pure XML/ZIP inspection helpers for PptxPackage (macro/integrity checks, rels ownership, slide refs, app.xml counts).
import { decodeXmlEntities, extractXmlAttr, scanXmlElements, stripXmlElements } from '../pelago-grounding/pelago-ooxml-xml-scan'
import {
  assertSafeOoxmlXml,
  openOoxmlZipArchive,
  type OoxmlZipRawEntry,
  type OoxmlZipReader
} from '../pelago-grounding/pelago-ooxml-zip'
import {
  normalizePartPath,
  parseOoxmlRels,
  resolvePartTargetPath,
  type DocxRelEntry
} from '../pelago-office-files/pelago-docx-package-rels'
import { findDirectChildSpans, findElementSpans } from '../pelago-office-files/pelago-docx-xml-span'
import { escapeOfficeXml, OfficeInputError } from '../pelago-office-files/pelago-office-xml'

const MACRO_PART_RE = /(?:^|\/)(?:vbaProject\.bin|vbaData\.xml)$/i
const MACRO_CONTENT_TYPE_RE = /macroEnabled|vbaProject|vbaData/i
const OFFICE_DOC_REL_SUFFIX = '/officeDocument'

export type StoredPptxEntry = {
  path: string
  raw?: OoxmlZipRawEntry
  bytes?: Uint8Array
  dirty: boolean
  deleted: boolean
}

export type PptxSlideRef = {
  slideNumber: number
  slideId: string
  rId: string
  partPath: string
}

export function decodePptxXmlBuffer(raw: Uint8Array, entryName: string): string {
  let xml: string
  if (raw.byteLength >= 3 && raw[0] === 0xef && raw[1] === 0xbb && raw[2] === 0xbf) {
    xml = new TextDecoder('utf-8', { fatal: false }).decode(raw.subarray(3))
  } else if (raw.byteLength >= 2 && raw[0] === 0xff && raw[1] === 0xfe) {
    xml = new TextDecoder('utf-16le', { fatal: false }).decode(raw.subarray(2))
  } else if (raw.byteLength >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
    xml = new TextDecoder('utf-16be', { fatal: false }).decode(raw.subarray(2))
  } else {
    xml = new TextDecoder('utf-8', { fatal: false }).decode(raw)
  }
  assertSafeOoxmlXml(xml, entryName)
  return xml
}

export function ownerPathForRelsPart(relsPartPath: string): string {
  const norm = normalizePartPath(relsPartPath)
  if (norm.toLowerCase() === '_rels/.rels') {
    return ''
  }
  const idx = norm.toLowerCase().lastIndexOf('/_rels/')
  if (idx !== -1) {
    const dir = norm.slice(0, idx)
    const file = norm.slice(idx + 7).replace(/\.rels$/i, '')
    return `${dir}/${file}`
  }
  return norm.replace(/^_rels\//i, '').replace(/\.rels$/i, '')
}

/** Opens and validates a `.pptx` ZIP archive lazily, streaming untouched entries raw without inflating media. */
export function loadValidatedPptxEntries(
  rawBytes: Uint8Array,
  label: string
): { zip: OoxmlZipReader; mainPartPath: string; initial: StoredPptxEntry[] } {
  let zip: ReturnType<typeof openOoxmlZipArchive>
  try {
    zip = openOoxmlZipArchive(rawBytes, label)
    zip.assertAllEntriesSafe()
  } catch (error) {
    throw new OfficeInputError(error instanceof Error ? error.message : String(error))
  }
  const names = zip.listEntries()
  if (names.some((name) => MACRO_PART_RE.test(name))) {
    throw new OfficeInputError(
      `"${label}" contains macros (VBA) and cannot be edited safely. Remove macros in PowerPoint and save as a standard .pptx file first.`
    )
  }
  const initial: StoredPptxEntry[] = []
  for (const name of names) {
    const raw = zip.readRawEntry(name)
    if (raw) {
      initial.push({ path: raw.path, raw, dirty: false, deleted: false })
    }
  }
  const ctEntry = initial.find((e) => e.path.toLowerCase() === '[content_types].xml')
  if (ctEntry) {
    const ctBytes = zip.readEntryBytes(ctEntry.path)
    if (ctBytes) {
      ctEntry.bytes = ctBytes
      if (MACRO_CONTENT_TYPE_RE.test(decodePptxXmlBuffer(ctBytes, ctEntry.path))) {
        throw new OfficeInputError(
          `"${label}" is macro-enabled and cannot be edited safely. Save it as a standard .pptx file in PowerPoint first.`
        )
      }
    }
  }
  let mainPartPath = 'ppt/presentation.xml'
  const rootRels = initial.find((e) => e.path.toLowerCase() === '_rels/.rels')
  if (rootRels) {
    const relBytes = zip.readEntryBytes(rootRels.path)
    if (relBytes) {
      rootRels.bytes = relBytes
      const docRel = parseOoxmlRels(decodePptxXmlBuffer(relBytes, rootRels.path)).find((r) =>
        r.type.endsWith(OFFICE_DOC_REL_SUFFIX)
      )
      if (docRel) {
        const resolved = normalizePartPath(docRel.target).toLowerCase()
        const match = initial.find((e) => e.path.toLowerCase() === resolved)
        if (match) {
          mainPartPath = match.path
        }
      }
    }
  }
  const mainEntry = initial.find((e) => e.path.toLowerCase() === mainPartPath.toLowerCase())
  if (!mainEntry) {
    throw new OfficeInputError(
      `"${label}" is not a valid PowerPoint .pptx presentation (missing ${mainPartPath}).`
    )
  }
  const mainBytes = zip.readEntryBytes(mainEntry.path)
  if (!mainBytes) {
    throw new OfficeInputError(
      `"${label}" is not a valid PowerPoint .pptx presentation (unreadable ${mainPartPath}).`
    )
  }
  mainEntry.bytes = mainBytes
  const mainXml = decodePptxXmlBuffer(mainBytes, mainEntry.path)
  if (findElementSpans(mainXml, new Set(['presentation'])).length === 0) {
    throw new OfficeInputError(
      `"${label}" is not a valid PowerPoint .pptx presentation (invalid presentation XML).`
    )
  }
  return { zip, mainPartPath, initial }
}

const SLIDE_TITLES_LABELS = new Set([
  'slide titles',
  '\u5e7b\u706f\u7247\u6807\u9898',
  '\u6295\u5f71\u7247\u6a19\u984c'
])

export function extractFirstSlideTitle(slideXml: string, fallback: string): string {
  const xml = stripXmlElements(slideXml, new Set(['Fallback']))
  let title = ''
  scanXmlElements(xml, new Set(['p']), (p) => {
    if (!p.inner) {
      return true
    }
    let txt = ''
    scanXmlElements(p.inner, new Set(['t']), (t) => {
      if (t.inner) {
        txt += decodeXmlEntities(t.inner)
      }
    })
    const clean = txt.replace(/\s+/g, ' ').trim()
    if (clean) {
      title = clean.slice(0, 120)
      return false
    }
    return true
  })
  return title || fallback
}

/** Synchronizes `<Slides>`, `<Notes>`, `<HeadingPairs>`, and `<TitlesOfParts>` in `docProps/app.xml`. */
export function syncPptxAppXmlCounts(
  appXml: string,
  slideCount: number,
  notesCount: number,
  slideTitles: readonly string[]
): string {
  let next = appXml.replace(/<Slides>\d+<\/Slides>/, `<Slides>${slideCount}</Slides>`)
  next = next.replace(/<Notes>\d+<\/Notes>/, `<Notes>${notesCount}</Notes>`)
  const hpSpan = findElementSpans(next, new Set(['HeadingPairs']))[0]
  const tpSpan = findElementSpans(next, new Set(['TitlesOfParts']))[0]
  if (!hpSpan || !tpSpan) {
    return next
  }
  const hpVec = findElementSpans(next, new Set(['vector']), {
    rangeStart: hpSpan.openEnd,
    rangeEnd: hpSpan.closeStart
  })[0]
  const tpVec = findElementSpans(next, new Set(['vector']), {
    rangeStart: tpSpan.openEnd,
    rangeEnd: tpSpan.closeStart
  })[0]
  if (!hpVec || !tpVec) {
    return next
  }
  const variants = findDirectChildSpans(next, hpVec.openEnd, hpVec.closeStart).filter(
    (c) => c.localName === 'variant'
  )
  const pairs: { label: string; count: number; countSpanStart: number; countSpanEnd: number }[] = []
  for (let i = 0; i + 1 < variants.length; i += 2) {
    const labelEl = findDirectChildSpans(next, variants[i]!.openEnd, variants[i]!.closeStart)[0]
    const countEl = findDirectChildSpans(next, variants[i + 1]!.openEnd, variants[i + 1]!.closeStart)[0]
    if (!labelEl || !countEl) {
      continue
    }
    const label = next.slice(labelEl.openEnd, labelEl.closeStart).trim()
    const count = Number.parseInt(next.slice(countEl.openEnd, countEl.closeStart).trim(), 10)
    if (Number.isInteger(count) && count >= 0) {
      pairs.push({ label, count, countSpanStart: countEl.openEnd, countSpanEnd: countEl.closeStart })
    }
  }
  const slidePairIdx = pairs.findIndex((p) => SLIDE_TITLES_LABELS.has(p.label.toLowerCase()))
  if (slidePairIdx === -1) {
    return next
  }
  const lpstrs = findDirectChildSpans(next, tpVec.openEnd, tpVec.closeStart).filter(
    (c) => c.localName === 'lpstr'
  )
  const beforeCount = pairs.slice(0, slidePairIdx).reduce((sum, p) => sum + p.count, 0)
  const oldSlidePair = pairs[slidePairIdx]!
  const afterStart = beforeCount + oldSlidePair.count
  if (afterStart > lpstrs.length) {
    return next
  }
  const keptBefore = lpstrs.slice(0, beforeCount).map((s) => next.slice(s.start, s.end))
  const keptAfter = lpstrs.slice(afterStart).map((s) => next.slice(s.start, s.end))
  const newTitleEls = slideTitles.map((t) => `<vt:lpstr>${escapeOfficeXml(t || 'Slide')}</vt:lpstr>`)
  const allTp = [...keptBefore, ...newTitleEls, ...keptAfter]
  const newTpVec = `<vt:vector size="${allTp.length}" baseType="lpstr">${allTp.join('')}</vt:vector>`

  // Apply splice to TitlesOfParts and HeadingPairs in descending offset order.
  const edits = [
    { start: oldSlidePair.countSpanStart, end: oldSlidePair.countSpanEnd, replacement: String(slideCount) },
    { start: tpVec.start, end: tpVec.end, replacement: newTpVec }
  ].sort((a, b) => b.start - a.start)
  for (const e of edits) {
    next = next.slice(0, e.start) + e.replacement + next.slice(e.end)
  }
  return next
}

export function extractPresentationSlideRefs(
  presXml: string,
  mainPartPath: string,
  rels: readonly DocxRelEntry[],
  hasPart: (path: string) => boolean
): PptxSlideRef[] {
  const relMap = new Map(
    rels
      .filter((r) => r.targetMode !== 'External')
      .map((r) => [r.id, resolvePartTargetPath(mainPartPath, r.target)])
  )
  const sldIdLst = findElementSpans(presXml, new Set(['sldIdLst']), {
    skipLocalNames: new Set(['extLst', 'Fallback'])
  })[0]
  if (!sldIdLst) {
    return []
  }
  const out: PptxSlideRef[] = []
  for (const el of findDirectChildSpans(presXml, sldIdLst.openEnd, sldIdLst.closeStart)) {
    if (el.localName !== 'sldId') {
      continue
    }
    const slideId = (extractXmlAttr(el.attrs, 'id') ?? '').trim()
    const rId = (extractXmlAttr(el.attrs, 'r:id') ?? '').trim()
    const partPath = rId ? relMap.get(rId) : undefined
    if (slideId && rId && partPath && hasPart(partPath)) {
      out.push({ slideNumber: out.length + 1, slideId, rId, partPath })
    }
  }
  return out
}
