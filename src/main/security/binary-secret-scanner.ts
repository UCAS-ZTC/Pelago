// Unified fail-closed binary secret scanner (Central Directory ZIP/OOXML, PDF A85/Hex/Flate/Predictor, PNG/images).
import { inflateRawSync, inflateSync } from 'node:zlib'
import { scanBinaryPayloadForSecrets } from '../im-bridge/im-bridge-image-secret-scan'
import { decodeTextBuffer, type OutboundSecretBlockCategory, type OutboundSecretScanResult, type VaultScanMatcher } from '../im-bridge/im-bridge-outbound-secret-scan'
import { decodePdfNames, extractPdfPredictorParams, scanPdfXmlMetadataText, stripPdfCommentsOutsideStrings, unfilterPdfPredictorStream } from '../im-bridge/im-bridge-pdf-predictor'
import { expandSecretScrubVariants } from '../pelago-direct/pelago-direct-vault-scrubber'
import { assertSafeOoxmlXml, openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'

export type BinarySecretScanResult = OutboundSecretScanResult
export type BinarySecretBlockCategory = OutboundSecretBlockCategory
export type BinarySecretScanInput = {
  bytes: Uint8Array; fileName: string; secrets: readonly string[]; basicLogin?: string | null
  requireOoxmlContentTypes?: boolean; strictImageIntegrity?: boolean; maxZipEntries?: number; maxTotalBytes?: number; maxPdfStreams?: number
}

const DEFAULT_MAX_ZIP_ENTRIES = 128, DEFAULT_MAX_TOTAL_BYTES = 16 * 1024 * 1024, DEFAULT_MAX_PDF_STREAMS = 256
const MAX_PDF_STREAM_BYTES = 8 * 1024 * 1024, MAX_PDF_INFLATE_RATIO = 250, MAX_NESTED_DEPTH = 2
const XML_TEXT_ENTRY_RE = /\.(?:xml|rels|txt|json|csv|tsv|vml|htm|html)$/i
const PDF_PURE_IMAGE_FILTERS = new Set(['DCTDecode', 'DCT', 'JPXDecode', 'JBIG2Decode', 'CCITTFaxDecode', 'CCF'])
const PDF_SUPPORTED_FILTERS = new Set(['FlateDecode', 'Fl', 'ASCIIHexDecode', 'AHx', 'ASCII85Decode', 'A85'])
const PDF_WS_BYTES = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20])
const PDF_DELIM_BYTES = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25])

const escapeRegex = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const isPdfBoundary = (b: number | undefined): boolean => b === undefined || PDF_WS_BYTES.has(b) || PDF_DELIM_BYTES.has(b)
const isZipMagic = (b: Uint8Array): boolean => b.byteLength >= 4 && b[0] === 0x50 && b[1] === 0x4b && (b[2] === 0x03 || b[2] === 0x05 || b[2] === 0x07)
const isPdfMagic = (b: Uint8Array): boolean => b.byteLength >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d
const hasPdfEncrypt = (latin1: string): boolean => /\/Encrypt(?:\s+\d+\s+\d+\s+R|\s*<<)/.test(decodePdfNames(stripPdfCommentsOutsideStrings(latin1)))
const vaultHit = (fileName: string): BinarySecretScanResult => ({
  safe: false, category: 'vault_secret', reason: `Refusing to accept "${fileName}": payload contains protected credential material.`
})
const failClosed = (fileName: string, detail: string, category: BinarySecretBlockCategory = 'unreadable_archive'): BinarySecretScanResult => ({
  safe: false, category, reason: `Refusing to accept "${fileName}": ${detail}`
})

function buildProtectedMatcher(secrets: readonly string[], basicLogin?: string | null): VaultScanMatcher {
  const variants = expandSecretScrubVariants(secrets, basicLogin).filter((s) => s.length >= 6)
  const needles: Buffer[] = []
  for (const v of variants) {
    const u16be = Buffer.from(v, 'utf16le'); u16be.swap16()
    needles.push(Buffer.from(v, 'utf8'), Buffer.from(v, 'utf16le'), u16be)
  }
  const re = variants.length > 0 ? new RegExp(variants.slice().sort((a, b) => b.length - a.length).map(escapeRegex).join('|')) : null
  return { matchBuffer: (buf) => needles.some((n) => n.byteLength >= 6 && buf.includes(n)), matchText: (text) => (re?.test(text) ? 'vault_secret' : null) }
}

