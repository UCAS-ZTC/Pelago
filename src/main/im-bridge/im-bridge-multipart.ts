// RFC 7578 binary-safe multipart/form-data encoder and abort-safe bounded response reader for IM media.
import { randomBytes } from 'node:crypto'
import { sliceAtCodeUnitLimit } from '../../shared/text/surrogate-safe-text-slice'

export type MultipartField =
  | { name: string; value: string }
  | { name: string; filename: string; contentType: string; bytes: Uint8Array }

function sanitizeHeaderParam(raw: string): string {
  const cleaned = raw.replace(/[\r\n"\\]/g, '_').replace(/\p{Cc}+/gu, '_')
  if (!cleaned) {
    return 'file.bin'
  }
  if (cleaned.length <= 180) {
    return cleaned
  }
  const dotIdx = cleaned.lastIndexOf('.')
  const ext = dotIdx > 0 ? cleaned.slice(dotIdx) : ''
  if (ext.length >= 2 && ext.length <= 16 && /^\.[A-Za-z0-9_-]+$/.test(ext)) {
    const stem = sliceAtCodeUnitLimit(cleaned.slice(0, dotIdx), 180 - ext.length)
    return `${stem || 'file'}${ext}`
  }
  return sliceAtCodeUnitLimit(cleaned, 180) || 'file.bin'
}

function toAsciiFallbackFilename(raw: string): string {
  const safe = sanitizeHeaderParam(raw)
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_').replace(/_+/g, '_')
  return ascii.replace(/^_+|_+$/g, '') ? ascii : 'attachment.bin'
}

function encodeRfc5987Value(raw: string): string {
  return encodeURIComponent(sanitizeHeaderParam(raw)).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  )
}

function abortReasonError(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new Error(typeof signal.reason === 'string' ? signal.reason : 'Request aborted.')
}

function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal, onAbort?: () => void): Promise<T> {
  if (!signal) {
    return promise
  }
  if (signal.aborted) {
    onAbort?.()
    return Promise.reject(abortReasonError(signal))
  }
  return new Promise<T>((resolve, reject) => {
    const handleAbort = () => {
      onAbort?.()
      reject(abortReasonError(signal))
    }
    signal.addEventListener('abort', handleAbort, { once: true })
    promise.then(
      (v) => {
        signal.removeEventListener('abort', handleAbort)
        resolve(v)
      },
      (e) => {
        signal.removeEventListener('abort', handleAbort)
        reject(e)
      }
    )
  })
}

/** Creates a total-deadline AbortSignal (covers both headers and body reads) linked to an optional caller signal. */
export function withTotalTimeoutSignal(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number
): { signal: AbortSignal; dispose: () => void } {
  const ctrl = new AbortController()
  if (callerSignal?.aborted) {
    ctrl.abort(callerSignal.reason ?? new Error('Request aborted.'))
    return { signal: ctrl.signal, dispose: () => undefined }
  }
  const timer = setTimeout(() => {
    ctrl.abort(new Error(`Request timed out after ${Math.max(1, Math.round(timeoutMs / 1000))}s.`))
  }, timeoutMs)
  timer.unref?.()
  const onCallerAbort = () => {
    clearTimeout(timer)
    ctrl.abort(callerSignal?.reason ?? new Error('Request aborted.'))
  }
  callerSignal?.addEventListener('abort', onCallerAbort, { once: true })
  return {
    signal: ctrl.signal,
    dispose: () => {
      clearTimeout(timer)
      callerSignal?.removeEventListener('abort', onCallerAbort)
    }
  }
}

/** Encodes multipart/form-data into a single Uint8Array with RFC 5987 UTF-8 filename preservation. */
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
      const hasNonAscii = /[^\x20-\x7e]/.test(safeFile)
      const filenamePart = hasNonAscii
        ? `filename="${toAsciiFallbackFilename(safeFile)}"; filename*=UTF-8''${encodeRfc5987Value(safeFile)}`
        : `filename="${safeFile}"`
      const safeMime =
        field.contentType.replace(/[^\x20-\x7e]+/g, '').trim() || 'application/octet-stream'
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${safeName}"; ${filenamePart}\r\n` +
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

/** Streams a Fetch Response body up to `maxBytes`, aborting immediately without waiting on hung stream cancels. */
export async function readBoundedResponseBytes(
  res: Response,
  maxBytes: number,
  signal?: AbortSignal
): Promise<Uint8Array> {
  if (signal?.aborted) {
    void res.body?.cancel().catch(() => undefined)
    throw abortReasonError(signal)
  }
  const clRaw = res.headers.get('content-length')?.trim()
  if (clRaw && /^\d+$/.test(clRaw)) {
    const declared = Number(clRaw)
    if (Number.isFinite(declared) && declared > maxBytes) {
      void res.body?.cancel().catch(() => undefined)
      throw new Error(`Attachment exceeds size limit (${declared} > ${maxBytes} bytes).`)
    }
  }
  if (!res.body) {
    const ab = await raceWithAbort(res.arrayBuffer(), signal)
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
      const { done, value } = await raceWithAbort(reader.read(), signal, () => {
        void reader.cancel().catch(() => undefined)
      })
      if (done) {
        break
      }
      if (!value || value.byteLength === 0) {
        continue
      }
      total += value.byteLength
      if (total > maxBytes) {
        void reader.cancel().catch(() => undefined)
        throw new Error(`Attachment exceeds size limit (> ${maxBytes} bytes).`)
      }
      parts.push(value)
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // Ignore if stream already released/errored.
    }
  }
  const merged = Buffer.concat(parts.map((p) => Buffer.from(p.buffer, p.byteOffset, p.byteLength)))
  return new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength)
}

/** Reads a Fetch Response body as UTF-8 text bounded by `maxBytes` and `signal`. */
export async function readBoundedResponseText(
  res: Response,
  maxBytes: number,
  signal?: AbortSignal
): Promise<string> {
  const bytes = await readBoundedResponseBytes(res, maxBytes, signal)
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('utf8')
}
