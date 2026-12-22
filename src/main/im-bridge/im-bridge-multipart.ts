// RFC 7578 binary-safe multipart/form-data encoder and bounded streaming response reader for IM media.
import { randomBytes } from 'node:crypto'

export type MultipartField =
  | { name: string; value: string }
  | { name: string; filename: string; contentType: string; bytes: Uint8Array }

function sanitizeHeaderParam(raw: string): string {
  return raw.replace(/[\r\n"\\]/g, '_').replace(/\p{Cc}+/gu, '_').slice(0, 180) || 'file.bin'
}

/** Encodes multipart/form-data into a single Uint8Array with its matching Content-Type header. */
export function buildMultipartFormData(fields: readonly MultipartField[]): {
  contentType: string
  body: Uint8Array
} {
  const boundary = `----PelagoImBoundary${randomBytes(12).toString('hex')}`
  const chunks: Buffer[] = []
  for (const field of fields) {
    chunks.push(Buffer.from(`--${boundary}\r\n`, 'utf8'))
    if ('bytes' in field) {
      const safeName = sanitizeHeaderParam(field.name)
      const safeFile = sanitizeHeaderParam(field.filename)
      const safeMime = field.contentType.replace(/[\r\n\p{Cc}]+/gu, '') || 'application/octet-stream'
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${safeName}"; filename="${safeFile}"\r\n` +
            `Content-Type: ${safeMime}\r\n\r\n`,
          'utf8'
        )
      )
      chunks.push(Buffer.from(field.bytes))
      chunks.push(Buffer.from('\r\n', 'utf8'))
    } else {
      const safeName = sanitizeHeaderParam(field.name)
      chunks.push(Buffer.from(`Content-Disposition: form-data; name="${safeName}"\r\n\r\n`, 'utf8'))
      chunks.push(Buffer.from(field.value, 'utf8'))
      chunks.push(Buffer.from('\r\n', 'utf8'))
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'))
  const merged = Buffer.concat(chunks)
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body: new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength)
  }
}

/** Streams a Fetch Response body up to `maxBytes`, aborting early if Content-Length or stream exceeds cap. */
export async function readBoundedResponseBytes(res: Response, maxBytes: number): Promise<Uint8Array> {
  const clRaw = res.headers.get('content-length')?.trim()
  if (clRaw && /^\d+$/.test(clRaw)) {
    const declared = Number(clRaw)
    if (Number.isFinite(declared) && declared > maxBytes) {
      try {
        await res.body?.cancel()
      } catch {
        // Best-effort cancel.
      }
      throw new Error(`Attachment exceeds size limit (${declared} > ${maxBytes} bytes).`)
    }
  }
  if (!res.body) {
    const ab = await res.arrayBuffer()
    if (ab.byteLength > maxBytes) {
      throw new Error(`Attachment exceeds size limit (${ab.byteLength} > ${maxBytes} bytes).`)
    }
    return new Uint8Array(ab)
  }
  const reader = res.body.getReader()
  const parts: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) {
        break
      }
      if (!value || value.byteLength === 0) {
        continue
      }
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        throw new Error(`Attachment exceeds size limit (> ${maxBytes} bytes).`)
      }
      parts.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const merged = Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)))
  return new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength)
}