function scanXmlText(text: string, matcher: VaultScanMatcher): boolean {
  if (matcher.matchText(text)) { return true }
  const decode = (raw: string) => raw
    .replace(/&#x0*([0-9a-fA-F]{1,6});/gi, (_m, hex: string) => { const cp = Number.parseInt(hex, 16); return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '' })
    .replace(/&#0*([0-9]{1,7});/g, (_m, dec: string) => { const cp = Number.parseInt(dec, 10); return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : '' })
    .replaceAll('&quot;', '"').replaceAll('&apos;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&')
  const clean = text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<!--[\s\S]*?-->/g, '')
  return Boolean(matcher.matchText(decode(clean.replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, ''))) || matcher.matchText(decode(clean.replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, ' '))))
}

function decodeAscii85(input: Buffer, maxOut: number): Buffer | null {
  const out: number[] = []
  const group: number[] = []
  for (let i = 0; i < input.byteLength; i += 1) {
    const b = input[i]!
    if (PDF_WS_BYTES.has(b)) { continue }
    if (b === 0x7e) { if (i + 1 < input.byteLength && input[i + 1] === 0x3e) { break } return null }
    if (b === 0x7a) { if (group.length !== 0 || out.length + 4 > maxOut) { return null } out.push(0, 0, 0, 0); continue }
    if (b < 0x21 || b > 0x75) { return null }
    group.push(b - 33)
    if (group.length === 5) {
      const val = (((group[0]! * 85 + group[1]!) * 85 + group[2]!) * 85 + group[3]!) * 85 + group[4]!
      if (val > 0xffffffff || out.length + 4 > maxOut) { return null }
      out.push((val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff)
      group.length = 0
    }
  }
  if (group.length === 1) { return null }
  if (group.length > 1) {
    const orig = group.length
    while (group.length < 5) { group.push(84) }
    const val = (((group[0]! * 85 + group[1]!) * 85 + group[2]!) * 85 + group[3]!) * 85 + group[4]!
    if (val > 0xffffffff || out.length + (orig - 1) > maxOut) { return null }
    for (let k = 0; k < orig - 1; k += 1) { out.push((val >>> (24 - k * 8)) & 0xff) }
  }
  return Buffer.from(out)
}

function decodeAsciiHex(input: Buffer, maxOut: number): Buffer | null {
  const chars: string[] = []
  for (let i = 0; i < input.byteLength; i += 1) {
    const b = input[i]!
    if (PDF_WS_BYTES.has(b)) { continue }
    if (b === 0x3e) { break }
    if (!((b >= 0x30 && b <= 0x39) || (b >= 0x41 && b <= 0x46) || (b >= 0x61 && b <= 0x66))) { return null }
    chars.push(String.fromCharCode(b))
    if (chars.length > maxOut * 2) { return null }
  }
  const hex = chars.join('')
  return Buffer.from(hex.length % 2 === 1 ? `${hex}0` : hex, 'hex')
}

function extractPdfStringText(raw: string): { tight: string; spaced: string } {
  const pieces: string[] = []
  for (let i = 0; i < raw.length; ) {
    const ch = raw[i]
    if (ch === '%') { while (i < raw.length && raw[i] !== '\n' && raw[i] !== '\r') { i += 1 } continue }
    if (ch === '(') {
      let depth = 1; const out: number[] = []; i += 1
      while (i < raw.length && depth > 0) {
        const c = raw[i]!
        if (c === '\\' && i + 1 < raw.length) {
          const n = raw[i + 1]!
          if (n === '\r' && raw[i + 2] === '\n') { i += 3; continue }
          if (n === '\n' || n === '\r') { i += 2; continue }
          if (/[0-7]/.test(n)) {
            const oct = raw.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] ?? n
            out.push(Number.parseInt(oct, 8) & 0xff); i += 1 + oct.length; continue
          }
          out.push(n === 'n' ? 0x0a : n === 'r' ? 0x0d : n === 't' ? 0x09 : n === 'b' ? 0x08 : n === 'f' ? 0x0c : n.charCodeAt(0) & 0xff); i += 2; continue
        }
        if (c === '(') { depth += 1; out.push(0x28) } else if (c === ')') { depth -= 1; if (depth > 0) { out.push(0x29) } } else { out.push(c.charCodeAt(0) & 0xff) }
        i += 1
      }
      if (out.length > 0) {
        const b = Buffer.from(out)
        pieces.push(b.byteLength >= 2 && ((b[0] === 0xfe && b[1] === 0xff) || (b[0] === 0xff && b[1] === 0xfe)) ? decodeTextBuffer(b) : b.toString('latin1'))
      }
      continue
    }
    if (ch === '<' && raw[i + 1] !== '<') {
      const end = raw.indexOf('>', i + 1)
      if (end > i + 1 && end - i <= 65_536) {
        const hex = raw.slice(i + 1, end).replace(/\s+/g, '')
        if (/^[0-9a-fA-F]{2,}$/.test(hex)) { pieces.push(decodeTextBuffer(Buffer.from(hex.length % 2 === 1 ? `${hex}0` : hex, 'hex'))) }
        i = end + 1; continue
      }
    }
    i += 1
  }
  return { tight: pieces.join(''), spaced: pieces.join(' ') }
}

