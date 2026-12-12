// Lightweight, pdfjs-free constants & SHA-256 helper shared across Pelago grounding and artifacts host.
import { createHash } from 'node:crypto'

export const PELAGO_ARTIFACT_MAX_PDF_BYTES = 10 * 1024 * 1024
export const PELAGO_ARTIFACT_MAX_PDF_PAGES = 150

export function sha256Buffer(buf: Uint8Array): string {
  return createHash('sha256').update(buf).digest('hex')
}
