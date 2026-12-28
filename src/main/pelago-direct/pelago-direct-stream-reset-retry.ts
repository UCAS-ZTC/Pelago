// A model connection that drops before any of its reply arrived has changed nothing, so asking again is safe.
// Once part of a reply was shown, the turn still fails and the owner decides.
import { ModelFabricInProcessError } from '../model-fabric/model-fabric-inprocess-body'
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'

export const DIRECT_STREAM_RESET_MAX_RETRIES = 2
const RETRY_DELAY_MS = 1_500
const STREAM_RESET_RE = /\bupstream_stream_reset\b/
const STREAM_RESET_NOTICE = 'Model connection dropped before a reply arrived'
/** A proxy in front of the model gave up on the request; the same request usually works a moment later. */
const GATEWAY_STATUS_CODES: ReadonlySet<number> = new Set([502, 503, 504, 529])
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
  /** For a request the model service refused before any reply; true means ask again. */
  retryGatewayError: (error: unknown) => Promise<boolean>
} {
  let retries = 0
  let replyStarted = false
  const waitForNextTry = async (notice: string): Promise<boolean> => {
    if (options.signal.aborted || retries >= DIRECT_STREAM_RESET_MAX_RETRIES) {
      return false
    }
    retries += 1
    options.emitNotice?.(`${notice}; trying again (${retries}/${DIRECT_STREAM_RESET_MAX_RETRIES}).`)
    await abortableDelay((options.delayMs ?? RETRY_DELAY_MS) * retries, options.signal)
    return true
  }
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
      return (
        !replyStarted &&
        hasIterationsLeft &&
        STREAM_RESET_RE.test(message) &&
        (await waitForNextTry(STREAM_RESET_NOTICE)) &&
        !options.signal.aborted
      )
    },
    async retryGatewayError(error) {
      if (!(error instanceof ModelFabricInProcessError)) {
        return false
      }
      if (error.code === 'upstream_network_error' || error.code === 'upstream_timeout') {
        return (await waitForNextTry(STREAM_RESET_NOTICE)) && !options.signal.aborted
      }
      // Other local failures carry a code (HTML page, missing keys, disabled provider);
      // only genuine upstream gateway statuses retry with the service-busy message.
      if (error.code !== undefined) {
        return false
      }
      return (
        GATEWAY_STATUS_CODES.has(error.status) &&
        (await waitForNextTry(`The model service is busy (HTTP ${error.status})`)) &&
        !options.signal.aborted
      )
    }
  }
}