function extractPrecedingPdfDict(buf: Buffer, streamPos: number): string | null {
  let end = streamPos - 1
  while (end >= 0 && PDF_WS_BYTES.has(buf[end]!)) { end -= 1 }
  if (end < 1 || buf[end] !== 0x3e || buf[end - 1] !== 0x3e) { return null }
  const win = stripPdfCommentsOutsideStrings(buf.subarray(Math.max(0, end - 32_768), end + 1).toString('latin1'))
  let cEnd = win.length - 1
  while (cEnd >= 0 && /\s/.test(win[cEnd]!)) { cEnd -= 1 }
  if (cEnd < 1 || win[cEnd] !== '>' || win[cEnd - 1] !== '>') { return null }
  let masked = ''
  for (let i = 0, pDepth = 0; i <= cEnd; i += 1) {
    const c = win[i]!
    if (pDepth > 0) {
      if (c === '\\' && i + 1 <= cEnd) { masked += '  '; i += 1; continue }
      if (c === '(') { pDepth += 1 } else if (c === ')') { pDepth -= 1 }
      masked += ' '; continue
    }
    if (c === '(') { pDepth = 1; masked += ' '; continue }
    masked += c
  }
  for (let cur = cEnd, depth = 0; cur >= 1; ) {
    if (masked[cur] === '>' && masked[cur - 1] === '>') { depth += 1; cur -= 2; continue }
    if (masked[cur] === '<' && masked[cur - 1] === '<') {
      if (--depth === 0) { return decodePdfNames(win.slice(cur - 1, cEnd + 1)) }
      cur -= 2; continue
    }
    cur -= 1
  }
  return null
}

function scanPdfChunk(chunk: Buffer, fileName: string, matcher: VaultScanMatcher): BinarySecretScanResult {
  if (matcher.matchBuffer(chunk)) { return vaultHit(fileName) }
  if (chunk.byteLength >= 2 && ((chunk[0] === 0xfe && chunk[1] === 0xff) || (chunk[0] === 0xff && chunk[1] === 0xfe))) {
    const u16 = decodeTextBuffer(chunk)
    if (matcher.matchText(u16) || scanPdfXmlMetadataText(u16, matcher)) { return vaultHit(fileName) }
  }
  const latin1 = chunk.toString('latin1')
  if (matcher.matchText(latin1) || scanPdfXmlMetadataText(latin1, matcher)) { return vaultHit(fileName) }
  const str = extractPdfStringText(latin1)
  return matcher.matchText(str.tight) || matcher.matchText(str.spaced) ? vaultHit(fileName) : { safe: true }
}

