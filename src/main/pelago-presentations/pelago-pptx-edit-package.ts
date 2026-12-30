// Safe in-memory OOXML (.pptx) package loader/writer retaining untouched parts byte-for-byte.
import { extname, posix } from 'node:path'
import {
  PELAGO_OOXML_MAX_COMPRESSED_BYTES,
  PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES
} from '../pelago-grounding/pelago-ooxml-zip'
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
import { buildOoxmlZipBuffer, type OoxmlZipInputEntry } from './pelago-ooxml-zip-writer'
import {
  decodePptxXmlBuffer,
  extractPresentationSlideRefs,
  loadValidatedPptxEntries,
  ownerPathForRelsPart,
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

/** Mutable in-memory PowerPoint OOXML package keeping untouched parts byte-for-byte identical. */
export class PptxPackage {
  readonly mainPartPath: string
  private readonly order: string[] = []
  private readonly entries = new Map<string, StoredPptxEntry>()
  private readonly everUsedPaths = new Set<string>()

  private constructor(mainPartPath: string, initial: StoredPptxEntry[]) {
    this.mainPartPath = mainPartPath
    for (const entry of initial) {
      const key = entry.path.toLowerCase()
      this.order.push(key)
      this.entries.set(key, entry)
      this.everUsedPaths.add(key)
    }
  }

  static open(rawBytes: Uint8Array, label = 'presentation.pptx'): PptxPackage {
    const { mainPartPath, initial } = loadValidatedPptxEntries(rawBytes, label)
    const pkg = new PptxPackage(mainPartPath, initial)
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
    return entry && !entry.deleted ? entry.bytes : null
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
      if (!existing.deleted && Buffer.compare(existing.bytes, nextBytes) === 0) {
        return
      }
      existing.bytes = nextBytes
      existing.deleted = false
      this.everUsedPaths.add(key)
      return
    }
    this.order.push(key)
    this.entries.set(key, { path: clean, bytes: nextBytes, deleted: false })
    this.everUsedPaths.add(key)
  }

  writeBytes(path: string, bytes: Uint8Array): void {
    const clean = normalizePartPath(path)
    const key = clean.toLowerCase()
    const existing = this.entries.get(key)
    if (existing) {
      existing.bytes = bytes
      existing.deleted = false
      this.everUsedPaths.add(key)
      return
    }
    this.order.push(key)
    this.entries.set(key, { path: clean, bytes, deleted: false })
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
    let next = appXml.replace(/<Slides>\d+<\/Slides>/, `<Slides>${slides.length}</Slides>`)
    next = next.replace(/<Notes>\d+<\/Notes>/, `<Notes>${notesCount}</Notes>`)
    if (next !== appXml) {
      this.writeXml('docProps/app.xml', next)
    }
  }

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
          `Edited PowerPoint presentation exceeds the ${PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES} byte uncompressed size limit.`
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
        `Edited PowerPoint presentation is ${out.byteLength} bytes; the limit is ${PELAGO_OOXML_MAX_COMPRESSED_BYTES}. Use smaller images.`
      )
    }
    return out
  }
}
