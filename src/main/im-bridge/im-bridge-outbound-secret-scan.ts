// True decompression secret scanner for outbound IM Office (OOXML ZIP), nested archives & images.
import { expandSecretScrubVariants } from '../pelago-direct/pelago-direct-vault-scrubber'
import { assertSafeOoxmlXml, openOoxmlZipArchive } from '../pelago-grounding/pelago-ooxml-zip'
import { scanBinaryPayloadForSecrets } from './im-bridge-image-secret-scan'
import { scanPdfDocumentForSecrets } from './im-bridge-pdf-secret-scan'
export { scanPdfDocumentForSecrets } from './im-bridge-pdf-secret-scan'

export type OutboundSecretBlockCategory =
  | 'vault_secret'
  | 'generic_secret'
  | 'unreadable_archive'
  | 'encrypted_document'
  | 'policy_blocked'

export type OutboundSecretScanResult =
  | { safe: true }
  | { safe: false; reason: string; category: OutboundSecretBlockCategory }

export type VaultScanMatcher = {
  matchBuffer: (buf: Buffer) => boolean
  matchText: (text: string) => 'vault_secret' | 'generic_secret' | null
}

const MAX_NESTED_ARCHIVE_DEPTH = 2
const MAX_SCAN_TOTAL_BYTES = 24 * 1024 * 1024
const XML_TEXT_ENTRY_RE = /\.(?:xml|rels|txt|json|csv|tsv|vml|htm|html)$/i

// High-precision generic credential detectors (explicit scheme for URL creds so `mailto:` never false-positives).
const GENERIC_SECRET_PATTERNS: readonly RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bglpat-[A-Za-z0-9_-]{20,}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bxox[baprse]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}\b/,
  /\bplg_a2a_[0-9a-f]{24,}\b/i,
  /\borca_botcli_[0-9a-f]{24,}\b/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bhttps?:\/\/[A-Za-z0-9._%+-]+:[^@\s/<>"']{4,}@[A-Za-z0-9.-]+/
]

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function encodeUtf16Be(text: string): Buffer {
  const le = Buffer.from(text, 'utf16le')
  le.swap16()
  return le
}

