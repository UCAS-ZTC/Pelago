// Lightweight, pdfjs-free constants & SHA-256 helper shared across Pelago grounding and artifacts host.
import { createHash } from 'node:crypto'

export const PELAGO_ARTIFACT_MAX_PDF_BYTES = 10 * 1024 * 1024
export const PELAGO_ARTIFACT_MAX_PDF_PAGES = 150

export function sha256Buffer(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex')
}

/** True when a non-ZIP buffer is an OLE2 Compound Binary container holding Office encryption streams. */
export function isEncryptedOle2OfficeBuffer(buf: Buffer): boolean {
  return (
    buf.byteLength >= 8 &&
    buf[0] === 0xd0 &&
    buf[1] === 0xcf &&
    buf[2] === 0x11 &&
    buf[3] === 0xe0 &&
    (buf.includes(Buffer.from('EncryptedPackage', 'utf16le')) ||
      buf.includes(Buffer.from('EncryptionInfo', 'utf16le')))
  )
}
