// Pass-through SSE keepalive frame tap (lazy reader, 0-byte chunk safe, strict line-start & top-level ping JSON).
import { isJsonRecord } from './model-fabric-ir-types'

const MAX_KEEPALIVE_LINE_BYTES = 65_536
const KEEPALIVE_EVENT_RE = /^(?:ping|keepalive|keep-alive|heartbeat)$/i
const KEEPALIVE_JSON_TYPE_RE = /"type"\s*:\s*"(?:ping|keepalive|heartbeat)"/i

export function isTopLevelKeepaliveDataPayload(payload: string): boolean {
  const trimmed = payload.trim()
  if (
    trimmed.length === 0 ||
    trimmed.length > 512 ||
    !trimmed.startsWith('{') ||
    !KEEPALIVE_JSON_TYPE_RE.test(trimmed)
  ) {
    return false
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (!isJsonRecord(parsed) || typeof parsed.type !== 'string' || !KEEPALIVE_EVENT_RE.test(parsed.type)) {
      return false
    }
    return !(
      'choices' in parsed ||
      'delta' in parsed ||
      'content' in parsed ||
      'candidates' in parsed
    )
  } catch {
    return false
  }
}

/** Pass-through SSE keepalive tap with lazy reader acquisition, 0-byte chunk loop & strict line-start matching. */
export function tapSseKeepaliveFrames(
  body: ReadableStream<Uint8Array>,
  onKeepalive: () => void
): ReadableStream<Uint8Array> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null
  const decoder = new TextDecoder('utf-8')
  let pending = ''
  let discardingOversizedLine = false
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!reader) {
        reader = body.getReader()
      }
      while (true) {
        const { done, value } = await reader.read()
        if (done) {
          reader.releaseLock()
          reader = null
          controller.close()
          return
        }
        if (value && value.byteLength > 0) {
          pending += decoder.decode(value, { stream: true })
          for (let nl = pending.indexOf('\n'); nl !== -1; nl = pending.indexOf('\n')) {
            const rawLine = pending.slice(0, nl)
            pending = pending.slice(nl + 1)
            if (discardingOversizedLine) {
              discardingOversizedLine = false
              continue
            }
            const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
            if (
              line.startsWith(':') ||
              (line.startsWith('event:') && KEEPALIVE_EVENT_RE.test(line.slice(6).trim())) ||
              (line.startsWith('data:') && isTopLevelKeepaliveDataPayload(line.slice(5)))
            ) {
              onKeepalive()
            }
          }
          if (pending.length > MAX_KEEPALIVE_LINE_BYTES) {
            discardingOversizedLine = true
            pending = ''
          }
          controller.enqueue(value)
          return
        }
      }
    },
    cancel(reason) {
      if (reader) {
        const active = reader
        reader = null
        return active.cancel(reason).finally(() => active.releaseLock())
      }
      return body.cancel(reason)
    }
  })
}
