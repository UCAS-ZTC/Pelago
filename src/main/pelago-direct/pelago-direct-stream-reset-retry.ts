// A model connection that drops has changed nothing: a tool call runs only once it is complete. When no words of the
// answer were shown yet, the same question is asked again. When some were, they stay where they are and the model is
// asked to go on behind them, so that work handed out does not end in the middle of a sentence.
import { ModelFabricInProcessError } from '../model-fabric/model-fabric-inprocess-body'
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'

export const DIRECT_STREAM_RESET_MAX_RETRIES = 2
const RETRY_DELAY_MS = 1_500
/** Also what a service behind the gateway says in its own words, in the middle of an answer. */
const CONNECTION_LOST_RE =
  /\bupstream_(?:stream_reset|network_error|timeout)\b|\bconnection (?:was |is )?(?:lost|reset|closed|dropped|terminated|aborted)\b|\bmid-(?:reply|stream|response)\b|\bsocket hang up\b|\bECONNRESET\b|\boverloaded(?:_error)?\b|^Upstream stream (?:dead socket|idle timeout)\b/i
const GO_ON =
  'The connection dropped in the middle of your answer. The owner has read everything up to that point. Go on exactly where it stopped, repeat nothing, and do not mention the break. If nothing is missing, say so in one short sentence in the language of your answer.'
const STREAM_RESET_NOTICE = 'Model connection dropped before a reply arrived'
const STREAM_CUT_NOTICE = 'Model connection dropped in the middle of the reply'
/** A proxy in front of the model gave up on the request; the same request usually works a moment later. */
const GATEWAY_STATUS_CODES: ReadonlySet<number> = new Set([502, 503, 504, 529])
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
  /** True means go on with the next call; `messages` then hold what the model has to know. */
  retryAfter: (error: unknown, hasIterationsLeft: boolean, messages: ModelFabricIrMessage[]) => Promise<boolean>
  /** For a request the model service refused before any reply; true means ask again. */
  retryGatewayError: (error: unknown) => Promise<boolean>
} {
  let retries = 0
  let shown = ''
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
      shown = ''
      for await (const event of events) {
        if (event.kind === 'block_delta' && event.deltaType === 'text') {
          shown += event.text ?? ''
        }
        yield event
      }
    },
    async retryAfter(error, hasIterationsLeft, messages) {
      const message = error instanceof Error ? error.message : String(error ?? '')
      const isCut = shown.trim() !== ''
      if (
        !hasIterationsLeft ||
        !CONNECTION_LOST_RE.test(message) ||
        !(await waitForNextTry(isCut ? STREAM_CUT_NOTICE : STREAM_RESET_NOTICE)) ||
        options.signal.aborted
      ) {
        return false
      }
      if (isCut) {
        messages.push(
          { role: 'assistant', parts: [{ kind: 'text', text: shown }] },
          { role: 'user', parts: [{ kind: 'text', text: GO_ON }] }
        )
      }
      return true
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