function scanPdfFailClosed(buf: Buffer, fileName: string, matcher: VaultScanMatcher, maxStreams: number, budget: { remaining: number }): BinarySecretScanResult {
  const rawHit = scanPdfChunk(buf, fileName, matcher)
  if (!rawHit.safe) { return rawHit }
  if (hasPdfEncrypt(buf.toString('latin1'))) { return failClosed(fileName, 'encrypted PDF cannot be verified secret-free.', 'encrypted_document') }
  const endToken = Buffer.from('endstream', 'ascii')
  let cursor = 0; let streams = 0; let totalDecomp = 0; let totalComp = 0
  while (cursor < buf.byteLength) {
    if (buf[cursor] === 0x25) { while (cursor < buf.byteLength && buf[cursor] !== 0x0a && buf[cursor] !== 0x0d) { cursor += 1 } continue }
    if (buf[cursor] !== 0x73 || buf.subarray(cursor, cursor + 6).toString('ascii') !== 'stream' || !isPdfBoundary(cursor > 0 ? buf[cursor - 1] : undefined)) { cursor += 1; continue }
    let dataStart = cursor + 6
    if (buf[dataStart] === 0x0d && buf[dataStart + 1] === 0x0a) { dataStart += 2 } else if (buf[dataStart] === 0x0a || buf[dataStart] === 0x0d) { dataStart += 1 } else { cursor += 6; continue }
    const dict = extractPrecedingPdfDict(buf, cursor)
    if (!dict) { return failClosed(fileName, 'PDF stream has unreadable object dictionary.') }
    const lenMatch = /\/Length\s+(\d+)(?!\s+\d+\s+R)\b/.exec(dict)
    const directLen = lenMatch ? Number.parseInt(lenMatch[1]!, 10) : null
    const probeEnd = directLen !== null && dataStart + directLen <= buf.byteLength ? buf.indexOf(endToken, dataStart + directLen) : -1
    const endPos = probeEnd !== -1 && directLen !== null && probeEnd - (dataStart + directLen) <= 8 ? probeEnd : buf.indexOf(endToken, dataStart)
    if (endPos === -1) { return failClosed(fileName, 'malformed PDF stream without endstream marker.') }
    if (++streams > maxStreams) { return failClosed(fileName, `PDF exceeds safe stream inspection limit (${maxStreams}).`) }
    if (/\/Crypt\b/.test(dict)) { return failClosed(fileName, 'PDF contains an encrypted /Crypt stream.', 'encrypted_document') }
    if (/\/EmbeddedFile\b/.test(dict)) { return failClosed(fileName, 'PDF contains an embedded file stream that cannot be verified.') }
    if (/\/(?:Filter|DecodeParms)\s*(?:\d+\s+\d+\s+R\b|\[[^\]]*\d+\s+\d+\s+R\b)/.test(dict)) { return failClosed(fileName, 'PDF stream uses an indirect /Filter or /DecodeParms reference.') }
    let dataEnd = directLen !== null && dataStart + directLen <= endPos ? dataStart + directLen : endPos
    if (directLen === null) {
      if (dataEnd > dataStart && buf[dataEnd - 1] === 0x0a) { dataEnd -= 1 }
      if (dataEnd > dataStart && buf[dataEnd - 1] === 0x0d) { dataEnd -= 1 }
    }
    const rawPayload = buf.subarray(dataStart, dataEnd)
    cursor = endPos + endToken.byteLength
    const arrMatch = /\/Filter\s*\[([^\]]*)\]/.exec(dict)
    const singleFilter = /\/Filter\s*\/([A-Za-z0-9]+)/.exec(dict)?.[1]
    const filters = arrMatch ? [...arrMatch[1]!.matchAll(/\/([A-Za-z0-9]+)/g)].map((m) => m[1]!) : singleFilter ? [singleFilter] : []
    if (filters.length === 0) { const h = scanPdfChunk(rawPayload, fileName, matcher); if (!h.safe) { return h } continue }
    if (filters.length === 1 && PDF_PURE_IMAGE_FILTERS.has(filters[0]!)) { continue }
    if (filters.length > 3 || filters.some((f) => !PDF_SUPPORTED_FILTERS.has(f))) { return failClosed(fileName, `PDF uses unsupported stream filter (${filters.join(', ')}).`) }
    let decoded: Buffer = Buffer.from(rawPayload)
    for (const f of filters) {
      const maxOut = Math.min(MAX_PDF_STREAM_BYTES, budget.remaining)
      if (maxOut <= 0) { return failClosed(fileName, 'PDF decompressed content exceeds safe budget.') }
      if (f === 'ASCIIHexDecode' || f === 'AHx') {
        const out = decodeAsciiHex(decoded, maxOut); if (!out) { return failClosed(fileName, 'corrupt PDF /ASCIIHexDecode stream.') } decoded = out
      } else if (f === 'ASCII85Decode' || f === 'A85') {
        const out = decodeAscii85(decoded, maxOut); if (!out) { return failClosed(fileName, 'corrupt PDF /ASCII85Decode stream.') } decoded = out
      } else {
        const inLen = Math.max(1, decoded.byteLength)
        try { decoded = inflateSync(decoded, { maxOutputLength: maxOut }) } catch {
          try { decoded = inflateRawSync(decoded, { maxOutputLength: maxOut }) } catch { return failClosed(fileName, 'failed to decompress PDF /FlateDecode stream.') }
        }
        budget.remaining -= decoded.byteLength; totalDecomp += decoded.byteLength; totalComp += inLen
        if ((decoded.byteLength > 65_536 && decoded.byteLength / inLen > MAX_PDF_INFLATE_RATIO) || (totalDecomp > 256 * 1024 && totalDecomp / totalComp > MAX_PDF_INFLATE_RATIO)) {
          return failClosed(fileName, 'suspicious PDF compression ratio (possible stream bomb).')
        }
      }
    }
    const pred = extractPdfPredictorParams(dict)
    if (pred) {
      const un = unfilterPdfPredictorStream(decoded, pred, MAX_PDF_STREAM_BYTES)
      if (!un.ok) { return failClosed(fileName, `PDF stream predictor failed (${un.reason}).`) }
      decoded = un.data
    }
    if (hasPdfEncrypt(decoded.toString('latin1'))) { return failClosed(fileName, 'encrypted PDF trailer detected.', 'encrypted_document') }
    const hit = scanPdfChunk(decoded, fileName, matcher)
    if (!hit.safe) { return hit }
  }
  return { safe: true }
}

