// Fast-path UTF-8, UTF-8 BOM, UTF-16 BOM, and legacy CJK/single-byte text decoder with encoding metadata.
import { isUtf8 } from 'node:buffer'
import { setImmediate } from 'node:timers/promises'

export type TextFileEncoding =
  | 'utf-8'
  | 'utf-8-bom'
  | 'utf-16le'
  | 'utf-16be'
  | 'gb18030'
  | 'gbk'
  | 'big5'
  | 'shift_jis'
  | 'euc-jp'
  | 'euc-kr'
  | 'windows-1252'
  | 'iso-8859-1'
  | 'cp866'

export type DecodedTextBufferResult = {
  content: string
  encoding: TextFileEncoding
}

const ENCODING_SAMPLE_BYTES = 8 * 1024
const DECODE_CHUNK_BYTES = 256 * 1024
const MINIMUM_GENERAL_CONFIDENCE = 0.8
const MINIMUM_CJK_CONFIDENCE = 0.5

const UTF16LE_FATAL_DECODER = new TextDecoder('utf-16le', { fatal: true })
const UTF16BE_FATAL_DECODER = new TextDecoder('utf-16be', { fatal: true })

const CANONICAL_ENCODING_ALIASES: Readonly<Partial<Record<string, TextFileEncoding>>> = {
  utf8: 'utf-8',
  utf8bom: 'utf-8-bom',
  utf8withbom: 'utf-8-bom',
  utf16le: 'utf-16le',
  utf16be: 'utf-16be',
  gb2312: 'gb18030',
  gbk: 'gbk',
  gb18030: 'gb18030',
  big5: 'big5',
  cp950: 'big5',
  shiftjis: 'shift_jis',
  sjis: 'shift_jis',
  eucjp: 'euc-jp',
  euckr: 'euc-kr',
  windows1252: 'windows-1252',
  cp1252: 'windows-1252',
  iso88591: 'iso-8859-1',
  latin1: 'iso-8859-1',
  cp866: 'cp866',
  ibm866: 'cp866'
}

const DETECTOR_ENCODING_TO_CANONICAL: Readonly<Partial<Record<string, TextFileEncoding>>> = {
  gb2312: 'gb18030',
  gbk: 'gb18030',
  gb18030: 'gb18030',
  big5: 'big5',
  cp950: 'big5',
  shiftjis: 'shift_jis',
  eucjp: 'euc-jp',
  euckr: 'euc-kr',
  windows1252: 'windows-1252',
  iso88591: 'iso-8859-1',
  ibm866: 'cp866',
  cp866: 'cp866'
}

const CJK_NORMALIZED_ENCODINGS = new Set([
  'gb2312',
  'gbk',
  'gb18030',
  'big5',
  'shiftjis',
  'eucjp',
  'euckr'
])

export function toIconvEncodingName(encoding: TextFileEncoding): string {
  return encoding === 'big5' ? 'cp950' : encoding
}

export function normalizeTextFileEncoding(
  raw: string | null | undefined
): TextFileEncoding | null {
  if (!raw) {
    return null
  }
  const key = raw.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
  return CANONICAL_ENCODING_ALIASES[key] ?? null
}

export function hasUtf8Bom(buf: Buffer): boolean {
  return buf.byteLength >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf
}

export function hasUtf16Bom(buf: Buffer): boolean {
  if (buf.byteLength < 2) {
    return false
  }
  const isLeBom =
    buf[0] === 0xff &&
    buf[1] === 0xfe &&
    !(buf.byteLength >= 4 && buf[2] === 0x00 && buf[3] === 0x00)
  const isBeBom = buf[0] === 0xfe && buf[1] === 0xff
  return isLeBom || isBeBom
}

/**
 * Trims incomplete trailing bytes caused by a fixed byte-limit prefix read:
 * - UTF-16 BOM: drops a trailing odd byte and any split high surrogate code unit.
 * - UTF-8: drops 1..3 trailing bytes of a split multibyte sequence when the prefix is valid UTF-8.
 */
export function trimIncompleteTrailingTextBytes(buf: Buffer, truncated: boolean): Buffer {
  if (!truncated || buf.byteLength === 0) {
    return buf
  }
  if (hasUtf16Bom(buf)) {
    const isLeBom = buf[0] === 0xff && buf[1] === 0xfe
    let end = buf.byteLength - ((buf.byteLength - 2) % 2)
    if (end >= 4) {
      const lastUnit = isLeBom ? buf.readUInt16LE(end - 2) : buf.readUInt16BE(end - 2)
      if (lastUnit >= 0xd800 && lastUnit <= 0xdbff) {
        end -= 2
      }
    }
    return end === buf.byteLength ? buf : buf.subarray(0, end)
  }
  if (isUtf8(buf)) {
    return buf
  }
  const maxTrim = Math.min(3, buf.byteLength - 1)
  for (let trim = 1; trim <= maxTrim; trim += 1) {
    const candidate = buf.subarray(0, buf.byteLength - trim)
    if (isUtf8(candidate)) {
      return candidate
    }
  }
  return buf
}

