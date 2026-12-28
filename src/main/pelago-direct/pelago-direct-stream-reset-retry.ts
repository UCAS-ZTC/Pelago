// A model connection that drops before any of its reply arrived has changed nothing, so asking again is safe.
// Once part of a reply was shown, the turn still fails and the owner decides.
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'

export const DIRECT_STREAM_RESET_MAX_RETRIES = 2
const RETRY_DELAY_MS = 1_500
const STREAM_RESET_RE = /\bupstream_stream_reset\b/
const REPLY_EVENT_KINDS: ReadonlySet<ModelFabricStreamEvent['kind']> = new Set([
  'block_start',
  'block_delta',
  'block_stop',
  'stream_end'
])

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const finish = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', finish)
      resolve()
    }
    const timer = setTimeout(finish, ms)
    signal.addEventListener('abort', finish, { once: true })
  })
}

/** One per turn: the retry count covers the whole turn, `observe` starts over for each model call. */
export function createDirectStreamResetRetry(options: {
  signal: AbortSignal
  emitNotice?: (text: string) => void
  delayMs?: number
}): {
  observe: (events: AsyncGenerator<ModelFabricStreamEvent>) => AsyncGenerator<ModelFabricStreamEvent>
  retryAfter: (error: unknown, hasIterationsLeft: boolean) => Promise<boolean>
} {
  let retries = 0
  let replyStarted = false
  return {
    async *observe(events) {
      replyStarted = false
      for await (const event of events) {
        replyStarted ||= REPLY_EVENT_KINDS.has(event.kind)
        yield event
      }
    },
    async retryAfter(error, hasIterationsLeft) {
      const message = error instanceof Error ? error.message : String(error ?? '')
      if (
        replyStarted ||
        !hasIterationsLeft ||
        options.signal.aborted ||
        retries >= DIRECT_STREAM_RESET_MAX_RETRIES ||
        !STREAM_RESET_RE.test(message)
      ) {
        return false
      }
      retries += 1
      options.emitNotice?.(
        `Model connection dropped before a reply arrived; trying again (${retries}/${DIRECT_STREAM_RESET_MAX_RETRIES}).`
      )
      await abortableDelay((options.delayMs ?? RETRY_DELAY_MS) * retries, options.signal)
      return !options.signal.aborted
    }
  }
}
