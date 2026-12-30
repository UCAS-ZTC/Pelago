// Hardened zero-dependency pure-TS OOXML ZIP reader using `node:zlib` (Zip-Bomb, traversal & XXE guarded).
import { crc32, inflateRawSync } from 'node:zlib'
import { isEncryptedOle2OfficeBuffer } from './pelago-document-source-constants'
import {
  assertOoxmlEntriesBudget,
  assertSafeOoxmlXml,
  decodeOoxmlXmlBytes,
  findEndOfCentralDirectory,
  isSuspiciousOoxmlRatio,
  isUnparsedOoxmlBinaryEntry,
  maxUncompressedBytesForOoxmlEntry,
  normalizeZipEntryName,
  PELAGO_OOXML_MAX_BINARY_ENTRY_UNCOMPRESSED_BYTES,
  PELAGO_OOXML_MAX_COMPRESSED_BYTES,
  PELAGO_OOXML_MAX_ENTRIES,
  PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES,
  PELAGO_OOXML_MAX_INFLATE_RATIO,
  PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES,
  PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES,
  validateOoxmlEntriesBudget
} from './pelago-ooxml-zip-limits'

export {
  assertSafeOoxmlXml,
  isUnparsedOoxmlBinaryEntry,
  PELAGO_OOXML_MAX_BINARY_ENTRY_UNCOMPRESSED_BYTES,
  PELAGO_OOXML_MAX_COMPRESSED_BYTES,
  PELAGO_OOXML_MAX_ENTRIES,
  PELAGO_OOXML_MAX_ENTRY_UNCOMPRESSED_BYTES,
  PELAGO_OOXML_MAX_INFLATE_RATIO,
  PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES,
  PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES
}

const CENTRAL_DIR_SIGNATURE = 0x02014b50
const LOCAL_HEADER_SIGNATURE = 0x04034b50

type ZipEntryMeta = {
  name: string
  method: number
  crc32: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
}

export type OoxmlZipRawEntry = {
  path: string
  method: number
  crc32: number
  compressedSize: number
  uncompressedSize: number
  /** Zero-copy view of the compressed payload bytes inside the source ZIP buffer. */
  compressedBytes: Uint8Array
}

export type OoxmlZipReader = {
  hasEntry: (entryPath: string) => boolean
  listEntries: () => string[]
  validateAllEntriesSafe: () => boolean
  assertAllEntriesSafe: () => void
  readRawEntry: (entryPath: string) => OoxmlZipRawEntry | null
  readEntryBytes: (entryPath: string) => Uint8Array | null
  readXmlEntry: (entryPath: string) => string | null
}