export function tryDecodeUtf16WithBomMeta(
  buf: Buffer
): { content: string; encoding: 'utf-16le' | 'utf-16be' } | null {
  if (!hasUtf16Bom(buf)) {
    return null
  }
  const isLeBom = buf[0] === 0xff && buf[1] === 0xfe
  const payload = buf.subarray(2)
  if (payload.byteLength % 2 !== 0) {
    return null
  }
  try {
    const decoded = (isLeBom ? UTF16LE_FATAL_DECODER : UTF16BE_FATAL_DECODER).decode(payload)
    if (decoded.includes('\0')) {
      return null
    }
    return { content: decoded, encoding: isLeBom ? 'utf-16le' : 'utf-16be' }
  } catch {
    return null
  }
}

export function tryDecodeUtf16WithBom(buf: Buffer): string | null {
  return tryDecodeUtf16WithBomMeta(buf)?.content ?? null
}

function isPlausibleDecodedText(text: string): boolean {
  if (text.includes('\0') || text.includes('\uFFFD')) {
    return false
  }
  let badControls = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f) {
      badControls += 1
    }
  }
  const limit = Math.max(2, Math.floor(text.length * 0.01))
  return badControls <= limit
}

async function decodeWithIconv(
  bytes: Buffer,
  iconvEncoding: string,
  requirePlausible: boolean
): Promise<string | null> {
  const { default: iconv } = await import('iconv-lite')
  if (!iconv.encodingExists(iconvEncoding)) {
    return null
  }
  let decoded: string
  if (bytes.length <= DECODE_CHUNK_BYTES) {
    decoded = iconv.decode(bytes, iconvEncoding)
  } else {
    const decoder = iconv.getDecoder(iconvEncoding)
    const chunks: string[] = []
    for (let offset = 0; offset < bytes.length; offset += DECODE_CHUNK_BYTES) {
      await setImmediate()
      chunks.push(decoder.write(bytes.subarray(offset, offset + DECODE_CHUNK_BYTES)))
    }
    chunks.push(decoder.end() ?? '')
    decoded = chunks.join('')
  }
  return !requirePlausible || isPlausibleDecodedText(decoded) ? decoded : null
}

async function decodeWithForcedEncoding(
  buffer: Buffer,
  encoding: TextFileEncoding
): Promise<DecodedTextBufferResult> {
  if (encoding === 'utf-8') {
    return { content: buffer.toString('utf-8'), encoding }
  }
  if (encoding === 'utf-8-bom') {
    const payload = hasUtf8Bom(buffer) ? buffer.subarray(3) : buffer
    return { content: payload.toString('utf-8'), encoding }
  }
  if (encoding === 'utf-16le' || encoding === 'utf-16be') {
    const hasBom =
      buffer.byteLength >= 2 &&
      ((encoding === 'utf-16le' && buffer[0] === 0xff && buffer[1] === 0xfe) ||
        (encoding === 'utf-16be' && buffer[0] === 0xfe && buffer[1] === 0xff))
    const payload = hasBom ? buffer.subarray(2) : buffer
    const decoder = new TextDecoder(encoding, { fatal: false })
    return { content: decoder.decode(payload), encoding }
  }
  const decoded = await decodeWithIconv(buffer, toIconvEncodingName(encoding), false)
  return { content: decoded ?? buffer.toString('utf-8'), encoding }
}

/** Decodes text bytes and returns both the decoded string and the detected canonical encoding. */
export async function decodeLocalTextBufferWithMeta(
  buffer: Buffer,
  forcedEncoding?: string
): Promise<DecodedTextBufferResult> {
  const forced = normalizeTextFileEncoding(forcedEncoding)
  if (forced) {
    return decodeWithForcedEncoding(buffer, forced)
  }
  const utf16 = tryDecodeUtf16WithBomMeta(buffer)
  if (utf16 !== null) {
    return utf16
  }
  if (hasUtf8Bom(buffer) && isUtf8(buffer)) {
    return { content: buffer.subarray(3).toString('utf-8'), encoding: 'utf-8-bom' }
  }
  if (isUtf8(buffer)) {
    return { content: buffer.toString('utf-8'), encoding: 'utf-8' }
  }
  const { detect } = await import('jschardet')
  const { encoding, confidence } = detect(buffer.subarray(0, ENCODING_SAMPLE_BYTES))
  const normalized = encoding?.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (normalized && normalized !== 'ascii' && !normalized.startsWith('utf')) {
    const minConfidence = CJK_NORMALIZED_ENCODINGS.has(normalized)
      ? MINIMUM_CJK_CONFIDENCE
      : MINIMUM_GENERAL_CONFIDENCE
    if (confidence >= minConfidence) {
      const canonical = DETECTOR_ENCODING_TO_CANONICAL[normalized]
      if (canonical) {
        const decoded = await decodeWithIconv(buffer, toIconvEncodingName(canonical), true)
        if (decoded !== null) {
          return { content: decoded, encoding: canonical }
        }
      }
    }
  }
  const gb18030 = await decodeWithIconv(buffer, 'gb18030', true)
  if (gb18030 !== null) {
    return { content: gb18030, encoding: 'gb18030' }
  }
  return { content: buffer.toString('utf-8'), encoding: 'utf-8' }
}

/** Backward-compatible wrapper returning decoded text only. */
export async function decodeLocalTextBuffer(buffer: Buffer): Promise<string> {
  return (await decodeLocalTextBufferWithMeta(buffer)).content
}
