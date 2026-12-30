// Zero-dependency pure-TS OOXML ZIP archive writer using `node:zlib` (DEFLATE + CRC-32 + raw passthrough).
import { extname } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import {
  isUnparsedOoxmlBinaryEntry,
  PELAGO_OOXML_MAX_COMPRESSED_BYTES,
  PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES,
  PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES
} from '../pelago-grounding/pelago-ooxml-zip-limits'

export type OoxmlZipRawPayload = {
  method: number
  crc32: number
  compressedBytes: Uint8Array
  uncompressedSize: number
}

export type OoxmlZipInputEntry =
  | { path: string; data: string | Uint8Array; compress?: boolean; raw?: undefined }
  | { path: string; raw: OoxmlZipRawPayload; data?: undefined; compress?: undefined }

type PreparedZipEntry = {
  nameBuf: Buffer
  method: number
  crc: number
  compressed: Buffer
  uncompressedSize: number
  localHeaderOffset: number
}

const LOCAL_FILE_HEADER_SIG = 0x04034b50
const CENTRAL_DIR_HEADER_SIG = 0x02014b50
const END_OF_CENTRAL_DIR_SIG = 0x06054b50
const ZIP_VERSION_20 = 20
const UTF8_FLAG = 0x0800

function normalizeEntryPath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '')
  if (!normalized || normalized.includes('..') || normalized.includes('\0')) {
    throw new Error(`Invalid OOXML ZIP entry path: "${rawPath}"`)
  }
  return normalized
}

function dosTimestamp(date: Date): { time: number; date: number } {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()))
  const month = date.getUTCMonth() + 1
  const day = date.getUTCDate()
  const hours = date.getUTCHours()
  const minutes = date.getUTCMinutes()
  const seconds = Math.floor(date.getUTCSeconds() / 2)
  const dosTime = (hours << 11) | (minutes << 5) | seconds
  const dosDate = ((year - 1980) << 9) | (month << 5) | day
  return { time: dosTime, date: dosDate }
}

