// Safe in-memory OOXML (.docx) package loader/writer with byte-for-byte retention of untouched parts.
import { extname } from 'node:path'
import {
  assertSafeOoxmlXml,
  openOoxmlZipArchive,
  PELAGO_OOXML_MAX_COMPRESSED_BYTES,
  PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES
} from '../pelago-grounding/pelago-ooxml-zip'
import {
  buildOoxmlZipBuffer,
  type OoxmlZipInputEntry
} from '../pelago-presentations/pelago-ooxml-zip-writer'
import {
  appendRelToRelsXml,
  ensureDefaultContentTypeXml,
  ensureOverrideContentTypeXml,
  normalizePartPath,
  parseOoxmlRels,
  relsPathForPart,
  removeOverrideContentTypeXml,
  removeRelFromRelsXml,
  resolvePartTargetPath,
  type DocxRelEntry
} from './pelago-docx-package-rels'
import { OFFICE_REL_NS, OfficeInputError } from './pelago-office-xml'

export { OFFICE_REL_NS, parseOoxmlRels, relsPathForPart, resolvePartTargetPath, type DocxRelEntry }

const MACRO_PART_RE = /(?:^|\/)(?:vbaProject\.bin|vbaData\.xml)$/i
const MACRO_CONTENT_TYPE_RE = /macroEnabled|vbaProject/i
const BINARY_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.emf', '.wmf', '.bmp', '.tif', '.tiff', '.mp4', '.zip'])
const OFFICE_DOC_REL_SUFFIX = '/officeDocument'

type StoredEntry = {
  path: string
  bytes: Uint8Array
  deleted: boolean
}

