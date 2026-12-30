// Safe in-memory OOXML (.docx) package loader/writer streaming untouched parts raw without recompression.
import {
  openOoxmlZipArchive,
  type OoxmlZipRawEntry,
  type OoxmlZipReader
} from '../pelago-grounding/pelago-ooxml-zip'
import { buildBoundedOfficePackageZip } from '../pelago-presentations/pelago-ooxml-zip-writer'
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
import {
  assertDocxEntriesNotMacro,
  assertDocxEntryNamesNotMacro,
  assertDocxWriteXmlBudget,
  decodeDocxXmlBuffer
} from './pelago-docx-package-safety'
import { OFFICE_REL_NS, OfficeInputError } from './pelago-office-xml'

export { OFFICE_REL_NS, parseOoxmlRels, relsPathForPart, resolvePartTargetPath, type DocxRelEntry }

const BINARY_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.emf', '.wmf', '.bmp', '.tif', '.tiff', '.mp4', '.zip'])
const OFFICE_DOC_REL_SUFFIX = '/officeDocument'

type StoredEntry = {
  path: string
  raw?: OoxmlZipRawEntry
  bytes?: Uint8Array
  dirty: boolean
  deleted: boolean
}

/** Mutable in-memory OOXML package that streams untouched entries raw without recompression. */
export class DocxPackage {
  readonly mainPartPath: string
  private readonly zip: OoxmlZipReader | null
  private readonly order: string[] = []
  private readonly entries = new Map<string, StoredEntry>()

  private constructor(zip: OoxmlZipReader | null, mainPartPath: string, initial: StoredEntry[]) {
    this.zip = zip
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
      zip.assertAllEntriesSafe()
    } catch (error) {
      throw new OfficeInputError(error instanceof Error ? error.message : String(error))
    }
    const names = zip.listEntries()
    assertDocxEntryNamesNotMacro(names, label)
    const initial: StoredEntry[] = []
    for (const name of names) {
      const raw = zip.readRawEntry(name)
      if (raw) {
        initial.push({ path: raw.path, raw, dirty: false, deleted: false })
      }
    }
    const partBytes = (path: string): Uint8Array | null => zip.readEntryBytes(path)
    assertDocxEntriesNotMacro(names, partBytes, label)
    let mainPartPath = 'word/document.xml'
    const rootRels = initial.find((e) => e.path.toLowerCase() === '_rels/.rels')
    const rootRelsBytes = rootRels ? partBytes(rootRels.path) : null
    if (rootRels && rootRelsBytes) {
      const docRel = parseOoxmlRels(decodeDocxXmlBuffer(rootRelsBytes, rootRels.path)).find((r) =>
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
    return new DocxPackage(zip, mainPartPath, initial)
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
    if (!entry || entry.deleted) {
      return null
    }
    if (entry.bytes === undefined && this.zip) {
      const inflated = this.zip.readEntryBytes(entry.path)
      if (inflated) {
        entry.bytes = inflated
      }
    }
    return entry.bytes ?? null
  }

  readXml(path: string): string | null {
    const bytes = this.readBytes(path)
    return bytes ? decodeDocxXmlBuffer(bytes, path) : null
  }

  writeXml(path: string, xml: string): void {
    const clean = normalizePartPath(path)
    const key = clean.toLowerCase()
    const nextBytes = Buffer.from(xml, 'utf8')
    assertDocxWriteXmlBudget(clean, key, nextBytes, this.entries)
    const existing = this.entries.get(key)
    if (existing) {
      if (!existing.deleted) {
        const cur = this.readBytes(existing.path)
        if (cur && Buffer.compare(cur, nextBytes) === 0) {
          return
        }
      }
      existing.bytes = nextBytes
      existing.raw = undefined
      existing.dirty = true
      existing.deleted = false
      return
    }
    this.order.push(key)
    this.entries.set(key, { path: clean, bytes: nextBytes, dirty: true, deleted: false })
  }

  writeBytes(path: string, bytes: Uint8Array): void {
    const clean = normalizePartPath(path)
    const key = clean.toLowerCase()
    const existing = this.entries.get(key)
    if (existing) {
      existing.bytes = bytes
      existing.raw = undefined
      existing.dirty = true
      existing.deleted = false
      return
    }
    this.order.push(key)
    this.entries.set(key, { path: clean, bytes, dirty: true, deleted: false })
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

  /** Builds the updated ZIP buffer streaming untouched entries raw without recompression. */
  toBuffer(now: Date = new Date()): Buffer {
    return buildBoundedOfficePackageZip({
      entries: this.order.map((k) => this.entries.get(k)!).filter(Boolean),
      kindLabel: 'Word document',
      binaryExts: BINARY_EXTS,
      now,
      onLimitError: (msg) => new OfficeInputError(msg)
    })
  }
}
