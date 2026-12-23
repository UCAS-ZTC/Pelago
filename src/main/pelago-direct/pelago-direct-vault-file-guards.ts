// Shared file-type, executable/audio-video magic, and anti-exfiltration secret guards for Vault Proxy file I/O (R2-1).
import { basename, extname } from 'node:path'
import { inflateRawSync, inflateSync } from 'node:zlib'
import {
  hasExcessiveNullBytes,
  IM_BLOCKED_BASENAME_RE,
  IM_BLOCKED_EXTENSIONS,
  IM_MIME_BY_EXT,
  sanitizeSafeFileName
} from '../im-bridge/im-bridge-attachments'
import {
  hasSensitiveExternalRelativePath,
  isSensitiveExternalPathSegment
} from './pelago-direct-readonly-allowlist'
import { expandSecretScrubVariants } from './pelago-direct-vault-scrubber'

export const VAULT_EXTRA_BLOCKED_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.php', '.rb',
  '.command', '.tool', '.scpt', '.xhtml', '.mhtml', '.xml', '.desktop',
  '.hta', '.lnk', '.url', '.reg', '.inf', '.jar', '.war', '.class', '.wasm', '.apk', '.ipa'
])

const VAULT_PROTECTED_SEGMENTS = new Set([
  '.orca', '.claude', '.cursor', '.agents', '.codex', '.gemini',
  '.ssh', '.aws', '.gnupg', '.kube', '.docker',
  '.mcp.json', 'bot.json', 'soul.md', 'memory.md'
])

export const VAULT_SAFE_AUDIO_VIDEO_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm'
}

export const VAULT_SAFE_MEDIA_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.zip': 'application/zip',
  ...VAULT_SAFE_AUDIO_VIDEO_MIME_BY_EXT
}

export const VAULT_SAFE_UPLOAD_MIME_ALLOWLIST = new Set<string>([
  ...Object.values(IM_MIME_BY_EXT).map((m) => m.split(';', 1)[0]!.trim().toLowerCase()),
  ...Object.values(VAULT_SAFE_MEDIA_MIME_BY_EXT),
  'application/x-zip-compressed',
  'application/octet-stream',
  'text/plain',
  'text/csv',
  'text/tab-separated-values',
  'text/markdown',
  'application/json'
])

const MAX_INFLATE_TOTAL_BYTES = 4 * 1024 * 1024
const MAX_INFLATE_ENTRIES = 48

function isBlockedSingleSegment(seg: string): boolean {
  const lower = seg.trim().toLowerCase()
  return !lower ? false : VAULT_PROTECTED_SEGMENTS.has(lower) || isSensitiveExternalPathSegment(seg)
}

export function isBlockedVaultFileExtOrName(rawName: string, relToRoot?: string): boolean {
  const normalized = rawName.replace(/\\/g, '/')
  const base = basename(normalized)
  const sanitized = sanitizeSafeFileName(base, extname(base).toLowerCase() || '.bin')
  for (const candidate of [base, sanitized]) {
    const ext = extname(candidate).toLowerCase()
    if (
      IM_BLOCKED_EXTENSIONS.has(ext) ||
      VAULT_EXTRA_BLOCKED_EXTS.has(ext) ||
      IM_BLOCKED_BASENAME_RE.test(candidate) ||
      isBlockedSingleSegment(candidate)
    ) {
      return true
    }
  }
  const segmentsToCheck = [...normalized.split('/'), ...(relToRoot ? relToRoot.replace(/\\/g, '/').split('/') : [])]
  if (segmentsToCheck.some((seg) => seg && seg !== '.' && seg !== '..' && isBlockedSingleSegment(seg))) {
    return true
  }
  return relToRoot ? hasSensitiveExternalRelativePath(relToRoot) : false
}

