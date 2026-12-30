// Safe in-memory OOXML (.pptx) package loader/writer streaming untouched parts raw without recompression.
import { posix } from 'node:path'
import type { OoxmlZipReader } from '../pelago-grounding/pelago-ooxml-zip'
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
} from '../pelago-office-files/pelago-docx-package-rels'
import { OFFICE_REL_NS, OfficeInputError } from '../pelago-office-files/pelago-office-xml'
import { buildBoundedOfficePackageZip } from './pelago-ooxml-zip-writer'
import {
  decodePptxXmlBuffer,
  extractFirstSlideTitle,
  extractPresentationSlideRefs,
  loadValidatedPptxEntries,
  ownerPathForRelsPart,
  syncPptxAppXmlCounts,
  type PptxSlideRef,
  type StoredPptxEntry
} from './pelago-pptx-edit-package-helpers'

export {
  OFFICE_REL_NS,
  normalizePartPath,
  parseOoxmlRels,
  relsPathForPart,
  resolvePartTargetPath,
  type DocxRelEntry,
  type PptxSlideRef
}

const BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.emf', '.wmf', '.bmp', '.tif', '.tiff',
  '.mp4', '.m4a', '.mp3', '.wav', '.zip', '.xlsx', '.docx', '.bin'
])

/** Mutable in-memory PowerPoint OOXML package streaming untouched parts raw without recompression. */
export class PptxPackage {
  readonly mainPartPath: string
  private readonly zip: OoxmlZipReader | null
  private readonly order: string[] = []
  private readonly entries = new Map<string, StoredPptxEntry>()
  private readonly everUsedPaths = new Set<string>()

  private constructor(zip: OoxmlZipReader | null, mainPartPath: string, initial: StoredPptxEntry[]) {
    this.zip = zip
    this.mainPartPath = mainPartPath
    for (const entry of initial) {
      const key = entry.path.toLowerCase()
      this.order.push(key)
      this.entries.set(key, entry)
      this.everUsedPaths.add(key)
    }
  }

  static open(rawBytes: Uint8Array, label = 'presentation.pptx'): PptxPackage {
    const { zip, mainPartPath, initial } = loadValidatedPptxEntries(rawBytes, label)
    const pkg = new PptxPackage(zip, mainPartPath, initial)
    if (pkg.listSlides().length === 0) {
      throw new OfficeInputError(
        `"${label}" is not a valid PowerPoint .pptx presentation (no slides found in presentation.xml).`
      )
    }
    return pkg
  }

  hasPart(path: string): boolean {
    const entry = this.entries.get(normalizePartPath(path).toLowerCase())
    return Boolean(entry && !entry.deleted)
  }

  listParts(): string[] {
    return this.order
      .map((key) => this.entries.get(key))
      .filter((e): e is StoredPptxEntry => Boolean(e && !e.deleted))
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
    return bytes ? decodePptxXmlBuffer(bytes, path) : null
  }

  writeXml(path: string, xml: string): void {
    const clean = normalizePartPath(path)
    const key = clean.toLowerCase()
    const nextBytes = Buffer.from(xml, 'utf8')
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
      this.everUsedPaths.add(key)
      return
    }
    this.order.push(key)
    this.entries.set(key, { path: clean, bytes: nextBytes, dirty: true, deleted: false })
    this.everUsedPaths.add(key)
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
      this.everUsedPaths.add(key)
      return
    }
    this.order.push(key)
    this.entries.set(key, { path: clean, bytes, dirty: true, deleted: false })
    this.everUsedPaths.add(key)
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

  addPartRel(
    partPath: string,
    rel: { id?: string; type: string; target: string; external?: boolean }
  ): string {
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

  allocateNumberedPart(dir: string, prefix: string, ext: string): string {
    let idx = 1
    while (true) {
      const candidate = `${dir}/${prefix}${idx}.${ext}`
      const low = candidate.toLowerCase()
      const baseNoExt = `${dir}/${prefix}${idx}`.toLowerCase()
      const mediaConflict =
        dir === 'ppt/media' &&
        (this.everUsedPaths.has(`${baseNoExt}.png`) ||
          this.everUsedPaths.has(`${baseNoExt}.jpg`) ||
          this.everUsedPaths.has(`${baseNoExt}.jpeg`))
      if (!this.everUsedPaths.has(low) && !mediaConflict) {
        return candidate
      }
      idx += 1
    }
  }

  relativeTarget(fromPart: string, toPart: string): string {
    const fromDir = posix.dirname(normalizePartPath(fromPart))
    return posix.relative(fromDir === '.' ? '' : fromDir, normalizePartPath(toPart))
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

  isPartReferencedByAnyRel(partPath: string): boolean {
    const targetLower = normalizePartPath(partPath).toLowerCase()
    for (const entryPath of this.listParts()) {
      if (!entryPath.toLowerCase().endsWith('.rels')) {
        continue
      }
      const ownerPath = ownerPathForRelsPart(entryPath)
      for (const rel of parseOoxmlRels(this.readXml(entryPath))) {
        if (
          rel.targetMode !== 'External' &&
          resolvePartTargetPath(ownerPath, rel.target).toLowerCase() === targetLower
        ) {
          return true
        }
      }
    }
    return false
  }

  listSlides(): PptxSlideRef[] {
    return extractPresentationSlideRefs(
      this.readXml(this.mainPartPath) ?? '',
      this.mainPartPath,
      this.readPartRels(this.mainPartPath),
      (p) => this.hasPart(p)
    )
  }

  getSlide(slideNum: number, changeNumber: number, opLabel: string): PptxSlideRef {
    const slides = this.listSlides()
    if (!Number.isInteger(slideNum) || slideNum < 1 || slideNum > slides.length) {
      throw new OfficeInputError(
        `Change #${changeNumber} (${opLabel}): slide ${slideNum} is out of range (presentation has ${slides.length} slide${slides.length === 1 ? '' : 's'}).`
      )
    }
    return slides[slideNum - 1]!
  }

  resolveSlideNotesPath(slidePath: string): string | null {
    for (const rel of this.readPartRels(slidePath)) {
      if (rel.targetMode !== 'External' && rel.type.toLowerCase().endsWith('/notesslide')) {
        const resolved = resolvePartTargetPath(slidePath, rel.target)
        if (this.hasPart(resolved)) {
          return resolved
        }
      }
    }
    return null
  }

  updateAppXmlCounts(): void {
    const appXml = this.readXml('docProps/app.xml')
    if (!appXml) {
      return
    }
    const slides = this.listSlides()
    const notesCount = slides.filter((s) => this.resolveSlideNotesPath(s.partPath) !== null).length
    const slideTitles = slides.map((s) =>
      extractFirstSlideTitle(this.readXml(s.partPath) ?? '', `Slide ${s.slideNumber}`)
    )
    const next = syncPptxAppXmlCounts(appXml, slides.length, notesCount, slideTitles)
    if (next !== appXml) {
      this.writeXml('docProps/app.xml', next)
    }
  }

  toBuffer(now: Date = new Date()): Buffer {
    return buildBoundedOfficePackageZip({
      entries: this.order.map((k) => this.entries.get(k)!).filter(Boolean),
      kindLabel: 'PowerPoint presentation',
      binaryExts: BINARY_EXTS,
      now,
      onLimitError: (msg) => new OfficeInputError(msg)
    })
  }
}
