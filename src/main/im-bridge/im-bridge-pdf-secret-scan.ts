// Token-level PDF decompression secret scanner (comment/name-escape aware, PNG/TIFF predictors, XMP, fail-closed).
import { inflateRawSync, inflateSync } from 'node:zlib'
import {
  buildVaultScanMatcher,
  decodeTextBuffer,
  secretHitResult,
  type OutboundSecretScanResult,
  type VaultScanMatcher
} from './im-bridge-outbound-secret-scan'
import {
  decodePdfNames,
  extractPdfPredictorParams,
  scanPdfXmlMetadataText,
  stripPdfCommentsOutsideStrings,
  unfilterPdfPredictorStream
} from './im-bridge-pdf-predictor'

const MAX_PDF_STREAMS = 512
const MAX_PDF_STREAM_UNCOMPRESSED_BYTES = 8 * 1024 * 1024
const MAX_PDF_TOTAL_UNCOMPRESSED_BYTES = 24 * 1024 * 1024
const MAX_PDF_INFLATE_RATIO = 250
const PURE_IMAGE_FILTERS = new Set(['DCTDecode', 'DCT', 'JPXDecode', 'JBIG2Decode', 'CCITTFaxDecode', 'CCF'])
const SUPPORTED_FILTERS = new Set(['FlateDecode', 'Fl', 'ASCIIHexDecode', 'AHx'])
const PDF_WS_BYTES = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20])
const PDF_DELIM_BYTES = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25])

function hasPdfEncryptDict(rawLatin1: string): boolean {
  const normalized = decodePdfNames(stripPdfCommentsOutsideStrings(rawLatin1))
  return /\/Encrypt(?:\s+\d+\s+\d+\s+R|\s*<<)/.test(normalized)
}

/** Extracts PDF literal `(...)` and hex `<...>` string runs (comment-safe, continuation-safe, UTF-16BE-aware). */
function extractPdfStringText(rawLatin1: string): { tight: string; spaced: string } {
  const pieces: string[] = []
  let i = 0
  while (i < rawLatin1.length) {
    const ch = rawLatin1[i]
    if (ch === '%') {
      while (i < rawLatin1.length && rawLatin1[i] !== '\n' && rawLatin1[i] !== '\r') {
        i += 1
      }
      continue
    }
    if (ch === '(') {
      let depth = 1
      const rawBytes: number[] = []
      i += 1
      while (i < rawLatin1.length && depth > 0) {
        const c = rawLatin1[i]!
        if (c === '\\' && i + 1 < rawLatin1.length) {
          const next = rawLatin1[i + 1]!
          if (next === '\r' && rawLatin1[i + 2] === '\n') { i += 3; continue }
          if (next === '\n' || next === '\r') { i += 2; continue }
          if (/[0-7]/.test(next)) {
            const oct = rawLatin1.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] ?? next
            rawBytes.push(Number.parseInt(oct, 8) & 0xff)
            i += 1 + oct.length
          } else {
            const mapped =
              next === 'n' ? 0x0a : next === 'r' ? 0x0d : next === 't' ? 0x09 : next === 'b' ? 0x08 : next === 'f' ? 0x0c : next.charCodeAt(0) & 0xff
            rawBytes.push(mapped)
            i += 2
          }
          continue
        }
        if (c === '(') { depth += 1; rawBytes.push(0x28) } else if (c === ')') {
          depth -= 1
          if (depth > 0) { rawBytes.push(0x29) }
        } else {
          rawBytes.push(c.charCodeAt(0) & 0xff)
        }
        i += 1
      }
      if (rawBytes.length > 0) {
        const b = Buffer.from(rawBytes)
        pieces.push(
          b.byteLength >= 2 && ((b[0] === 0xfe && b[1] === 0xff) || (b[0] === 0xff && b[1] === 0xfe))
            ? decodeTextBuffer(b)
            : b.toString('latin1')
        )
      }
      continue
    }
    if (ch === '<' && rawLatin1[i + 1] !== '<') {
      const end = rawLatin1.indexOf('>', i + 1)
      if (end > i + 1 && end - i <= 65_536) {
        const hex = rawLatin1.slice(i + 1, end).replace(/\s+/g, '')
        if (/^[0-9a-fA-F]{2,}$/.test(hex)) {
          const padded = hex.length % 2 === 1 ? `${hex}0` : hex
          pieces.push(decodeTextBuffer(Buffer.from(padded, 'hex')))
        }
        i = end + 1
        continue
      }
    }
    i += 1
  }
  return { tight: pieces.join(''), spaced: pieces.join(' ') }
}

