// PDF Flate/LZW PNG & TIFF predictor unfiltering + XMP XML metadata secret scanning (fail-closed).
import type { VaultScanMatcher } from './im-bridge-outbound-secret-scan'

export type PdfPredictorParams = {
  predictor: number
  columns: number
  colors: number
  bitsPerComponent: number
}

const MAX_PREDICTOR_COLUMNS = 65_536
const MAX_PREDICTOR_COLORS = 16

function readPositiveInt(dict: string, key: string, fallback: number): number {
  const m = new RegExp(`/${key}\\s+(\\d+)\\b`).exec(dict)
  if (!m) {
    return fallback
  }
  const parsed = Number.parseInt(m[1]!, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

/** Extracts `/Predictor`, `/Columns`, `/Colors`, `/BitsPerComponent` from a PDF stream dictionary. */
export function extractPdfPredictorParams(dict: string): PdfPredictorParams | null {
  const predictorMatch = /\/Predictor\s+(\d+)\b/.exec(dict)
  if (!predictorMatch) {
    return null
  }
  const predictor = Number.parseInt(predictorMatch[1]!, 10)
  if (!Number.isFinite(predictor) || predictor <= 1) {
    return null
  }
  return {
    predictor,
    columns: readPositiveInt(dict, 'Columns', 1),
    colors: readPositiveInt(dict, 'Colors', 1),
    bitsPerComponent: readPositiveInt(dict, 'BitsPerComponent', 8)
  }
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) {
    return a
  }
  return pb <= pc ? b : c
}

/** Reverses TIFF Predictor 2 (8-bit) and PNG Predictors 10..15 (RFC 2083) so modern PDF 1.5+ streams scan cleanly. */
export function unfilterPdfPredictorStream(
  data: Buffer,
  params: PdfPredictorParams,
  maxOutputBytes: number
): { ok: true; data: Buffer } | { ok: false; reason: string } {
  const { predictor, columns, colors, bitsPerComponent } = params
  if (
    bitsPerComponent !== 8 ||
    columns < 1 ||
    columns > MAX_PREDICTOR_COLUMNS ||
    colors < 1 ||
    colors > MAX_PREDICTOR_COLORS
  ) {
    return {
      ok: false,
      reason: `unsupported predictor parameters (Predictor=${predictor}, Columns=${columns}, Colors=${colors}, BPC=${bitsPerComponent})`
    }
  }
  const bytesPerPixel = colors
  const rowBytes = columns * bytesPerPixel
  if (rowBytes <= 0 || rowBytes > maxOutputBytes) {
    return { ok: false, reason: 'invalid predictor row width' }
  }

  if (predictor === 2) {
    if (data.byteLength > maxOutputBytes) {
      return { ok: false, reason: 'TIFF predictor stream exceeds safe budget' }
    }
    const out = Buffer.from(data)
    for (let rowStart = 0; rowStart < out.byteLength; rowStart += rowBytes) {
      const rowEnd = Math.min(rowStart + rowBytes, out.byteLength)
      for (let i = rowStart + bytesPerPixel; i < rowEnd; i += 1) {
        out[i] = (out[i]! + out[i - bytesPerPixel]!) & 0xff
      }
    }
    return { ok: true, data: out }
  }

  if (predictor >= 10 && predictor <= 15) {
    const encodedRowStride = rowBytes + 1
    if (data.byteLength === 0) {
      return { ok: true, data: Buffer.alloc(0) }
    }
    const rowCount = Math.floor(data.byteLength / encodedRowStride)
    const remainder = data.byteLength % encodedRowStride
    // Standard PDF streams must align to whole PNG predictor rows (allow at most 0 trailing bytes).
    if (rowCount === 0 || remainder !== 0) {
      return { ok: false, reason: `malformed PNG predictor alignment (len=${data.byteLength}, stride=${encodedRowStride})` }
    }
    const outLen = rowCount * rowBytes
    if (outLen > maxOutputBytes) {
      return { ok: false, reason: 'PNG predictor output exceeds safe budget' }
    }
    const out = Buffer.allocUnsafe(outLen)
    for (let row = 0; row < rowCount; row += 1) {
      const inOff = row * encodedRowStride
      const outOff = row * rowBytes
      const filterType = data[inOff]!
      if (filterType > 4) {
        return { ok: false, reason: `invalid PNG row filter byte ${filterType}` }
      }
      for (let i = 0; i < rowBytes; i += 1) {
        const raw = data[inOff + 1 + i]!
        const left = i >= bytesPerPixel ? out[outOff + i - bytesPerPixel]! : 0
        const up = row > 0 ? out[outOff - rowBytes + i]! : 0
        const upLeft = row > 0 && i >= bytesPerPixel ? out[outOff - rowBytes + i - bytesPerPixel]! : 0
        let recon: number
        if (filterType === 0) {
          recon = raw
        } else if (filterType === 1) {
          recon = (raw + left) & 0xff
        } else if (filterType === 2) {
          recon = (raw + up) & 0xff
        } else if (filterType === 3) {
          recon = (raw + ((left + up) >>> 1)) & 0xff
        } else {
          recon = (raw + paethPredictor(left, up, upLeft)) & 0xff
        }
        out[outOff + i] = recon
      }
    }
    return { ok: true, data: out }
  }

  return { ok: false, reason: `unsupported PDF /Predictor ${predictor}` }
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&#x0*([0-9a-fA-F]{1,6});/gi, (_m, hex: string) => {
      const cp = Number.parseInt(hex, 16)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replace(/&#0*([0-9]{1,7});/g, (_m, dec: string) => {
      const cp = Number.parseInt(dec, 10)
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ''
    })
    .replaceAll('&quot;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
}

const PDF_XML_HINT_RE = /<\?xpacket|<x:xmpmeta|<rdf:RDF|<dc:|\/Type\s*\/Metadata/i

function stripLinearDelimited(
  text: string,
  openToken: string,
  closeToken: string,
  keepInner: boolean
): string {
  let out = ''
  let pos = 0
  while (pos < text.length) {
    const start = text.indexOf(openToken, pos)
    if (start === -1) {
      out += text.slice(pos)
      break
    }
    out += text.slice(pos, start)
    const innerStart = start + openToken.length
    const end = text.indexOf(closeToken, innerStart)
    if (end === -1) {
      if (keepInner) {
        out += text.slice(innerStart)
      }
      break
    }
    if (keepInner) {
      out += text.slice(innerStart, end)
    }
    pos = end + closeToken.length
  }
  return out
}

function extractXmlAttributeValues(xml: string): string {
  const values: string[] = []
  let i = 0
  while (i < xml.length) {
    const tagStart = xml.indexOf('<', i)
    if (tagStart === -1) {
      break
    }
    let j = tagStart + 1
    let quote: string | null = null
    let valStart = -1
    while (j < xml.length) {
      const ch = xml[j]!
      if (quote) {
        if (ch === quote) {
          if (valStart >= 0 && j > valStart) {
            values.push(xml.slice(valStart, j))
          }
          quote = null
          valStart = -1
        }
      } else if (ch === '"' || ch === "'") {
        quote = ch
        valStart = j + 1
      } else if (ch === '>') {
        break
      }
      j += 1
    }
    i = j + 1
  }
  return values.length > 0 ? decodeXmlEntities(values.join(' ')) : ''
}

/** Strips XML tags & decodes entities + attribute values inside PDF XMP/Metadata payloads (linear-time). */
export function scanPdfXmlMetadataText(
  text: string,
  matcher: VaultScanMatcher
): 'vault_secret' | 'generic_secret' | null {
  if (!PDF_XML_HINT_RE.test(text)) {
    return null
  }
  const unwrapped = stripLinearDelimited(text, '<![CDATA[', ']]>', true)
  const noComments = stripLinearDelimited(unwrapped, '<!--', '-->', false)
  const attrText = extractXmlAttributeValues(noComments)
  if (attrText) {
    const attrHit = matcher.matchText(attrText)
    if (attrHit) {
      return attrHit
    }
  }
  const tight = decodeXmlEntities(noComments.replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, ''))
  const tightHit = matcher.matchText(tight)
  if (tightHit) {
    return tightHit
  }
  const spaced = decodeXmlEntities(noComments.replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, ' '))
  return matcher.matchText(spaced)
}

/** Unescapes ISO 32000-1 `#XX` hex sequences inside PDF `/Name` tokens before security checks. */
export function decodePdfNames(raw: string): string {
  return raw.replace(/\/([^\p{Cc}\s()<>[\]{}/%]+)/gu, (_m, name: string) => {
    const unescaped = name.replace(/#([0-9a-fA-F]{2})/g, (_h, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16))
    )
    return `/${unescaped}`
  })
}

export function stripPdfCommentsOutsideStrings(raw: string): string {
  let out = ''
  let i = 0
  let parenDepth = 0
  while (i < raw.length) {
    const ch = raw[i]!
    if (parenDepth > 0) {
      if (ch === '\\' && i + 1 < raw.length) { out += ch + raw[i + 1]!; i += 2; continue }
      if (ch === '(') { parenDepth += 1 } else if (ch === ')') { parenDepth -= 1 }
      out += ch; i += 1; continue
    }
    if (ch === '(') { parenDepth = 1; out += ch; i += 1; continue }
    if (ch === '%') {
      while (i < raw.length && raw[i] !== '\n' && raw[i] !== '\r') { i += 1 }
      out += ' '; continue
    }
    out += ch; i += 1
  }
  return out
}
