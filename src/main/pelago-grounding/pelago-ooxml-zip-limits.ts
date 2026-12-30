// Size budgets and XML vs unparsed binary entry classification for OOXML ZIP archives.
import { extname } from 'node:path'

/** Maximum compressed OOXML archive size (.docx, .xlsx, .pptx). */
export const PELAGO_OOXML_MAX_COMPRESSED_BYTES = 100 * 1024 * 1024
export const PELAGO_OOXML_MAX_ENTRIES = 2048
/** Single-entry uncompressed ceiling for XML and other parsed text parts (never relaxed). */
export const PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES = 16 * 1024 * 1024
/** Cumulative uncompressed ceiling across all XML / parsed text parts (kept at 48 MB). */
export const PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES = 48 * 1024 * 1024
/** Single-entry uncompressed ceiling for unparsed media, video, or embedded binary parts. */
export const PELAGO_OOXML_MAX_BINARY_ENTRY_UNCOMPRESSED_BYTES = 100 * 1024 * 1024
/** Total uncompressed ceiling across the entire archive (XML + media/video/embedded parts). */
export const PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES = 200 * 1024 * 1024
/** Anti-zip-bomb compression ratio ceiling applied to every entry (never relaxed). */
export const PELAGO_OOXML_MAX_INFLATE_RATIO = 500

const PARSED_TEXT_EXTS = new Set([
  '.xml', '.rels', '.vml', '.svg', '.txt', '.htm', '.html', '.css', '.js', '.json', '.csv', '.tsv'
])

const UNPARSED_BINARY_EXTS = new Set([
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.tif', '.tiff', '.emf', '.wmf',
  '.wdp', '.hdp', '.heic', '.heif', '.avif',
  '.mp4', '.m4v', '.mov', '.avi', '.wmv', '.webm', '.mkv',
  '.mp3', '.m4a', '.wav', '.wma', '.ogg', '.flac', '.aac',
  '.bin', '.ole', '.xlsx', '.docx', '.pptx', '.pdf', '.zip',
  '.ttf', '.otf', '.woff', '.woff2', '.odttf', '.fntdata'
])

const BINARY_DIR_RE = /^(?:ppt|word|xl)\/(?:media|embeddings|fonts|activeX)\//i

/** True only for unparsed media, video, audio, font, or embedded binary parts; never for XML/SVG/text. */
export function isUnparsedOoxmlBinaryEntry(entryPath: string): boolean {
  const norm = entryPath.replace(/\\/g, '/').replace(/^\/+/, '')
  const ext = extname(norm).toLowerCase()
  if (PARSED_TEXT_EXTS.has(ext)) {
    return false
  }
  return UNPARSED_BINARY_EXTS.has(ext) || BINARY_DIR_RE.test(norm)
}

export function maxUncompressedBytesForOoxmlEntry(entryPath: string): number {
  return isUnparsedOoxmlBinaryEntry(entryPath)
    ? PELAGO_OOXML_MAX_BINARY_ENTRY_UNCOMPRESSED_BYTES
    : PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES
}

export function isSuspiciousOoxmlRatio(uncompressedSize: number, compressedSize: number): boolean {
  return (
    uncompressedSize > 65_536 &&
    (compressedSize === 0 || uncompressedSize / compressedSize > PELAGO_OOXML_MAX_INFLATE_RATIO)
  )
}

/** Throws a descriptive error if central-directory entry sizes or ratios exceed safe OOXML limits. */
export function assertOoxmlEntriesBudget(
  entries: Iterable<{ name: string; compressedSize: number; uncompressedSize: number }>,
  label = 'document'
): void {
  let sumTotal = 0
  let sumXml = 0
  for (const m of entries) {
    if (isSuspiciousOoxmlRatio(m.uncompressedSize, m.compressedSize)) {
      throw new Error(`Suspicious compression ratio (possible Zip-Bomb) in "${m.name}".`)
    }
    const binary = isUnparsedOoxmlBinaryEntry(m.name)
    const entryCap = binary
      ? PELAGO_OOXML_MAX_BINARY_ENTRY_UNCOMPRESSED_BYTES
      : PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES
    if (m.uncompressedSize > entryCap) {
      throw new Error(`OOXML entry "${m.name}" exceeds ${entryCap} uncompressed bytes in "${label}".`)
    }
    sumTotal += m.uncompressedSize
    if (sumTotal > PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error(
        `Total decompressed OOXML budget (${PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES} bytes) exceeded in "${label}".`
      )
    }
    if (!binary) {
      sumXml += m.uncompressedSize
      if (sumXml > PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES) {
        throw new Error(
          `Total decompressed OOXML XML budget (${PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES} bytes) exceeded in "${label}".`
        )
      }
    }
  }
}