function decodeXmlBuffer(raw: Uint8Array, entryName: string): string {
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

/** Mutable in-memory OOXML package that retains untouched entries byte-for-byte. */
export class DocxPackage {
  readonly mainPartPath: string
  private readonly order: string[] = []
  private readonly entries = new Map<string, StoredEntry>()

  private constructor(mainPartPath: string, initial: StoredEntry[]) {
    this.mainPartPath = mainPartPath
    for (const entry of initial) {
      const key = entry.path.toLowerCase()
      this.order.push(key)
      this.entries.set(key, entry)
    }
  }

  static open(rawBytes: Uint8Array, label = 'document.docx'): DocxPackage {
    let zip: ReturnType<typeof openOoxmlZipArchive>
    try {
      zip = openOoxmlZipArchive(rawBytes, label)
    } catch (error) {
      throw new OfficeInputError(error instanceof Error ? error.message : String(error))
    }
    if (!zip.validateAllEntriesSafe()) {
      throw new OfficeInputError(`Word file "${label}" exceeds safe uncompressed size limits and cannot be edited.`)
    }
    const names = zip.listEntries()
    if (names.some((name) => MACRO_PART_RE.test(name))) {
      throw new OfficeInputError(
        `"${label}" contains macros (VBA) and cannot be edited safely. Remove macros in Word and save as a standard .docx file first.`
      )
    }
    const initial: StoredEntry[] = []
    for (const name of names) {
      const bytes = zip.readEntryBytes(name)
      if (bytes) {
        initial.push({ path: name, bytes, deleted: false })
      }
    }
    const ctEntry = initial.find((e) => e.path.toLowerCase() === '[content_types].xml')
    if (ctEntry && MACRO_CONTENT_TYPE_RE.test(decodeXmlBuffer(ctEntry.bytes, ctEntry.path))) {
      throw new OfficeInputError(
        `"${label}" is macro-enabled and cannot be edited safely. Save it as a standard .docx file in Word first.`
      )
    }
    let mainPartPath = 'word/document.xml'
    const rootRels = initial.find((e) => e.path.toLowerCase() === '_rels/.rels')
    if (rootRels) {
      const docRel = parseOoxmlRels(decodeXmlBuffer(rootRels.bytes, rootRels.path)).find((r) =>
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
    if (!initial.some((e) => e.path.toLowerCase() === mainPartPath.toLowerCase())) {
      throw new OfficeInputError(`"${label}" is not a valid Word .docx document (missing ${mainPartPath}).`)
    }
    return new DocxPackage(mainPartPath, initial)
  }

  hasPart(path: string): boolean {
    const entry = this.entries.get(normalizePartPath(path).toLowerCase())
    return Boolean(entry && !entry.deleted)
  }

  listParts(): string[] {
    return this.order
      .map((key) => this.entries.get(key))
      .filter((e): e is StoredEntry => Boolean(e && !e.deleted))
      .map((e) => e.path)
  }

  readBytes(path: string): Uint8Array | null {
    const entry = this.entries.get(normalizePartPath(path).toLowerCase())
    return entry && !entry.deleted ? entry.bytes : null
  }

  readXml(path: string): string | null {
    const bytes = this.readBytes(path)
    return bytes ? decodeXmlBuffer(bytes, path) : null
  }

  writeXml(path: string, xml: string): void {
    const clean = normalizePartPath(path)
    const key = clean.toLowerCase()
    const nextBytes = Buffer.from(xml, 'utf8')
    const existing = this.entries.get(key)
    if (existing) {
      if (!existing.deleted && Buffer.compare(existing.bytes, nextBytes) === 0) {
        return
      }
      existing.bytes = nextBytes
      existing.deleted = false
      return
    }
    this.order.push(key)
    this.entries.set(key, { path: clean, bytes: nextBytes, deleted: false })
  }

  writeBytes(path: string, bytes: Uint8Array): void {
    const clean = normalizePartPath(path)
    const key = clean.toLowerCase()
    const existing = this.entries.get(key)
    if (existing) {
      existing.bytes = bytes
      existing.deleted = false
      return
    }
    this.order.push(key)
    this.entries.set(key, { path: clean, bytes, deleted: false })
  }

  deletePart(path: string): void {
    const entry = this.entries.get(normalizePartPath(path).toLowerCase())
    if (entry) {
      entry.deleted = true
    }
  }

  readPartRels(partPath: string): DocxRelEntry[] {
    return parseOoxmlRels(this.readXml(relsPathForPart(partPath)))
  }

  allocateRelId(partPath: string, prefix = 'rId'): string {
    const used = new Set(this.readPartRels(partPath).map((r) => r.id))
    let maxNum = 0
    for (const id of used) {
      const m = /(\d+)$/.exec(id)
      if (m) {
        maxNum = Math.max(maxNum, Number.parseInt(m[1]!, 10))
      }
    }
    let next = maxNum + 1
    while (used.has(`${prefix}${next}`)) {
      next += 1
    }
    return `${prefix}${next}`
  }

  addPartRel(partPath: string, rel: { id?: string; type: string; target: string; external?: boolean }): string {
    const relsPath = relsPathForPart(partPath)
    const id = rel.id ?? this.allocateRelId(partPath)
    this.writeXml(relsPath, appendRelToRelsXml(this.readXml(relsPath), { ...rel, id }))
    return id
  }

  removePartRel(partPath: string, relId: string): void {
    const relsPath = relsPathForPart(partPath)
    const xml = this.readXml(relsPath)
    if (!xml) {
      return
    }
    const next = removeRelFromRelsXml(xml, relId)
    if (next !== xml) {
      this.writeXml(relsPath, next)
    }
  }

  allocateMediaPath(ext: 'png' | 'jpeg'): { partPath: string; relTarget: string } {
    const used = new Set(this.listParts().map((p) => p.toLowerCase()))
    let index = 1
    while (
      used.has(`word/media/image${index}.png`) ||
      used.has(`word/media/image${index}.jpg`) ||
      used.has(`word/media/image${index}.jpeg`)
    ) {
      index += 1
    }
    return { partPath: `word/media/image${index}.${ext}`, relTarget: `media/image${index}.${ext}` }
  }

  ensureDefaultContentType(extension: string, contentType: string): void {
    const xml = this.readXml('[Content_Types].xml')
    if (xml) {
      this.writeXml('[Content_Types].xml', ensureDefaultContentTypeXml(xml, extension, contentType))
    }
  }

  ensureOverrideContentType(partPath: string, contentType: string): void {
    const xml = this.readXml('[Content_Types].xml')
    if (xml) {
      this.writeXml('[Content_Types].xml', ensureOverrideContentTypeXml(xml, partPath, contentType))
    }
  }

  removeOverrideContentType(partPath: string): void {
    const xml = this.readXml('[Content_Types].xml')
    if (xml) {
      this.writeXml('[Content_Types].xml', removeOverrideContentTypeXml(xml, partPath))
    }
  }

  listHeaderFooterParts(kind: 'header' | 'footer'): string[] {
    const found = new Set<string>()
    for (const rel of this.readPartRels(this.mainPartPath)) {
      if (rel.targetMode !== 'External' && rel.type.endsWith(`/${kind}`)) {
        const resolved = resolvePartTargetPath(this.mainPartPath, rel.target)
        if (this.hasPart(resolved)) {
          found.add(resolved)
        }
      }
    }
    const pattern = kind === 'header' ? /^word\/header\d+\.xml$/i : /^word\/footer\d+\.xml$/i
    for (const part of this.listParts()) {
      if (pattern.test(part)) {
        found.add(part)
      }
    }
    const sortKey = (p: string): number => {
      const m = /(\d+)\.xml$/i.exec(p)
      return m ? Number.parseInt(m[1]!, 10) : Number.MAX_SAFE_INTEGER
    }
    return [...found].toSorted((a, b) => sortKey(a) - sortKey(b) || a.localeCompare(b))
  }

  isPartReferencedByAnyRel(partPath: string): boolean {
    const targetLower = normalizePartPath(partPath).toLowerCase()
    for (const entryPath of this.listParts()) {
      if (!entryPath.toLowerCase().endsWith('.rels')) {
        continue
      }
      const ownerPath = entryPath.replace(/(?:^|\/)_rels\/([^/]+)\.rels$/i, (_, name: string) =>
        entryPath.includes('/_rels/') ? `${entryPath.slice(0, entryPath.indexOf('/_rels/'))}/${name}` : name
      )
      for (const rel of parseOoxmlRels(this.readXml(entryPath))) {
        if (rel.targetMode !== 'External' && resolvePartTargetPath(ownerPath, rel.target).toLowerCase() === targetLower) {
          return true
        }
      }
    }
    return false
  }

  /** Builds the updated ZIP buffer while preserving every untouched entry's exact payload bytes. */
  toBuffer(now: Date = new Date()): Buffer {
    const zipEntries: OoxmlZipInputEntry[] = []
    let totalUncompressed = 0
    for (const key of this.order) {
      const entry = this.entries.get(key)
      if (!entry || entry.deleted) {
        continue
      }
      totalUncompressed += entry.bytes.byteLength
      if (totalUncompressed > PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES) {
        throw new OfficeInputError(
          `Edited Word document exceeds the ${PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES} byte uncompressed size limit.`
        )
      }
      zipEntries.push({
        path: entry.path,
        data: entry.bytes,
        compress: !BINARY_EXTS.has(extname(entry.path).toLowerCase())
      })
    }
    const out = buildOoxmlZipBuffer(zipEntries, now)
    if (out.byteLength > PELAGO_OOXML_MAX_COMPRESSED_BYTES) {
      throw new OfficeInputError(
        `Edited Word document is ${out.byteLength} bytes; the limit is ${PELAGO_OOXML_MAX_COMPRESSED_BYTES}. Use smaller images.`
      )
    }
    return out
  }
}
