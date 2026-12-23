// Image/binary secret scanner: PNG tEXt/zTXt/iTXt decompression, polyglot rejection & UTF-16 EXIF scan.
import { inflateSync } from 'node:zlib'
import type {
  OutboundSecretScanResult,
  VaultScanMatcher
} from './im-bridge-outbound-secret-scan'

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const ZIP_LOCAL_SIG = Buffer.from([0x50, 0x4b, 0x03, 0x04])
const PDF_MAGIC_SIG = Buffer.from('%PDF-', 'ascii')
const MAX_PNG_TEXT_INFLATE_BYTES = 2 * 1024 * 1024
const MAX_PNG_TOTAL_INFLATE_BYTES = 8 * 1024 * 1024

function decodeUtf16AsciiRuns(buf: Buffer): { le: string; be: string } {
  const le = new TextDecoder('utf-16le', { fatal: false }).decode(buf)
  const be = new TextDecoder('utf-16be', { fatal: false }).decode(buf)
  return { le, be }
}

function scanPngMetadataAndIntegrity(
  buf: Buffer,
  fileName: string,
  scanText: (text: string) => OutboundSecretScanResult,
  scanBytes: (chunk: Buffer) => OutboundSecretScanResult
): OutboundSecretScanResult {
  if (buf.byteLength < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) {
    return { safe: true }
  }
  let offset = 8
  let totalInflated = 0
  let sawIend = false
  while (offset + 12 <= buf.byteLength) {
    const length = buf.readUInt32BE(offset)
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii')
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > buf.byteLength) {
      return {
        safe: false,
        category: 'unreadable_archive',
        reason: `Refusing to send "${fileName}": truncated PNG chunk "${type}".`
      }
    }
    const chunkData = buf.subarray(dataStart, dataEnd)
    offset = dataEnd + 4
    if (type === 'tEXt') {
      const hit = scanText(chunkData.toString('latin1'))
      if (!hit.safe) {
        return hit
      }
    } else if (type === 'zTXt') {
      const nul = chunkData.indexOf(0)
      if (nul === -1 || nul + 2 > chunkData.byteLength) {
        return {
          safe: false,
          category: 'unreadable_archive',
          reason: `Refusing to send "${fileName}": malformed PNG zTXt metadata chunk.`
        }
      }
      const method = chunkData[nul + 1]
      if (method !== 0) {
        return {
          safe: false,
          category: 'unreadable_archive',
          reason: `Refusing to send "${fileName}": unsupported PNG zTXt compression method.`
        }
      }
      const remaining = MAX_PNG_TOTAL_INFLATE_BYTES - totalInflated
      const maxOut = Math.min(MAX_PNG_TEXT_INFLATE_BYTES, remaining)
      let inflated: Buffer
      try {
        inflated = inflateSync(chunkData.subarray(nul + 2), { maxOutputLength: maxOut })
      } catch {
        return {
          safe: false,
          category: 'unreadable_archive',
          reason: `Refusing to send "${fileName}": failed to decompress PNG zTXt chunk safely.`
        }
      }
      totalInflated += inflated.byteLength
      const hit = scanBytes(inflated)
      if (!hit.safe) {
        return hit
      }
    } else if (type === 'iTXt') {
      const nul1 = chunkData.indexOf(0)
      if (nul1 === -1 || nul1 + 3 > chunkData.byteLength) {
        continue
      }
      const compFlag = chunkData[nul1 + 1]
      const compMethod = chunkData[nul1 + 2]
      const nul2 = chunkData.indexOf(0, nul1 + 3)
      const nul3 = nul2 === -1 ? -1 : chunkData.indexOf(0, nul2 + 1)
      if (nul3 === -1) {
        continue
      }
      const payload = chunkData.subarray(nul3 + 1)
      if (compFlag === 1) {
        if (compMethod !== 0) {
          return {
            safe: false,
            category: 'unreadable_archive',
            reason: `Refusing to send "${fileName}": unsupported PNG iTXt compression.`
          }
        }
        const remaining = MAX_PNG_TOTAL_INFLATE_BYTES - totalInflated
        const maxOut = Math.min(MAX_PNG_TEXT_INFLATE_BYTES, remaining)
        let inflated: Buffer
        try {
          inflated = inflateSync(payload, { maxOutputLength: maxOut })
        } catch {
          return {
            safe: false,
            category: 'unreadable_archive',
            reason: `Refusing to send "${fileName}": failed to decompress PNG iTXt chunk safely.`
          }
        }
        totalInflated += inflated.byteLength
        const hit = scanBytes(inflated)
        if (!hit.safe) {
          return hit
        }
      } else {
        const hit = scanText(payload.toString('utf8'))
        if (!hit.safe) {
          return hit
        }
      }
    } else if (type === 'IEND') {
      sawIend = true
      if (offset < buf.byteLength) {
        return {
          safe: false,
          category: 'unreadable_archive',
          reason: `Refusing to send "${fileName}": unexpected trailing payload after PNG IEND marker.`
        }
      }
      break
    }
  }
  if (!sawIend) {
    return {
      safe: false,
      category: 'unreadable_archive',
      reason: `Refusing to send "${fileName}": malformed PNG missing IEND marker.`
    }
  }
  return { safe: true }
}

/** Scans images/binaries for polyglot ZIP/PDF payloads, PNG compressed metadata & UTF-8/UTF-16 secrets. */
export function scanBinaryPayloadForSecrets(args: {
  bytes: Uint8Array
  fileName: string
  matcher: VaultScanMatcher
  strictImagePolyglot: boolean
  secretHit: (hit: 'vault_secret' | 'generic_secret') => OutboundSecretScanResult
}): OutboundSecretScanResult {
  const buf = Buffer.from(args.bytes.buffer, args.bytes.byteOffset, args.bytes.byteLength)
  const scanText = (text: string): OutboundSecretScanResult => {
    const hit = args.matcher.matchText(text)
    return hit ? args.secretHit(hit) : { safe: true }
  }
  const scanBytes = (chunk: Buffer): OutboundSecretScanResult => {
    if (args.matcher.matchBuffer(chunk)) {
      return args.secretHit('vault_secret')
    }
    const latinHit = scanText(chunk.toString('latin1'))
    if (!latinHit.safe) {
      return latinHit
    }
    const { le, be } = decodeUtf16AsciiRuns(chunk)
    const leHit = scanText(le)
    if (!leHit.safe) {
      return leHit
    }
    return scanText(be)
  }

  const rawHit = scanBytes(buf)
  if (!rawHit.safe) {
    return rawHit
  }
  if (args.strictImagePolyglot) {
    if (buf.includes(ZIP_LOCAL_SIG) || buf.includes(PDF_MAGIC_SIG)) {
      return {
        safe: false,
        category: 'unreadable_archive',
        reason: `Refusing to send "${args.fileName}": embedded archive or PDF polyglot detected inside image.`
      }
    }
    const pngHit = scanPngMetadataAndIntegrity(buf, args.fileName, scanText, scanBytes)
    if (!pngHit.safe) {
      return pngHit
    }
  }
  return { safe: true }
}
