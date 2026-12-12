// Magic-byte sniffing & bounded base64 `data:image/*` decoder for Pelago Direct multimodal turns.
import { isAgentInlineImageMimeType } from '../../shared/native-chat/input/composer/agent-inline-image-types'
import type { ModelFabricIrPart } from '../model-fabric/model-fabric-ir-types'

export const MAX_DIRECT_IMAGE_BYTES = 5 * 1024 * 1024
export const MAX_DIRECT_TOTAL_IMAGE_BYTES = 12 * 1024 * 1024

const DATA_IMAGE_RE = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]*={0,2})$/i

/** Strictly sniffs PNG, JPEG, GIF, or WebP from binary magic bytes (rejects renamed text/secrets). */
export function detectImageMagicMime(buf: Uint8Array): string | null {
  if (buf.byteLength < 12) {
    return null
  }
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png'
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg'
  }
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return 'image/gif'
  }
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp'
  }
  return null
}

/** Pre-length-checked decoder for inline `data:image/*;base64,...` URLs (prevents OOM DoS & SSRF). */
export function resolveDataUrlImage(
  trimmedUrl: string,
  remainingBytes: number
): { ok: true; part: ModelFabricIrPart; bytes: number } | { ok: false; warning: string } {
  const cap = Math.min(remainingBytes, MAX_DIRECT_IMAGE_BYTES)
  if (cap <= 0) {
    return { ok: false, warning: 'Skipped inline image (12 MiB turn image budget reached).' }
  }
  // Pre-check string length BEFORE regex/Buffer allocation to prevent OOM DoS on huge data URLs.
  const maxEncodedChars = Math.ceil(cap / 3) * 4 + 64
  if (trimmedUrl.length > maxEncodedChars) {
    const limitMsg =
      cap < MAX_DIRECT_IMAGE_BYTES ? '12 MiB turn image budget' : '5 MiB per-image limit'
    return { ok: false, warning: `Skipped inline image exceeding the ${limitMsg}.` }
  }
  const match = DATA_IMAGE_RE.exec(trimmedUrl)
  if (!match || !isAgentInlineImageMimeType(match[1].toLowerCase()) || match[2].length % 4 !== 0) {
    return { ok: false, warning: 'Skipped unsupported or external image URL attachment.' }
  }
  const b64 = match[2]
  if (b64.length === 0) {
    return { ok: false, warning: 'Skipped empty inline image attachment.' }
  }
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0
  const decodedBytes = Math.floor((b64.length * 3) / 4) - padding
  if (decodedBytes <= 0) {
    return { ok: false, warning: 'Skipped empty inline image attachment.' }
  }
  if (decodedBytes > cap) {
    const limitMsg =
      cap < MAX_DIRECT_IMAGE_BYTES ? '12 MiB turn image budget' : '5 MiB per-image limit'
    return { ok: false, warning: `Skipped inline image exceeding the ${limitMsg}.` }
  }
  const rawBuf = Buffer.from(b64, 'base64')
  const sniffed = detectImageMagicMime(rawBuf)
  if (!sniffed) {
    return { ok: false, warning: 'Skipped inline attachment with invalid image header.' }
  }
  return {
    ok: true,
    part: { kind: 'image', mediaType: sniffed, data: rawBuf.toString('base64') },
    bytes: rawBuf.byteLength
  }
}