/** Parses a local OOXML ZIP buffer with strict central-directory validation and bounded lazy inflation. */
export function openOoxmlZipArchive(data: Uint8Array, label = 'document'): OoxmlZipReader {
  if (data.byteLength < 22) {
    throw new Error(`"${label}" is not a valid Office Open XML archive (file too small).`)
  }
  if (data.byteLength > PELAGO_OOXML_MAX_COMPRESSED_BYTES) {
    throw new Error(
      `Office document "${label}" exceeds ${PELAGO_OOXML_MAX_COMPRESSED_BYTES} bytes (${data.byteLength} bytes).`
    )
  }
  const buf = Buffer.isBuffer(data)
    ? data
    : Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  if (buf.readUInt32LE(0) !== LOCAL_HEADER_SIGNATURE) {
    if (isEncryptedOle2OfficeBuffer(buf)) {
      throw new Error(`"${label}" is encrypted/password-protected and cannot be parsed.`)
    }
    throw new Error(`"${label}" is not a valid ZIP/OOXML document (invalid PK header).`)
  }
  const eocdOffset = findEndOfCentralDirectory(buf)
  if (eocdOffset < 0) {
    throw new Error(`"${label}" is malformed (missing ZIP End of Central Directory).`)
  }
  const diskNo = buf.readUInt16LE(eocdOffset + 4)
  const cdDiskNo = buf.readUInt16LE(eocdOffset + 6)
  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  const cdSize = buf.readUInt32LE(eocdOffset + 12)
  const cdOffset = buf.readUInt32LE(eocdOffset + 16)
  if (
    diskNo !== 0 ||
    cdDiskNo !== 0 ||
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    throw new Error(`"${label}" uses unsupported multi-disk or ZIP64 archive format.`)
  }
  if (totalEntries === 0 || totalEntries > PELAGO_OOXML_MAX_ENTRIES) {
    throw new Error(
      `"${label}" entry count (${totalEntries}) outside safe range (1..${PELAGO_OOXML_MAX_ENTRIES}).`
    )
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error(`"${label}" has corrupted central directory bounds.`)
  }

  const entries = new Map<string, ZipEntryMeta>()
  let cursor = cdOffset
  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > cdOffset + cdSize || buf.readUInt32LE(cursor) !== CENTRAL_DIR_SIGNATURE) {
      throw new Error(`"${label}" central directory header #${i} is invalid.`)
    }
    const flags = buf.readUInt16LE(cursor + 8)
    const method = buf.readUInt16LE(cursor + 10)
    const entryCrc32 = buf.readUInt32LE(cursor + 16)
    const compressedSize = buf.readUInt32LE(cursor + 20)
    const uncompressedSize = buf.readUInt32LE(cursor + 24)
    const nameLen = buf.readUInt16LE(cursor + 28)
    const extraLen = buf.readUInt16LE(cursor + 30)
    const commentLen = buf.readUInt16LE(cursor + 32)
    const localHeaderOffset = buf.readUInt32LE(cursor + 42)
    const headerEnd = cursor + 46 + nameLen + extraLen + commentLen
    if (headerEnd > cdOffset + cdSize) {
      throw new Error(`"${label}" central directory entry #${i} extends past directory end.`)
    }
    if ((flags & 0x01) !== 0) {
      throw new Error(`"${label}" is encrypted/password-protected and cannot be parsed.`)
    }
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff) {
      throw new Error(`"${label}" uses unsupported ZIP64 entry sizing.`)
    }
    const rawName = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8')
    cursor = headerEnd
    if (rawName.endsWith('/') || rawName.endsWith('\\')) {
      continue
    }
    const name = normalizeZipEntryName(rawName)
    const key = name.toLowerCase()
    if (entries.has(key)) {
      throw new Error(`"${label}" contains duplicate ZIP entry "${name}".`)
    }
    entries.set(key, {
      name,
      method,
      crc32: entryCrc32,
      compressedSize,
      uncompressedSize,
      localHeaderOffset
    })
  }

  let totalDecompressed = 0
  let totalXmlDecompressed = 0
  let totalCompressedRead = 0
  const entryRanges: { start: number; end: number; name: string }[] = []

  const locateEntrySlice = (meta: ZipEntryMeta): { dataStart: number; dataEnd: number } => {
    const lh = meta.localHeaderOffset
    if (lh + 30 > buf.byteLength || buf.readUInt32LE(lh) !== LOCAL_HEADER_SIGNATURE) {
      throw new Error(`Corrupted local ZIP header for "${meta.name}".`)
    }
    const lhFlags = buf.readUInt16LE(lh + 6)
    const lhMethod = buf.readUInt16LE(lh + 8)
    if ((lhFlags & 0x01) !== 0 || lhMethod !== meta.method) {
      throw new Error(`Mismatched or encrypted local ZIP header for "${meta.name}".`)
    }
    if ((lhFlags & 0x08) === 0) {
      const lhCrc = buf.readUInt32LE(lh + 14)
      const lhComp = buf.readUInt32LE(lh + 18)
      const lhUncomp = buf.readUInt32LE(lh + 22)
      if (lhCrc !== meta.crc32 || lhComp !== meta.compressedSize || lhUncomp !== meta.uncompressedSize) {
        throw new Error(`Local/Central Directory metadata mismatch for "${meta.name}".`)
      }
    }
    const lhNameLen = buf.readUInt16LE(lh + 26)
    const lhExtraLen = buf.readUInt16LE(lh + 28)
    const dataStart = lh + 30 + lhNameLen + lhExtraLen
    const dataEnd = dataStart + meta.compressedSize
    if (dataEnd > cdOffset || dataEnd > buf.byteLength) {
      throw new Error(`Truncated ZIP payload for "${meta.name}".`)
    }
    const lhName = normalizeZipEntryName(
      buf.subarray(lh + 30, lh + 30 + lhNameLen).toString('utf8')
    )
    if (lhName.toLowerCase() !== meta.name.toLowerCase()) {
      throw new Error(`Local/Central Directory filename mismatch for "${meta.name}".`)
    }
    return { dataStart, dataEnd }
  }

  for (const meta of entries.values()) {
    if (meta.method !== 0 && meta.method !== 8) {
      throw new Error(`Unsupported ZIP compression method (${meta.method}) for "${meta.name}".`)
    }
    const { dataEnd } = locateEntrySlice(meta)
    entryRanges.push({ start: meta.localHeaderOffset, end: dataEnd, name: meta.name })
  }
  entryRanges.sort((a, b) => a.start - b.start)
  for (let i = 1; i < entryRanges.length; i += 1) {
    if (entryRanges[i]!.start < entryRanges[i - 1]!.end) {
      throw new Error(`Overlapping ZIP entries detected ("${entryRanges[i]!.name}"); possible Zip-Bomb.`)
    }
  }

  const readRawEntry = (entryPath: string): OoxmlZipRawEntry | null => {
    const clean = entryPath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()
    const meta = entries.get(clean)
    if (!meta) {
      return null
    }
    const { dataStart, dataEnd } = locateEntrySlice(meta)
    return {
      path: meta.name,
      method: meta.method,
      crc32: meta.crc32,
      compressedSize: meta.compressedSize,
      uncompressedSize: meta.uncompressedSize,
      compressedBytes: buf.subarray(dataStart, dataEnd)
    }
  }

  const readEntryBytes = (entryPath: string): Uint8Array | null => {
    const clean = entryPath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()
    const meta = entries.get(clean)
    if (!meta) {
      return null
    }
    const isBinary = isUnparsedOoxmlBinaryEntry(meta.name)
    const entryCap = maxUncompressedBytesForOoxmlEntry(meta.name)
    if (meta.uncompressedSize > entryCap) {
      throw new Error(`OOXML entry "${meta.name}" exceeds ${entryCap} uncompressed bytes.`)
    }
    if (isSuspiciousOoxmlRatio(meta.uncompressedSize, meta.compressedSize)) {
      throw new Error(`Suspicious compression ratio (possible Zip-Bomb) in "${meta.name}".`)
    }
    const remainingTotal = PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES - totalDecompressed
    if (remainingTotal <= 0 || meta.uncompressedSize > remainingTotal) {
      throw new Error(
        `Total decompressed OOXML budget (${PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES} bytes) exceeded.`
      )
    }
    const remainingXml = PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES - totalXmlDecompressed
    if (!isBinary && (remainingXml <= 0 || meta.uncompressedSize > remainingXml)) {
      throw new Error(
        `Total decompressed OOXML XML budget (${PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES} bytes) exceeded.`
      )
    }
    const { dataStart, dataEnd } = locateEntrySlice(meta)
    const payload = buf.subarray(dataStart, dataEnd)
    const maxOut = isBinary
      ? Math.min(entryCap, remainingTotal)
      : Math.min(entryCap, remainingTotal, remainingXml)
    let rawBytes: Buffer
    if (meta.method === 0) {
      if (payload.byteLength > maxOut) {
        throw new Error(`OOXML entry "${meta.name}" exceeds uncompressed size budget.`)
      }
      rawBytes = payload
    } else {
      try {
        rawBytes = inflateRawSync(payload, { maxOutputLength: maxOut })
      } catch {
        throw new Error(`Failed to inflate OOXML entry "${meta.name}" within safe size limits.`)
      }
    }
    if (rawBytes.byteLength !== meta.uncompressedSize) {
      throw new Error(`Uncompressed size mismatch for OOXML entry "${meta.name}".`)
    }
    if (crc32(rawBytes) >>> 0 !== meta.crc32 >>> 0) {
      throw new Error(`CRC-32 integrity check failed for OOXML entry "${meta.name}".`)
    }
    totalDecompressed += rawBytes.byteLength
    if (!isBinary) {
      totalXmlDecompressed += rawBytes.byteLength
    }
    totalCompressedRead += Math.max(1, payload.byteLength)
    if (
      isSuspiciousOoxmlRatio(rawBytes.byteLength, payload.byteLength) ||
      (totalDecompressed > 256 * 1024 &&
        totalDecompressed / totalCompressedRead > PELAGO_OOXML_MAX_INFLATE_RATIO)
    ) {
      throw new Error(`Actual inflate ratio exceeded safe limit in "${meta.name}".`)
    }
    return new Uint8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength)
  }

  const readXmlEntry = (entryPath: string): string | null => {
    const rawBytes = readEntryBytes(entryPath)
    if (!rawBytes) {
      return null
    }
    const xml = decodeOoxmlXmlBytes(rawBytes)
    assertSafeOoxmlXml(xml, entryPath)
    return xml
  }

  return {
    hasEntry: (entryPath) =>
      entries.has(entryPath.replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase()),
    listEntries: () => [...entries.values()].map((e) => e.name),
    validateAllEntriesSafe: () => validateOoxmlEntriesBudget(entries.values()),
    assertAllEntriesSafe: () => assertOoxmlEntriesBudget(entries.values(), label),
    readRawEntry,
    readEntryBytes,
    readXmlEntry
  }
}