export function hasExecutableMagicHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 2) {
    return false
  }
  if ((bytes[0] === 0x4d && bytes[1] === 0x5a) || (bytes[0] === 0x23 && bytes[1] === 0x21)) {
    return true
  }
  if (bytes.byteLength >= 4) {
    if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) {
      return true
    }
    const u32 = ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0
    if (
      u32 === 0xfeedface ||
      u32 === 0xcefaedfe ||
      u32 === 0xfeedfacf ||
      u32 === 0xcffaedfe ||
      u32 === 0xcafebabe
    ) {
      return true
    }
  }
  return false
}

/** Verifies real container/frame magic headers for allowed audio/video formats before saving binary downloads. */
export function detectSafeAudioVideoMagicExt(bytes: Uint8Array): string | null {
  if (bytes.byteLength >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return '.mp3'
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0) {
    return '.mp3'
  }
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x41 && bytes[10] === 0x56 && bytes[11] === 0x45
  ) {
    return '.wav'
  }
  if (bytes.byteLength >= 4 && bytes[0] === 0x4f && bytes[1] === 0x67 && bytes[2] === 0x67 && bytes[3] === 0x53) {
    return '.ogg'
  }
  if (bytes.byteLength >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    return '.mp4'
  }
  if (bytes.byteLength >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return '.webm'
  }
  return null
}

function encodeUtf16Be(text: string): Buffer {
  const le = Buffer.from(text, 'utf16le')
  const be = Buffer.allocUnsafe(le.byteLength)
  for (let i = 0; i + 1 < le.byteLength; i += 2) {
    be[i] = le[i + 1]!
    be[i + 1] = le[i]!
  }
  return be
}

function bufferContainsAnyNeedle(buf: Buffer, needles: readonly Buffer[]): boolean {
  for (const needle of needles) {
    if (buf.includes(needle)) {
      return true
    }
  }
  return false
}

function collectBoundedInflatedStreams(buf: Buffer): Buffer[] {
  const inflated: Buffer[] = []
  let totalOut = 0
  let entries = 0
  // ZIP / OOXML local file entries (method 8 = DEFLATE).
  if (buf.byteLength >= 30 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) {
    let offset = 0
    while (offset + 30 <= buf.byteLength && entries < MAX_INFLATE_ENTRIES && totalOut < MAX_INFLATE_TOTAL_BYTES) {
      if (buf.readUInt32LE(offset) !== 0x04034b50) {
        break
      }
      const method = buf.readUInt16LE(offset + 8)
      const compSize = buf.readUInt32LE(offset + 18)
      const nameLen = buf.readUInt16LE(offset + 26)
      const extraLen = buf.readUInt16LE(offset + 28)
      const dataStart = offset + 30 + nameLen + extraLen
      if (dataStart > buf.byteLength) {
        break
      }
      const nextSig = compSize > 0 ? dataStart + compSize : buf.indexOf(Buffer.from([0x50, 0x4b]), dataStart)
      const dataEnd = nextSig > dataStart && nextSig <= buf.byteLength ? nextSig : buf.byteLength
      if (method === 8 && dataEnd > dataStart) {
        try {
          const remaining = MAX_INFLATE_TOTAL_BYTES - totalOut
          const out = inflateRawSync(buf.subarray(dataStart, dataEnd), { maxOutputLength: remaining })
          totalOut += out.byteLength
          inflated.push(out)
        } catch {
          // Ignore malformed/partial deflate stream; raw buffer is still scanned.
        }
      }
      entries += 1
      offset = compSize > 0 ? dataEnd : nextSig > offset ? nextSig : buf.byteLength
    }
    return inflated
  }
  // PDF FlateDecode streams (`stream\n...endstream`).
  if (buf.byteLength >= 5 && buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 && buf[4] === 0x2d) {
    const startMarker = Buffer.from('stream')
    const endMarker = Buffer.from('endstream')
    let pos = 0
    while (pos < buf.byteLength && entries < MAX_INFLATE_ENTRIES && totalOut < MAX_INFLATE_TOTAL_BYTES) {
      const sIdx = buf.indexOf(startMarker, pos)
      if (sIdx === -1) { break }
      let dataStart = sIdx + 6
      if (buf[dataStart] === 0x0d && buf[dataStart + 1] === 0x0a) { dataStart += 2 }
      else if (buf[dataStart] === 0x0a) { dataStart += 1 }
      else { pos = dataStart; continue }
      const eIdx = buf.indexOf(endMarker, dataStart)
      if (eIdx === -1) { break }
      let dataEnd = eIdx
      while (dataEnd > dataStart && (buf[dataEnd - 1] === 0x0a || buf[dataEnd - 1] === 0x0d)) { dataEnd -= 1 }
      if (dataEnd > dataStart) {
        try {
          const out = inflateSync(buf.subarray(dataStart, dataEnd), { maxOutputLength: MAX_INFLATE_TOTAL_BYTES - totalOut })
          totalOut += out.byteLength
          inflated.push(out)
        } catch {
          // Non-zlib PDF stream; skip cleanly.
        }
      }
      entries += 1
      pos = eIdx + 9
    }
  }
  return inflated
}

