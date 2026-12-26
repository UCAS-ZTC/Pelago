// Unified fail-closed outbound DLP gate wrapping `im-bridge-outbound-secret-scan.ts` for all IM channels.
import {
  buildVaultScanMatcher,
  decodeTextBuffer,
  scanImageOrBinaryForSecrets,
  scanOoxmlArchiveForSecrets,
  scanPdfDocumentForSecrets,
  type OutboundSecretBlockCategory,
  type OutboundSecretScanResult
} from './im-bridge-outbound-secret-scan'

export class OutboundDlpBlockedError extends Error {
  readonly category: OutboundSecretBlockCategory
  readonly label: string

  constructor(reason: string, category: OutboundSecretBlockCategory, label: string) {
    super(reason)
    this.name = 'OutboundDlpBlockedError'
    this.category = category
    this.label = label
  }
}

const OOXML_EXT_RE = /\.(?:docx|xlsx|pptx|zip|jar|odt|ods|odp)$/i
const PDF_EXT_RE = /\.pdf$/i

function isZipMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  )
}

function isPdfMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  )
}

/** Scans outbound text against vault secrets and generic credential patterns (fail-closed). */
export function scanOutboundTextForSecrets(
  text: string,
  secrets: readonly string[],
  label = 'outbound message'
): OutboundSecretScanResult {
  if (!text) {
    return { safe: true }
  }
  const matcher = buildVaultScanMatcher(secrets)
  const hit = matcher.matchText(text)
  if (hit) {
    return {
      safe: false,
      category: hit,
      reason:
        hit === 'vault_secret'
          ? `Refusing to send ${label}: content contains a protected vault secret.`
          : `Refusing to send ${label}: content contains a sensitive API key, token, or private key.`
    }
  }
  return { safe: true }
}

/** Throws `OutboundDlpBlockedError` if outbound text contains any vault or generic secret. */
export function assertOutboundTextSafe(
  text: string,
  secrets: readonly string[],
  label = 'outbound message'
): void {
  const verdict = scanOutboundTextForSecrets(text, secrets, label)
  if (!verdict.safe) {
    throw new OutboundDlpBlockedError(verdict.reason, verdict.category, label)
  }
}

/** Scans an outbound attachment (OOXML/ZIP, PDF, image, binary, or text) fail-closed. */
export function scanOutboundAttachmentForSecrets(
  bytes: Uint8Array,
  fileName: string,
  secrets: readonly string[]
): OutboundSecretScanResult {
  const safeName = fileName.trim() || 'attachment'
  if (OOXML_EXT_RE.test(safeName) || isZipMagic(bytes)) {
    return scanOoxmlArchiveForSecrets(bytes, safeName, secrets)
  }
  if (PDF_EXT_RE.test(safeName) || isPdfMagic(bytes)) {
    return scanPdfDocumentForSecrets(bytes, safeName, secrets)
  }
  const binVerdict = scanImageOrBinaryForSecrets(bytes, safeName, secrets)
  if (!binVerdict.safe) {
    return binVerdict
  }
  const decoded = decodeTextBuffer(bytes)
  return scanOutboundTextForSecrets(decoded, secrets, `"${safeName}"`)
}

/** Throws `OutboundDlpBlockedError` if an outbound attachment fails DLP inspection. */
export function assertOutboundAttachmentSafe(
  bytes: Uint8Array,
  fileName: string,
  secrets: readonly string[]
): void {
  const verdict = scanOutboundAttachmentForSecrets(bytes, fileName, secrets)
  if (!verdict.safe) {
    throw new OutboundDlpBlockedError(verdict.reason, verdict.category, fileName)
  }
}
