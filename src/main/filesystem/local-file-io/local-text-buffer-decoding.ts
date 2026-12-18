// Fast-path UTF-8, UTF-16 BOM, and legacy CJK/single-byte text decoder for local file reads.
import { isUtf8 } from 'node:buffer'
import { setImmediate } from 'node:timers/promises'

const ENCODING_SAMPLE_BYTES = 8 * 1024
const DECODE_CHUNK_BYTES = 256 * 1024
const MINIMUM_GENERAL_CONFIDENCE = 0.8
const MINIMUM_CJK_CONFIDENCE = 0.5

const UTF16LE_FATAL_DECODER = new TextDecoder('utf-16le', { fatal: true })
const UTF16BE_FATAL_DECODER = new TextDecoder('utf-16be', { fatal: true })

const DETECTOR_ENCODING_ALIASES: Readonly<Partial<Record<string, string>>> = {
  gb2312: 'gb18030',
  gbk: 'gb18030',
  big5: 'cp950',
  ibm866: 'cp866'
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

export function tryDecodeUtf16WithBom(buf: Buffer): string | null {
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
    return decoded.includes('\0') ? null : decoded
  } catch {
    return null
  }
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
  encoding: string
): Promise<string | null> {
  const { default: iconv } = await import('iconv-lite')
  if (!iconv.encodingExists(encoding)) {
    return null
  }
  let decoded: string
  if (bytes.length <= DECODE_CHUNK_BYTES) {
    decoded = iconv.decode(bytes, encoding)
  } else {
    const decoder = iconv.getDecoder(encoding)
    const chunks: string[] = []
    for (let offset = 0; offset < bytes.length; offset += DECODE_CHUNK_BYTES) {
      await setImmediate()
      chunks.push(decoder.write(bytes.subarray(offset, offset + DECODE_CHUNK_BYTES)))
    }
    chunks.push(decoder.end() ?? '')
    decoded = chunks.join('')
  }
  return isPlausibleDecodedText(decoded) ? decoded : null
}

/** Decodes non-binary file bytes: UTF-8 fast path, then detected legacy/CJK encoding, then GB18030 fallback. */
export async function decodeLocalTextBuffer(buffer: Buffer): Promise<string> {
  const utf16 = tryDecodeUtf16WithBom(buffer)
  if (utf16 !== null) {
    return utf16
  }
  if (isUtf8(buffer)) {
    return buffer.toString('utf-8')
  }
  const { detect } = await import('jschardet')
  const { encoding, confidence } = detect(buffer.subarray(0, ENCODING_SAMPLE_BYTES))
  const normalized = encoding?.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (normalized && normalized !== 'ascii' && !normalized.startsWith('utf')) {
    const minConfidence = CJK_NORMALIZED_ENCODINGS.has(normalized)
      ? MINIMUM_CJK_CONFIDENCE
      : MINIMUM_GENERAL_CONFIDENCE
    if (confidence >= minConfidence) {
      const targetEncoding = DETECTOR_ENCODING_ALIASES[normalized] ?? normalized
      const decoded = await decodeWithIconv(buffer, targetEncoding)
      if (decoded !== null) {
        return decoded
      }
    }
  }
  const gb18030 = await decodeWithIconv(buffer, 'gb18030')
  if (gb18030 !== null) {
    return gb18030
  }
  return buffer.toString('utf-8')
}