function scanPdfChunk(chunk: Buffer, fileName: string, matcher: VaultScanMatcher): OutboundSecretScanResult {
  if (matcher.matchBuffer(chunk)) {
    return secretHitResult(fileName, 'vault_secret')
  }
  const hasUtf16Bom =
    chunk.byteLength >= 2 &&
    ((chunk[0] === 0xfe && chunk[1] === 0xff) || (chunk[0] === 0xff && chunk[1] === 0xfe))
  if (hasUtf16Bom) {
    const decodedUtf16 = decodeTextBuffer(chunk)
    const utf16Hit = matcher.matchText(decodedUtf16) ?? scanPdfXmlMetadataText(decodedUtf16, matcher)
    if (utf16Hit) {
      return secretHitResult(fileName, utf16Hit)
    }
  }
  const latin1 = chunk.toString('latin1')
  const rawHit = matcher.matchText(latin1) ?? scanPdfXmlMetadataText(latin1, matcher)
  if (rawHit) {
    return secretHitResult(fileName, rawHit)
  }
  const extracted = extractPdfStringText(latin1)
  const hit = matcher.matchText(extracted.tight) ?? matcher.matchText(extracted.spaced)
  return hit ? secretHitResult(fileName, hit) : { safe: true }
}

function extractPrecedingPdfDict(buf: Buffer, streamPos: number): string | null {
  let end = streamPos - 1
  while (end >= 0 && PDF_WS_BYTES.has(buf[end]!)) { end -= 1 }
  if (end < 1 || buf[end] !== 0x3e || buf[end - 1] !== 0x3e) { return null }
  const minScan = Math.max(0, end - 32_768)
  const windowStr = stripPdfCommentsOutsideStrings(buf.subarray(minScan, end + 1).toString('latin1'))
  let cleanEnd = windowStr.length - 1
  while (cleanEnd >= 0 && /\s/.test(windowStr[cleanEnd]!)) { cleanEnd -= 1 }
  if (cleanEnd < 1 || windowStr[cleanEnd] !== '>' || windowStr[cleanEnd - 1] !== '>') { return null }
  // Blank literal `(...)` strings forward so `<<`/`>>` inside string literals never corrupt dictionary nesting.
  let masked = ''
  let pDepth = 0
  for (let i = 0; i <= cleanEnd; i += 1) {
    const c = windowStr[i]!
    if (pDepth > 0) {
      if (c === '\\' && i + 1 <= cleanEnd) { masked += '  '; i += 1; continue }
      if (c === '(') { pDepth += 1 } else if (c === ')') { pDepth -= 1 }
      masked += ' '; continue
    }
    if (c === '(') { pDepth = 1; masked += ' '; continue }
    masked += c
  }
  let depth = 0
  let cur = cleanEnd
  while (cur >= 1) {
    if (masked[cur] === '>' && masked[cur - 1] === '>') { depth += 1; cur -= 2; continue }
    if (masked[cur] === '<' && masked[cur - 1] === '<') {
      depth -= 1
      if (depth === 0) {
        return decodePdfNames(windowStr.slice(cur - 1, cleanEnd + 1))
      }
      cur -= 2
      continue
    }
    cur -= 1
  }
  return null
}

function hasIndirectPdfFilterOrDecodeParms(dict: string): 'Filter' | 'DecodeParms' | null {
  if (/\/Filter\s*(?:\d+\s+\d+\s+R\b|\[[^\]]*\d+\s+\d+\s+R\b)/.test(dict)) {
    return 'Filter'
  }
  if (/\/DecodeParms\s*(?:\d+\s+\d+\s+R\b|\[[^\]]*\d+\s+\d+\s+R\b)/.test(dict)) {
    return 'DecodeParms'
  }
  return null
}