/** Scans raw bytes (UTF-8 + UTF-16LE/BE) and bounded decompressed ZIP/OOXML/PDF streams for secret exfiltration. */
export function binaryContainsProtectedSecret(
  bytes: Uint8Array,
  secrets: readonly string[],
  basicLogin?: string | null
): boolean {
  const expanded = expandSecretScrubVariants(secrets, basicLogin).filter((n) => n.length >= 6)
  if (expanded.length === 0) {
    return false
  }
  const needles: Buffer[] = []
  for (const needle of expanded) {
    needles.push(Buffer.from(needle, 'utf8'), Buffer.from(needle, 'utf16le'), encodeUtf16Be(needle))
  }
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bufferContainsAnyNeedle(buf, needles)) {
    return true
  }
  for (const chunk of collectBoundedInflatedStreams(buf)) {
    if (bufferContainsAnyNeedle(chunk, needles)) {
      return true
    }
  }
  return false
}

/** Decodes UTF-8 or UTF-16LE/BE text files (with or without BOM) for outbound secret pattern scanning. */
export function decodeTextBufferForSecretScan(bytes: Uint8Array): string | null {
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return Buffer.from(bytes.buffer, bytes.byteOffset + 2, bytes.byteLength - 2).toString('utf16le')
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const raw = Buffer.from(bytes.buffer, bytes.byteOffset + 2, bytes.byteLength - 2)
    const swapped = Buffer.allocUnsafe(raw.byteLength - (raw.byteLength % 2))
    for (let i = 0; i + 1 < raw.byteLength; i += 2) {
      swapped[i] = raw[i + 1]!
      swapped[i + 1] = raw[i]!
    }
    return swapped.toString('utf16le')
  }
  if (!hasExcessiveNullBytes(bytes)) {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8')
  }
  const sampleLen = Math.min(bytes.byteLength - (bytes.byteLength % 2), 64)
  if (sampleLen >= 8) {
    let oddNulls = 0
    let evenNulls = 0
    for (let i = 0; i < sampleLen; i += 2) {
      if (bytes[i] === 0) { evenNulls += 1 }
      if (bytes[i + 1] === 0) { oddNulls += 1 }
    }
    const pairs = sampleLen / 2
    if (oddNulls / pairs >= 0.6 && evenNulls / pairs <= 0.1) {
      return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength - (bytes.byteLength % 2)).toString('utf16le')
    }
    if (evenNulls / pairs >= 0.6 && oddNulls / pairs <= 0.1) {
      const len = bytes.byteLength - (bytes.byteLength % 2)
      const swapped = Buffer.allocUnsafe(len)
      for (let i = 0; i + 1 < len; i += 2) {
        swapped[i] = bytes[i + 1]!
        swapped[i + 1] = bytes[i]!
      }
      return swapped.toString('utf16le')
    }
  }
  return null
}