/** Returns the safe remote download byte cap for Office/PDF/text files fetched from SSH workspaces. */
export function maxRemoteOfficeOrPdfBytes(
  filePath: string,
  pdfMaxBytes: number,
  defaultMaxBytes: number
): number {
  const ext = extname(filePath).toLowerCase()
  if (ext === '.pdf') {
    return pdfMaxBytes
  }
  if (ext === '.docx' || ext === '.xlsx' || ext === '.pptx') {
    return PELAGO_OOXML_MAX_COMPRESSED_BYTES
  }
  return defaultMaxBytes
}

/** Validates central-directory sizes and ratios without inflating any entries. */
export function validateOoxmlEntriesBudget(
  entries: Iterable<{ name: string; compressedSize: number; uncompressedSize: number }>
): boolean {
  try {
    assertOoxmlEntriesBudget(entries)
    return true
  } catch {
    return false
  }
}

const EOCD_SIGNATURE = 0x06054b50
const MAX_EOCD_SEARCH = 65_557
const UNSAFE_ENTRY_RE = /[\p{Cc}]|^[\\/]|^[A-Za-z]:/u
const XML_DOCTYPE_OR_ENTITY_RE = /<!(?:DOCTYPE|ENTITY)\b/i

export function normalizeZipEntryName(raw: string): string {
  const cleaned = raw.replace(/\\/g, '/')
  if (!cleaned || UNSAFE_ENTRY_RE.test(cleaned)) {
    throw new Error(`Unsafe ZIP entry name rejected: "${raw.slice(0, 64)}"`)
  }
  const segments = cleaned.split('/')
  if (segments.some((s) => s === '..' || s === '.')) {
    throw new Error(`Path traversal ZIP entry rejected: "${raw.slice(0, 64)}"`)
  }
  return cleaned
}

export function findEndOfCentralDirectory(buf: Buffer): number {
  const minOffset = Math.max(0, buf.byteLength - MAX_EOCD_SEARCH)
  for (let i = buf.byteLength - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIGNATURE) {
      const commentLen = buf.readUInt16LE(i + 20)
      if (i + 22 + commentLen === buf.byteLength) {
        return i
      }
    }
  }
  return -1
}

/** Rejects XML DTD / ENTITY declarations so untrusted OOXML files cannot perform XXE or entity expansion. */
export function assertSafeOoxmlXml(xml: string, entryName: string): void {
  if (XML_DOCTYPE_OR_ENTITY_RE.test(xml)) {
    throw new Error(`OOXML entry "${entryName}" contains forbidden DOCTYPE/ENTITY declarations.`)
  }
}

export function decodeOoxmlXmlBytes(rawBytes: Uint8Array): string {
  if (rawBytes.byteLength >= 3 && rawBytes[0] === 0xef && rawBytes[1] === 0xbb && rawBytes[2] === 0xbf) {
    return new TextDecoder('utf-8', { fatal: false }).decode(rawBytes.subarray(3))
  }
  if (rawBytes.byteLength >= 2 && rawBytes[0] === 0xff && rawBytes[1] === 0xfe) {
    return new TextDecoder('utf-16le', { fatal: false }).decode(rawBytes.subarray(2))
  }
  if (rawBytes.byteLength >= 2 && rawBytes[0] === 0xfe && rawBytes[1] === 0xff) {
    return new TextDecoder('utf-16be', { fatal: false }).decode(rawBytes.subarray(2))
  }
  if (rawBytes.byteLength >= 4 && rawBytes[0] === 0x3c && rawBytes[1] === 0x00 && rawBytes[3] === 0x00) {
    return new TextDecoder('utf-16le', { fatal: false }).decode(rawBytes)
  }
  if (rawBytes.byteLength >= 4 && rawBytes[0] === 0x00 && rawBytes[1] === 0x3c && rawBytes[2] === 0x00) {
    return new TextDecoder('utf-16be', { fatal: false }).decode(rawBytes)
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(rawBytes)
}