function parsePdfFilters(dict: string): string[] {
  const arrMatch = /\/Filter\s*\[([^\]]*)\]/.exec(dict)
  if (arrMatch) { return [...arrMatch[1]!.matchAll(/\/([A-Za-z0-9]+)/g)].map((m) => m[1]!) }
  const singleMatch = /\/Filter\s*\/([A-Za-z0-9]+)/.exec(dict)
  return singleMatch ? [singleMatch[1]!] : []
}

function parseDirectLength(dict: string): number | null {
  const m = /\/Length\s+(\d+)(?!\s+\d+\s+R)\b/.exec(dict)
  const val = m ? Number.parseInt(m[1]!, 10) : Number.NaN
  return Number.isFinite(val) && val >= 0 ? val : null
}

const isPdfTokenBoundary = (byte: number | undefined): boolean =>
  byte === undefined || PDF_WS_BYTES.has(byte) || PDF_DELIM_BYTES.has(byte)

/** Decompresses PDF streams via comment-aware dictionary parsing and fails closed on encrypted/unverifiable streams. */
export function scanPdfDocumentForSecrets(
  bytes: Uint8Array,
  fileName: string,
  secrets: readonly string[]
): OutboundSecretScanResult {
  const matcher = buildVaultScanMatcher(secrets)
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const rawScan = scanPdfChunk(buf, fileName, matcher)
  if (!rawScan.safe) { return rawScan }
  if (hasPdfEncryptDict(buf.toString('latin1'))) {
    return { safe: false, category: 'encrypted_document', reason: `Refusing to send "${fileName}": encrypted PDF cannot be verified secret-free.` }
  }
  const endStreamToken = Buffer.from('endstream', 'ascii')
  let cursor = 0
  let streamCount = 0
  let totalDecompressed = 0
  let totalCompressed = 0

  while (cursor < buf.byteLength) {
    const b = buf[cursor]!
    if (b === 0x25) {
      while (cursor < buf.byteLength && buf[cursor] !== 0x0a && buf[cursor] !== 0x0d) { cursor += 1 }
      continue
    }
    if (
      b === 0x73 &&
      buf.subarray(cursor, cursor + 6).toString('ascii') === 'stream' &&
      isPdfTokenBoundary(cursor > 0 ? buf[cursor - 1] : undefined)
    ) {
      let dataStart = cursor + 6
      if (buf[dataStart] === 0x0d && buf[dataStart + 1] === 0x0a) { dataStart += 2 }
      else if (buf[dataStart] === 0x0a || buf[dataStart] === 0x0d) { dataStart += 1 }
      else { cursor += 6; continue }

      const dict = extractPrecedingPdfDict(buf, cursor)
      if (!dict) {
        return { safe: false, category: 'unreadable_archive', reason: `Refusing to send "${fileName}": PDF stream has unreadable object dictionary.` }
      }
      const directLen = parseDirectLength(dict)
      let endPos = -1
      if (directLen !== null && dataStart + directLen <= buf.byteLength) {
        const probe = buf.indexOf(endStreamToken, dataStart + directLen)
        if (probe !== -1 && probe - (dataStart + directLen) <= 8) {
          endPos = probe
        }
      }
      if (endPos === -1) {
        endPos = buf.indexOf(endStreamToken, dataStart)
      }
      if (endPos === -1) {
        return { safe: false, category: 'unreadable_archive', reason: `Refusing to send "${fileName}": malformed PDF stream without endstream marker.` }
      }
      streamCount += 1
      if (streamCount > MAX_PDF_STREAMS) {
        return { safe: false, category: 'unreadable_archive', reason: `Refusing to send "${fileName}": PDF exceeds safe stream inspection limit.` }
      }
      if (/\/Crypt\b/.test(dict)) {
        return { safe: false, category: 'encrypted_document', reason: `Refusing to send "${fileName}": PDF contains an encrypted /Crypt stream.` }
      }
      if (/\/EmbeddedFile\b/.test(dict)) {
        return { safe: false, category: 'unreadable_archive', reason: `Refusing to send "${fileName}": PDF contains an embedded file stream that cannot be verified.` }
      }
      const indirectKey = hasIndirectPdfFilterOrDecodeParms(dict)
      if (indirectKey) {
        return { safe: false, category: 'unreadable_archive', reason: `Refusing to send "${fileName}": PDF stream uses an indirect /${indirectKey} reference that cannot be verified.` }
      }
      const predictorParams = extractPdfPredictorParams(dict)
      let dataEnd = directLen !== null && dataStart + directLen <= endPos ? dataStart + directLen : endPos
      if (directLen === null) {
        if (dataEnd > dataStart && buf[dataEnd - 1] === 0x0a) { dataEnd -= 1 }
        if (dataEnd > dataStart && buf[dataEnd - 1] === 0x0d) { dataEnd -= 1 }
      }
      const rawPayload = buf.subarray(dataStart, dataEnd)
      cursor = endPos + endStreamToken.byteLength
      const filters = parsePdfFilters(dict)
      if (filters.length === 0) {
        const plainHit = scanPdfChunk(rawPayload, fileName, matcher)
        if (!plainHit.safe) { return plainHit }
        continue
      }
      if (filters.length === 1 && PURE_IMAGE_FILTERS.has(filters[0]!)) { continue }
      if (filters.length > 2 || filters.some((f) => !SUPPORTED_FILTERS.has(f))) {
        return { safe: false, category: 'unreadable_archive', reason: `Refusing to send "${fileName}": PDF uses unsupported stream filter (${filters.join(', ')}).` }
      }
      let decoded: Buffer = Buffer.from(rawPayload)
      for (const filter of filters) {
        if (filter === 'ASCIIHexDecode' || filter === 'AHx') {
          const hex = decoded.toString('latin1').split('>')[0]!.replace(/[^0-9a-fA-F]/g, '')
          decoded = Buffer.from(hex.length % 2 === 1 ? `${hex}0` : hex, 'hex')
        } else {
          const maxOut = Math.min(MAX_PDF_STREAM_UNCOMPRESSED_BYTES, MAX_PDF_TOTAL_UNCOMPRESSED_BYTES - totalDecompressed)
          if (maxOut <= 0) { return { safe: false, category: 'unreadable_archive', reason: `Refusing to send "${fileName}": PDF decompressed content exceeds safe budget.` } }
          const inLen = Math.max(1, decoded.byteLength)
          try { decoded = inflateSync(decoded, { maxOutputLength: maxOut }) } catch {
            try { decoded = inflateRawSync(decoded, { maxOutputLength: maxOut }) } catch {
              return { safe: false, category: 'unreadable_archive', reason: `Refusing to send "${fileName}": failed to decompress PDF /FlateDecode stream.` }
            }
          }
          totalDecompressed += decoded.byteLength
          totalCompressed += inLen
          if (
            (decoded.byteLength > 65_536 && decoded.byteLength / inLen > MAX_PDF_INFLATE_RATIO) ||
            (totalDecompressed > 256 * 1024 && totalDecompressed / totalCompressed > MAX_PDF_INFLATE_RATIO)
          ) {
            return { safe: false, category: 'unreadable_archive', reason: `Refusing to send "${fileName}": suspicious PDF compression ratio (possible stream bomb).` }
          }
        }
      }
      if (predictorParams) {
        const unfiltered = unfilterPdfPredictorStream(decoded, predictorParams, MAX_PDF_STREAM_UNCOMPRESSED_BYTES)
        if (!unfiltered.ok) {
          return { safe: false, category: 'unreadable_archive', reason: `Refusing to send "${fileName}": PDF stream predictor decoding failed (${unfiltered.reason}).` }
        }
        decoded = unfiltered.data
      }
      if (hasPdfEncryptDict(decoded.toString('latin1'))) {
        return { safe: false, category: 'encrypted_document', reason: `Refusing to send "${fileName}": encrypted PDF trailer detected.` }
      }
      const streamHit = scanPdfChunk(decoded, fileName, matcher)
      if (!streamHit.safe) { return streamHit }
      continue
    }
    cursor += 1
  }
  return { safe: true }
}
