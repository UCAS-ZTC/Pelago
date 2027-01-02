// Shared file-type, executable/audio-video magic, and anti-exfiltration secret guards for Vault Proxy file I/O (R2-1).
import { basename, extname } from 'node:path'
import { isPelagoDataDirName } from '../../shared/app-lifecycle/pelago-data-places'
import {
  hasExcessiveNullBytes,
  IM_BLOCKED_BASENAME_RE,
  IM_BLOCKED_EXTENSIONS,
  IM_MIME_BY_EXT,
  sanitizeSafeFileName
} from '../im-bridge/im-bridge-attachments'
import {
  scanBinaryForProtectedSecrets,
  type BinarySecretScanResult
} from '../security/binary-secret-scanner'
import { detectImageMagicMime } from './pelago-direct-image-decode'
import {
  hasSensitiveExternalRelativePath,
  isSensitiveExternalPathSegment
} from './pelago-direct-readonly-allowlist'

export const VAULT_EXTRA_BLOCKED_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.php', '.rb',
  '.command', '.tool', '.scpt', '.xhtml', '.mhtml', '.xml', '.desktop',
  '.hta', '.lnk', '.url', '.reg', '.inf', '.jar', '.war', '.class', '.wasm', '.apk', '.ipa'
])

/** Source code and pages: what somebody puts on their own server. Programs in machine code are not among them. */
const CODE_EXTS = new Set([
  '.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.php', '.rb', '.sh', '.bash', '.zsh', '.html', '.htm',
  '.xhtml', '.svg', '.xml'
])

const VAULT_PROTECTED_SEGMENTS = new Set([
  '.claude', '.cursor', '.agents', '.codex', '.gemini',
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

const VAULT_BINARY_MAX_ZIP_ENTRIES = 128
const VAULT_BINARY_MAX_TOTAL_BYTES = 16 * 1024 * 1024

function isBlockedSingleSegment(seg: string): boolean {
  const lower = seg.trim().toLowerCase()
  return !lower
    ? false
    : VAULT_PROTECTED_SEGMENTS.has(lower) ||
        isPelagoDataDirName(lower) ||
        isSensitiveExternalPathSegment(seg)
}

export function isBlockedVaultFileExtOrName(
  rawName: string,
  relToRoot?: string,
  { code = false }: { code?: boolean } = {}
): boolean {
  const normalized = rawName.replace(/\\/g, '/')
  const base = basename(normalized)
  const sanitized = sanitizeSafeFileName(base, extname(base).toLowerCase() || '.bin')
  for (const candidate of [base, sanitized]) {
    const ext = extname(candidate).toLowerCase()
    if (
      ((IM_BLOCKED_EXTENSIONS.has(ext) || VAULT_EXTRA_BLOCKED_EXTS.has(ext)) && !(code && CODE_EXTS.has(ext))) ||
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

export function hasExecutableMagicHeader(bytes: Uint8Array, { code = false }: { code?: boolean } = {}): boolean {
  if (bytes.byteLength < 2) {
    return false
  }
  if ((bytes[0] === 0x4d && bytes[1] === 0x5a) || (!code && bytes[0] === 0x23 && bytes[1] === 0x21)) {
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

const WHOLE_SCAN_BYTES = 10 * 1024 * 1024
const PIECE_BYTES = 256 * 1024
/** First bytes of the archive, document and image formats the scanner knows. */
const FORMAT_STARTS = new Set([0x1f, 0x25, 0x28, 0x37, 0x42, 0x47, 0x4d, 0x50, 0x52, 0x89, 0xfd, 0xfe, 0xff])

/** A file as it is scanned: whole up to the size of an upload to a service, and always when its format must be
 *  read whole; otherwise in overlapping pieces, so that the app does not stand still meanwhile. */
export async function* piecesToScan(bytes: Uint8Array, secrets: readonly string[]): AsyncGenerator<Uint8Array> {
  const isFormat =
    (bytes[0] === 0x50 && bytes[1] === 0x4b) ||
    (bytes[0] === 0x25 && bytes[1] === 0x50) ||
    detectImageMagicMime(bytes) !== null
  if (isFormat || bytes.byteLength <= WHOLE_SCAN_BYTES) {
    yield bytes
    return
  }
  // The longest way to write a secret down: percent-encoded, in two bytes per letter.
  const overlap = 1024 + 6 * Math.max(0, ...secrets.map((secret) => Buffer.byteLength(secret, 'utf8')))
  for (let start = 0; start < bytes.byteLength; start += PIECE_BYTES) {
    // Bytes in the middle of a file must not look like the start of an archive.
    let from = start
    while (from > 0 && start - from < 64 && FORMAT_STARTS.has(bytes[from]!)) {
      from -= 1
    }
    yield bytes.subarray(from, start + PIECE_BYTES + overlap)
    await new Promise((resolve) => setImmediate(resolve))
  }
}

/** Fail-closed binary scanner returning rich diagnostic category/reason for downloaded Vault Proxy files. */
export function scanDownloadedVaultBinary(input: {
  bytes: Uint8Array
  fileName: string
  secrets: readonly string[]
  basicLogin?: string | null
}): BinarySecretScanResult {
  return scanBinaryForProtectedSecrets({
    bytes: input.bytes,
    fileName: input.fileName,
    secrets: input.secrets,
    basicLogin: input.basicLogin,
    strictImageIntegrity: true,
    maxZipEntries: VAULT_BINARY_MAX_ZIP_ENTRIES,
    maxTotalBytes: VAULT_BINARY_MAX_TOTAL_BYTES
  })
}

/** Fail-closed boolean wrapper scanning raw bytes and ZIP/OOXML/PDF/opaque archives for protected secrets. */
export function binaryContainsProtectedSecret(
  bytes: Uint8Array,
  secrets: readonly string[],
  basicLogin?: string | null,
  fileName = 'vault-payload.bin'
): boolean {
  const result = scanBinaryForProtectedSecrets({
    bytes,
    fileName,
    secrets,
    basicLogin,
    strictImageIntegrity: false,
    maxZipEntries: VAULT_BINARY_MAX_ZIP_ENTRIES,
    maxTotalBytes: VAULT_BINARY_MAX_TOTAL_BYTES
  })
  return !result.safe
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