function scanZipFailClosed(args: { bytes: Uint8Array; fileName: string; matcher: VaultScanMatcher; requireContentTypes: boolean; depth: number; maxEntries: number; maxPdfStreams: number; budget: { remaining: number } }): BinarySecretScanResult {
  if (args.depth > MAX_NESTED_DEPTH) { return failClosed(args.fileName, 'nested archive depth exceeds safe verification limit.') }
  const rawHit = scanBinaryPayloadForSecrets({ bytes: args.bytes, fileName: args.fileName, matcher: args.matcher, strictImagePolyglot: false, secretHit: () => vaultHit(args.fileName) })
  if (!rawHit.safe) { return rawHit }
  let reader: ReturnType<typeof openOoxmlZipArchive>
  try { reader = openOoxmlZipArchive(args.bytes, args.fileName) } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return failClosed(args.fileName, msg, /encrypted|password/i.test(msg) ? 'encrypted_document' : 'unreadable_archive')
  }
  const entries = reader.listEntries()
  if (entries.length > args.maxEntries) { return failClosed(args.fileName, `ZIP archive has ${entries.length} entries, exceeding safe inspection limit (${args.maxEntries}).`) }
  if (args.requireContentTypes && !reader.hasEntry('[Content_Types].xml')) { return failClosed(args.fileName, 'missing [Content_Types].xml in Office archive.') }
  for (const entry of entries) {
    let data: Uint8Array | null
    try { data = reader.readEntryBytes(entry) } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return failClosed(args.fileName, msg, /encrypted|password/i.test(msg) ? 'encrypted_document' : 'unreadable_archive')
    }
    if (!data || data.byteLength === 0) { continue }
    args.budget.remaining -= data.byteLength
    if (args.budget.remaining < 0) { return failClosed(args.fileName, 'archive decompressed content exceeds safe verification budget.') }
    if (isZipMagic(data)) { const nested = scanZipFailClosed({ ...args, bytes: data, fileName: `${args.fileName}!${entry}`, requireContentTypes: false, depth: args.depth + 1 }); if (!nested.safe) { return nested } continue }
    if (isPdfMagic(data)) { const pdfHit = scanPdfFailClosed(Buffer.from(data.buffer, data.byteOffset, data.byteLength), `${args.fileName}!${entry}`, args.matcher, args.maxPdfStreams, args.budget); if (!pdfHit.safe) { return pdfHit } continue }
    const looksXml = decodeTextBuffer(data.subarray(0, Math.min(data.byteLength, 256))).trimStart().startsWith('<')
    if (XML_TEXT_ENTRY_RE.test(entry) || looksXml) {
      const text = decodeTextBuffer(data)
      if (/\.(?:xml|rels)$/i.test(entry) || looksXml) {
        try { assertSafeOoxmlXml(text, entry) } catch (err) { return failClosed(args.fileName, err instanceof Error ? err.message : String(err)) }
      }
      if (scanXmlText(text, args.matcher)) { return vaultHit(args.fileName) }
    }
    const binHit = scanBinaryPayloadForSecrets({ bytes: data, fileName: args.fileName, matcher: args.matcher, strictImagePolyglot: false, secretHit: () => vaultHit(args.fileName) })
    if (!binHit.safe) { return binHit }
  }
  return { safe: true }
}

