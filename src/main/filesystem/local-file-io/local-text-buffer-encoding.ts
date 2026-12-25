// Lossless text buffer encoder preserving UTF-8, UTF-8 BOM, UTF-16 LE/BE BOM, and legacy CJK/single-byte encodings.
import {
  normalizeTextFileEncoding,
  toIconvEncodingName,
  type TextFileEncoding
} from './local-text-buffer-decoding'

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf])
const UTF16LE_BOM = Buffer.from([0xff, 0xfe])
const UTF16BE_BOM = Buffer.from([0xfe, 0xff])

export class UnrepresentableEncodingError extends Error {
  readonly code = 'UNREPRESENTABLE_ENCODING'
  readonly encoding: TextFileEncoding

  constructor(encoding: TextFileEncoding, sampleChar: string) {
    super(
      `Cannot save losslessly as ${encoding.toUpperCase()}: character "${sampleChar}" cannot be represented. Convert to GB18030 or UTF-8 instead.`
    )
    this.name = 'UnrepresentableEncodingError'
    this.encoding = encoding
  }
}

function findFirstLossyChar(original: string, roundTripped: string): string {
  const origPoints = Array.from(original)
  const backPoints = Array.from(roundTripped)
  const limit = Math.max(origPoints.length, backPoints.length)
  for (let i = 0; i < limit; i += 1) {
    if (origPoints[i] !== backPoints[i]) {
      return origPoints[i] ?? '?'
    }
  }
  return '?'
}

function encodeUtf16BePayload(content: string): Buffer {
  const le = Buffer.from(content, 'utf16le')
  const be = Buffer.allocUnsafe(le.byteLength)
  for (let i = 0; i + 1 < le.byteLength; i += 2) {
    be[i] = le[i + 1]!
    be[i + 1] = le[i]!
  }
  return be
}

/**
 * Encodes text into disk bytes using `encoding`, throwing `UnrepresentableEncodingError`
 * rather than silently replacing unencodable Unicode characters with `?`.
 */
export async function encodeLocalTextBuffer(
  content: string,
  requestedEncoding?: string | null
): Promise<{ buffer: Buffer; encoding: TextFileEncoding }> {
  const encoding: TextFileEncoding = normalizeTextFileEncoding(requestedEncoding) ?? 'utf-8'
  if (encoding === 'utf-8') {
    return { buffer: Buffer.from(content, 'utf-8'), encoding }
  }
  if (encoding === 'utf-8-bom') {
    return { buffer: Buffer.concat([UTF8_BOM, Buffer.from(content, 'utf-8')]), encoding }
  }
  if (encoding === 'utf-16le') {
    return { buffer: Buffer.concat([UTF16LE_BOM, Buffer.from(content, 'utf16le')]), encoding }
  }
  if (encoding === 'utf-16be') {
    return { buffer: Buffer.concat([UTF16BE_BOM, encodeUtf16BePayload(content)]), encoding }
  }
  const { default: iconv } = await import('iconv-lite')
  const iconvName = toIconvEncodingName(encoding)
  if (!iconv.encodingExists(iconvName)) {
    throw new Error(`Unsupported text encoding: ${encoding}`)
  }
  const encoded = iconv.encode(content, iconvName)
  const roundTripped = iconv.decode(encoded, iconvName)
  if (roundTripped !== content) {
    throw new UnrepresentableEncodingError(encoding, findFirstLossyChar(content, roundTripped))
  }
  return { buffer: encoded, encoding }
}
