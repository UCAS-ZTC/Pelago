// Pure XML/ZIP inspection helpers for PptxPackage (macro/integrity checks, rels ownership, slide refs, app.xml counts).
import { extractXmlAttr } from '../pelago-grounding/pelago-ooxml-xml-scan'
import { assertSafeOoxmlXml, openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import {
  normalizePartPath,
  parseOoxmlRels,
  resolvePartTargetPath,
  type DocxRelEntry
} from '../pelago-office-files/pelago-docx-package-rels'
import { findDirectChildSpans, findElementSpans } from '../pelago-office-files/pelago-docx-xml-span'
import { OfficeInputError } from '../pelago-office-files/pelago-office-xml'

const MACRO_PART_RE = /(?:^|\/)(?:vbaProject\.bin|vbaData\.xml)$/i
const MACRO_CONTENT_TYPE_RE = /macroEnabled|vbaProject|vbaData/i
const OFFICE_DOC_REL_SUFFIX = '/officeDocument'

export type StoredPptxEntry = {
  path: string
  bytes: Uint8Array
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

/** Opens and validates a `.pptx` ZIP archive, rejecting macros, encryption, corruption, and zip bombs. */
export function loadValidatedPptxEntries(
  rawBytes: Uint8Array,
  label: string
): { mainPartPath: string; initial: StoredPptxEntry[] } {
  let zip: ReturnType<typeof openOoxmlZipArchive>
  try {
    zip = openOoxmlZipArchive(rawBytes, label)
  } catch (error) {
    throw new OfficeInputError(error instanceof Error ? error.message : String(error))
  }
  if (!zip.validateAllEntriesSafe()) {
    throw new OfficeInputError(
      `PowerPoint file "${label}" exceeds safe uncompressed size limits and cannot be edited.`
    )
  }
  const names = zip.listEntries()
  if (names.some((name) => MACRO_PART_RE.test(name))) {
    throw new OfficeInputError(
      `"${label}" contains macros (VBA) and cannot be edited safely. Remove macros in PowerPoint and save as a standard .pptx file first.`
    )
  }
  const initial: StoredPptxEntry[] = []
  for (const name of names) {
    const bytes = zip.readEntryBytes(name)
    if (bytes) {
      initial.push({ path: name, bytes, deleted: false })
    }
  }
  const ctEntry = initial.find((e) => e.path.toLowerCase() === '[content_types].xml')
  if (ctEntry && MACRO_CONTENT_TYPE_RE.test(decodePptxXmlBuffer(ctEntry.bytes, ctEntry.path))) {
    throw new OfficeInputError(
      `"${label}" is macro-enabled and cannot be edited safely. Save it as a standard .pptx file in PowerPoint first.`
    )
  }
  let mainPartPath = 'ppt/presentation.xml'
  const rootRels = initial.find((e) => e.path.toLowerCase() === '_rels/.rels')
  if (rootRels) {
    const docRel = parseOoxmlRels(decodePptxXmlBuffer(rootRels.bytes, rootRels.path)).find((r) =>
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
  const mainEntry = initial.find((e) => e.path.toLowerCase() === mainPartPath.toLowerCase())
  if (!mainEntry) {
    throw new OfficeInputError(
      `"${label}" is not a valid PowerPoint .pptx presentation (missing ${mainPartPath}).`
    )
  }
  const mainXml = decodePptxXmlBuffer(mainEntry.bytes, mainEntry.path)
  if (findElementSpans(mainXml, new Set(['presentation'])).length === 0) {
    throw new OfficeInputError(
      `"${label}" is not a valid PowerPoint .pptx presentation (invalid presentation XML).`
    )
  }
  return { mainPartPath, initial }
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