/** Builds a valid OOXML-compliant ZIP archive buffer in memory with zero external dependencies. */
export function buildOoxmlZipBuffer(
  entries: readonly OoxmlZipInputEntry[],
  timestamp: Date = new Date('2026-01-01T00:00:00Z')
): Buffer {
  if (entries.length === 0) {
    throw new Error('Cannot build an empty OOXML ZIP archive.')
  }
  const { time: dosTime, date: dosDate } = dosTimestamp(timestamp)
  const seen = new Set<string>()
  const chunks: Buffer[] = []
  const prepared: PreparedZipEntry[] = []
  let offset = 0

  for (const entry of entries) {
    const cleanPath = normalizeEntryPath(entry.path)
    const lowerKey = cleanPath.toLowerCase()
    if (seen.has(lowerKey)) {
      throw new Error(`Duplicate OOXML ZIP entry path: "${cleanPath}"`)
    }
    seen.add(lowerKey)

    const nameBuf = Buffer.from(cleanPath, 'utf8')
    let crc: number
    let method: number
    let payload: Buffer
    let uncompressedSize: number

    if (entry.raw) {
      if (entry.raw.method !== 0 && entry.raw.method !== 8) {
        throw new Error(`Unsupported raw ZIP method (${entry.raw.method}) for "${cleanPath}".`)
      }
      crc = entry.raw.crc32 >>> 0
      method = entry.raw.method
      const rawComp = entry.raw.compressedBytes
      payload = Buffer.isBuffer(rawComp)
        ? rawComp
        : Buffer.from(rawComp.buffer, rawComp.byteOffset, rawComp.byteLength)
      uncompressedSize = entry.raw.uncompressedSize
    } else {
      const rawBuf =
        typeof entry.data === 'string'
          ? Buffer.from(entry.data, 'utf8')
          : Buffer.isBuffer(entry.data)
            ? entry.data
            : Buffer.from(entry.data.buffer, entry.data.byteOffset, entry.data.byteLength)
      crc = crc32(rawBuf) >>> 0
      const shouldCompress = entry.compress !== false && rawBuf.byteLength > 64
      const deflated = shouldCompress ? deflateRawSync(rawBuf, { level: 6 }) : rawBuf
      const useDeflate = shouldCompress && deflated.byteLength < rawBuf.byteLength
      payload = useDeflate ? deflated : rawBuf
      method = useDeflate ? 8 : 0
      uncompressedSize = rawBuf.byteLength
    }

    const localHeader = Buffer.alloc(30)
    localHeader.writeUInt32LE(LOCAL_FILE_HEADER_SIG, 0)
    localHeader.writeUInt16LE(ZIP_VERSION_20, 4)
    localHeader.writeUInt16LE(UTF8_FLAG, 6)
    localHeader.writeUInt16LE(method, 8)
    localHeader.writeUInt16LE(dosTime, 10)
    localHeader.writeUInt16LE(dosDate, 12)
    localHeader.writeUInt32LE(crc, 14)
    localHeader.writeUInt32LE(payload.byteLength, 18)
    localHeader.writeUInt32LE(uncompressedSize, 22)
    localHeader.writeUInt16LE(nameBuf.byteLength, 26)
    localHeader.writeUInt16LE(0, 28)

    prepared.push({
      nameBuf,
      method,
      crc,
      compressed: payload,
      uncompressedSize,
      localHeaderOffset: offset
    })

    chunks.push(localHeader, nameBuf, payload)
    offset += localHeader.byteLength + nameBuf.byteLength + payload.byteLength
  }

  const centralDirStart = offset
  let centralDirSize = 0
  for (const item of prepared) {
    const cdHeader = Buffer.alloc(46)
    cdHeader.writeUInt32LE(CENTRAL_DIR_HEADER_SIG, 0)
    cdHeader.writeUInt16LE(ZIP_VERSION_20, 4)
    cdHeader.writeUInt16LE(ZIP_VERSION_20, 6)
    cdHeader.writeUInt16LE(UTF8_FLAG, 8)
    cdHeader.writeUInt16LE(item.method, 10)
    cdHeader.writeUInt16LE(dosTime, 12)
    cdHeader.writeUInt16LE(dosDate, 14)
    cdHeader.writeUInt32LE(item.crc, 16)
    cdHeader.writeUInt32LE(item.compressed.byteLength, 20)
    cdHeader.writeUInt32LE(item.uncompressedSize, 24)
    cdHeader.writeUInt16LE(item.nameBuf.byteLength, 28)
    cdHeader.writeUInt16LE(0, 30)
    cdHeader.writeUInt16LE(0, 32)
    cdHeader.writeUInt16LE(0, 34)
    cdHeader.writeUInt16LE(0, 36)
    cdHeader.writeUInt32LE(0, 38)
    cdHeader.writeUInt32LE(item.localHeaderOffset, 42)
    chunks.push(cdHeader, item.nameBuf)
    centralDirSize += cdHeader.byteLength + item.nameBuf.byteLength
  }

  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(END_OF_CENTRAL_DIR_SIG, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(prepared.length, 8)
  eocd.writeUInt16LE(prepared.length, 10)
  eocd.writeUInt32LE(centralDirSize, 12)
  eocd.writeUInt32LE(centralDirStart, 16)
  eocd.writeUInt16LE(0, 20)
  chunks.push(eocd)

  return Buffer.concat(chunks, offset + centralDirSize + 22)
}

export type OoxmlStoredPackageEntry = {
  path: string
  raw?: OoxmlZipRawPayload
  bytes?: Uint8Array
  dirty: boolean
  deleted: boolean
}

/** Validates XML/total/compressed size budgets and serializes mutable package entries with zero-copy raw passthrough. */
export function buildBoundedOfficePackageZip(args: {
  entries: Iterable<OoxmlStoredPackageEntry>
  kindLabel: string
  binaryExts: ReadonlySet<string>
  now?: Date
  onLimitError: (message: string) => Error
}): Buffer {
  const zipEntries: OoxmlZipInputEntry[] = []
  let totalUncompressed = 0
  let totalXmlUncompressed = 0
  for (const entry of args.entries) {
    if (entry.deleted) {
      continue
    }
    const uncompSize =
      !entry.dirty && entry.raw ? entry.raw.uncompressedSize : (entry.bytes?.byteLength ?? 0)
    totalUncompressed += uncompSize
    if (totalUncompressed > PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw args.onLimitError(
        `Edited ${args.kindLabel} exceeds the ${PELAGO_OOXML_MAX_TOTAL_UNCOMPRESSED_BYTES} byte uncompressed size limit.`
      )
    }
    if (!isUnparsedOoxmlBinaryEntry(entry.path)) {
      totalXmlUncompressed += uncompSize
      if (totalXmlUncompressed > PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES) {
        throw args.onLimitError(
          `Edited ${args.kindLabel} exceeds the ${PELAGO_OOXML_MAX_XML_TOTAL_UNCOMPRESSED_BYTES} byte XML size limit.`
        )
      }
    }
    if (!entry.dirty && entry.raw) {
      zipEntries.push({ path: entry.path, raw: entry.raw })
    } else {
      zipEntries.push({
        path: entry.path,
        data: entry.bytes ?? new Uint8Array(0),
        compress: !args.binaryExts.has(extname(entry.path).toLowerCase())
      })
    }
  }
  const out = buildOoxmlZipBuffer(zipEntries, args.now ?? new Date())
  if (out.byteLength > PELAGO_OOXML_MAX_COMPRESSED_BYTES) {
    throw args.onLimitError(
      `Edited ${args.kindLabel} is ${out.byteLength} bytes; the limit is ${PELAGO_OOXML_MAX_COMPRESSED_BYTES}. Use smaller images.`
    )
  }
  return out
}