export function buildVaultScanMatcher(secrets: readonly string[]): VaultScanMatcher {
  const strings = expandSecretScrubVariants(secrets).filter((s) => s.length >= 6)
  const byteNeedles: Buffer[] = []
  for (const s of strings) {
    byteNeedles.push(Buffer.from(s, 'utf8'))
    byteNeedles.push(Buffer.from(s, 'utf16le'))
    byteNeedles.push(encodeUtf16Be(s))
  }
  // Single compiled regex avoids O(N_needles * text_len) synchronous main-thread stalls.
  const vaultRegex =
    strings.length > 0
      ? new RegExp(
          strings
            .slice()
            .sort((a, b) => b.length - a.length)
            .map(escapeRegex)
            .join('|')
        )
      : null
  return {
    matchBuffer: (buf: Buffer) => {
      for (const needle of byteNeedles) {
        if (needle.byteLength >= 6 && buf.includes(needle)) {
          return true
        }
      }
      return false
    },
    matchText: (text: string) => {
      if (vaultRegex?.test(text)) {
        return 'vault_secret'
      }
      for (const pattern of GENERIC_SECRET_PATTERNS) {
        if (pattern.test(text)) {
          return 'generic_secret'
        }
      }
      return null
    }
  }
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

export function decodeTextBuffer(bytes: Uint8Array): string {
  if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(3))
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le', { fatal: false }).decode(bytes.subarray(2))
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be', { fatal: false }).decode(bytes.subarray(2))
  }
  if (bytes.byteLength >= 4 && bytes[0] === 0x3c && bytes[1] === 0x00 && bytes[3] === 0x00) {
    return new TextDecoder('utf-16le', { fatal: false }).decode(bytes)
  }
  if (bytes.byteLength >= 4 && bytes[0] === 0x00 && bytes[1] === 0x3c && bytes[2] === 0x00) {
    return new TextDecoder('utf-16be', { fatal: false }).decode(bytes)
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

function looksXmlLike(bytes: Uint8Array): boolean {
  const decoded = decodeTextBuffer(bytes.subarray(0, Math.min(bytes.byteLength, 256))).trimStart()
  return decoded.startsWith('<')
}

function stripXmlMarkupSafe(text: string, replacement: string): string {
  // Unwrap CDATA payloads BEFORE stripping comments and quote-aware tags so CDATA secrets are never erased.
  const unwrapped = text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  const withoutComments = unwrapped.replace(/<!--[\s\S]*?-->/g, replacement)
  return withoutComments.replace(/<(?:[^>"']|"[^"]*"|'[^']*')*>/g, replacement)
}

function scanXmlLikeText(text: string, matcher: VaultScanMatcher): 'vault_secret' | 'generic_secret' | null {
  const direct = matcher.matchText(text)
  if (direct) {
    return direct
  }
  const tight = decodeXmlEntities(stripXmlMarkupSafe(text, ''))
  const tightHit = matcher.matchText(tight)
  if (tightHit) {
    return tightHit
  }
  const spaced = decodeXmlEntities(stripXmlMarkupSafe(text, ' '))
  return matcher.matchText(spaced)
}

export function secretHitResult(
  fileName: string,
  hit: 'vault_secret' | 'generic_secret'
): OutboundSecretScanResult {
  return {
    safe: false,
    category: hit,
    reason:
      hit === 'vault_secret'
        ? `Refusing to send "${fileName}": document contains a protected vault secret.`
        : `Refusing to send "${fileName}": document contains a sensitive API key, token, or private key.`
  }
}

function scanZipArchiveInternal(args: {
  bytes: Uint8Array
  fileName: string
  secrets: readonly string[]
  matcher: VaultScanMatcher
  requireContentTypes: boolean
  depth: number
  budget: { remaining: number }
}): OutboundSecretScanResult {
  if (args.depth > MAX_NESTED_ARCHIVE_DEPTH) {
    return {
      safe: false,
      category: 'unreadable_archive',
      reason: `Refusing to send "${args.fileName}": nested archive depth exceeds safe verification limit.`
    }
  }
  const rawBinaryHit = scanBinaryPayloadForSecrets({
    bytes: args.bytes,
    fileName: args.fileName,
    matcher: args.matcher,
    strictImagePolyglot: false,
    secretHit: (h) => secretHitResult(args.fileName, h)
  })
  if (!rawBinaryHit.safe) {
    return rawBinaryHit
  }
  let reader: ReturnType<typeof openOoxmlZipArchive>
  try {
    reader = openOoxmlZipArchive(args.bytes, args.fileName)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { safe: false, category: /encrypted|password/i.test(msg) ? 'encrypted_document' : 'unreadable_archive', reason: `Refusing to send "${args.fileName}": ${msg}` }
  }
  if (args.requireContentTypes && !reader.hasEntry('[Content_Types].xml')) {
    return { safe: false, category: 'unreadable_archive', reason: `Refusing to send "${args.fileName}": missing [Content_Types].xml in Office archive.` }
  }
  for (const entry of reader.listEntries()) {
    let entryBytes: Uint8Array | null
    try {
      entryBytes = reader.readEntryBytes(entry)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return { safe: false, category: /encrypted|password/i.test(msg) ? 'encrypted_document' : 'unreadable_archive', reason: `Refusing to send "${args.fileName}": ${msg}` }
    }
    if (!entryBytes || entryBytes.byteLength === 0) { continue }
    args.budget.remaining -= entryBytes.byteLength
    if (args.budget.remaining < 0) {
      return { safe: false, category: 'unreadable_archive', reason: `Refusing to send "${args.fileName}": archive decompressed content exceeds safe verification budget.` }
    }
    if (entryBytes.byteLength >= 30 && entryBytes[0] === 0x50 && entryBytes[1] === 0x4b && (entryBytes[2] === 0x03 || entryBytes[2] === 0x05)) {
      const nested = scanZipArchiveInternal({
        bytes: entryBytes, fileName: `${args.fileName}!${entry}`, secrets: args.secrets,
        matcher: args.matcher, requireContentTypes: false, depth: args.depth + 1, budget: args.budget
      })
      if (!nested.safe) { return nested }
      continue
    }
    if (entryBytes.byteLength >= 5 && entryBytes[0] === 0x25 && entryBytes[1] === 0x50 && entryBytes[2] === 0x44 && entryBytes[3] === 0x46 && entryBytes[4] === 0x2d) {
      const pdfHit = scanPdfDocumentForSecrets(entryBytes, `${args.fileName}!${entry}`, args.secrets)
      if (!pdfHit.safe) { return pdfHit }
      continue
    }
    if (XML_TEXT_ENTRY_RE.test(entry) || looksXmlLike(entryBytes)) {
      const text = decodeTextBuffer(entryBytes)
      if (/\.(?:xml|rels)$/i.test(entry) || looksXmlLike(entryBytes)) {
        try { assertSafeOoxmlXml(text, entry) } catch (err) {
          return { safe: false, category: 'unreadable_archive', reason: `Refusing to send "${args.fileName}": ${err instanceof Error ? err.message : String(err)}` }
        }
      }
      const xmlHit = scanXmlLikeText(text, args.matcher)
      if (xmlHit) { return secretHitResult(args.fileName, xmlHit) }
    }
    const binHit = scanBinaryPayloadForSecrets({
      bytes: entryBytes, fileName: args.fileName, matcher: args.matcher,
      strictImagePolyglot: false, secretHit: (h) => secretHitResult(args.fileName, h)
    })
    if (!binHit.safe) { return binHit }
  }
  return { safe: true }
}

/** Decompresses every OOXML ZIP entry (plus nested Office/ZIP/PDF embeddings) and scans for secrets. */
export function scanOoxmlArchiveForSecrets(
  bytes: Uint8Array,
  fileName: string,
  secrets: readonly string[]
): OutboundSecretScanResult {
  return scanZipArchiveInternal({
    bytes,
    fileName,
    secrets,
    matcher: buildVaultScanMatcher(secrets),
    requireContentTypes: true,
    depth: 0,
    budget: { remaining: MAX_SCAN_TOTAL_BYTES }
  })
}

/** Scans image/binary payloads (strict PNG metadata decompression + polyglot rejection + UTF-16 EXIF). */
export function scanImageOrBinaryForSecrets(
  bytes: Uint8Array,
  fileName: string,
  secrets: readonly string[]
): OutboundSecretScanResult {
  const matcher = buildVaultScanMatcher(secrets)
  return scanBinaryPayloadForSecrets({
    bytes,
    fileName,
    matcher,
    strictImagePolyglot: true,
    secretHit: (h) => secretHitResult(fileName, h)
  })
}