const hasOpaqueArchiveMagic = (b: Uint8Array): boolean =>
  (b.byteLength >= 2 && b[0] === 0x1f && b[1] === 0x8b) ||
  (b.byteLength >= 3 && b[0] === 0x42 && b[1] === 0x5a && b[2] === 0x68) ||
  (b.byteLength >= 4 && ((b[0] === 0x28 && b[1] === 0xb5 && b[2] === 0x2f && b[3] === 0xfd) || (b[0] === 0x4d && b[1] === 0x53 && b[2] === 0x43 && b[3] === 0x46))) ||
  (b.byteLength >= 6 && ((b[0] === 0xfd && b[1] === 0x37 && b[2] === 0x7a && b[3] === 0x58 && b[4] === 0x5a && b[5] === 0x00) || (b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf && b[4] === 0x27 && b[5] === 0x1c) || (b[0] === 0x52 && b[1] === 0x61 && b[2] === 0x72 && b[3] === 0x21 && b[4] === 0x1a && b[5] === 0x07)))

/** Fail-closed binary scanner for protected secrets across ZIP/OOXML, PDF, images & raw UTF-8/UTF-16 payloads. */
export function scanBinaryForProtectedSecrets(input: BinarySecretScanInput): BinarySecretScanResult {
  const matcher = buildProtectedMatcher(input.secrets, input.basicLogin)
  const buf = Buffer.from(input.bytes.buffer, input.bytes.byteOffset, input.bytes.byteLength)
  const budget = { remaining: input.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES }
  const maxPdfStreams = input.maxPdfStreams ?? DEFAULT_MAX_PDF_STREAMS
  if (hasOpaqueArchiveMagic(input.bytes)) { return failClosed(input.fileName, 'unsupported compressed archive container cannot be verified secret-free.') }
  if (isZipMagic(input.bytes)) { return scanZipFailClosed({ bytes: input.bytes, fileName: input.fileName, matcher, requireContentTypes: input.requireOoxmlContentTypes === true, depth: 0, maxEntries: input.maxZipEntries ?? DEFAULT_MAX_ZIP_ENTRIES, maxPdfStreams, budget }) }
  if (isPdfMagic(input.bytes)) { return scanPdfFailClosed(buf, input.fileName, matcher, maxPdfStreams, budget) }
  return scanBinaryPayloadForSecrets({ bytes: input.bytes, fileName: input.fileName, matcher, strictImagePolyglot: input.strictImageIntegrity !== false, secretHit: () => vaultHit(input.fileName) })
}
