import { describe, expect, it, vi } from 'vitest'
import { ModelFabricInProcessError } from '../model-fabric/model-fabric-inprocess-body'
import { UpstreamStreamResetError } from '../model-fabric/model-fabric-sse-stall-watch'
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import type { ModelFabricStreamEvent } from '../model-fabric/model-fabric-stream-ir-types'
import { createDirectStreamResetRetry } from './pelago-direct-stream-reset-retry'

const reset = new UpstreamStreamResetError('ECONNRESET')
const START: ModelFabricStreamEvent = { kind: 'stream_start', id: 's', model: 'm' }
const TEXT: ModelFabricStreamEvent = {
  kind: 'block_delta',
  blockKey: 't',
  deltaType: 'text',
  text: 'Your backup'
}
const HALF_A_TOOL_CALL: ModelFabricStreamEvent[] = [
  START,
  { kind: 'block_start', blockKey: 'r', blockKind: 'thinking' },
  { kind: 'block_delta', blockKey: 'r', deltaType: 'thinking', text: 'I need a rule' },
  { kind: 'block_start', blockKey: 'c', blockKind: 'tool_call', callId: 'c1', name: 'run_shell' },
  { kind: 'block_delta', blockKey: 'c', deltaType: 'tool_args', text: '{"comm' }
]

function setup(signal = new AbortController().signal) {
  const emitNotice = vi.fn()
  return { emitNotice, retry: createDirectStreamResetRetry({ signal, emitNotice, delayMs: 0 }) }
}

async function play(
  retry: ReturnType<typeof createDirectStreamResetRetry>,
  events: ModelFabricStreamEvent[]
): Promise<void> {
  const source = (async function* () {
    yield* events
  })()
  for await (const event of retry.observe(source)) {
    void event
  }
}

describe('retry after a dropped model connection', () => {
  it('asks again up to twice in one turn while nothing of the reply arrived', async () => {
    const { retry, emitNotice } = setup()
    const results: boolean[] = []
    for (let i = 0; i < 3; i += 1) {
      await play(retry, [START])
      results.push(await retry.retryAfter(reset, true, []))
    }
    expect(results).toEqual([true, true, false])
    expect(emitNotice.mock.calls.map(([text]) => text)).toEqual([
      expect.stringContaining('(1/2)'),
      expect.stringContaining('(2/2)')
    ])
  })

  it('asks again when it broke off in a tool call, which never ran', async () => {
    const { retry } = setup()
    await play(retry, HALF_A_TOOL_CALL)
    expect(await retry.retryAfter(reset, true, [])).toBe(true)
  })

  it('goes on behind the words that were shown, and repeats the question when there were none', async () => {
    const { retry, emitNotice } = setup()
    const messages: ModelFabricIrMessage[] = []
    await play(retry, [START, TEXT])
    expect(await retry.retryAfter(reset, true, messages)).toBe(true)
    expect(messages.map(({ role }) => role)).toEqual(['assistant', 'user'])
    expect(messages[0]!.parts).toEqual([{ kind: 'text', text: (TEXT as { text: string }).text }])
    expect(JSON.stringify(messages[1])).toContain('Go on exactly where it stopped')
    expect(emitNotice).toHaveBeenCalledWith('Model connection dropped in the middle of the reply; trying again (1/2).')
    await play(retry, [])
    expect(await retry.retryAfter(reset, true, messages)).toBe(true)
    expect(messages).toHaveLength(2)
    await play(retry, [START, TEXT])
    expect(await retry.retryAfter(reset, true, messages)).toBe(false)
  })

  it.each([
    'Qoder: connection lost mid-reply (the plugin host quit: signal: terminated)',
    'overloaded_error Overloaded',
    'The connection was reset by the server.',
    'Upstream stream idle timeout: no content/thinking/tool deltas for 180000ms.'
  ])('knows a lost connection in the words of the service: %s', async (text) => {
    const { retry } = setup()
    await play(retry, [START, TEXT])
    expect(await retry.retryAfter(text, true, [])).toBe(true)
  })

  it.each(['content policy violation', 'context_length_exceeded', 'invalid api key'])('leaves %s alone', async (text) => {
    const { retry } = setup()
    await play(retry, [START, TEXT])
    expect(await retry.retryAfter(text, true, [])).toBe(false)
  })

  it('asks again when a gateway in front of the model fails, sharing the two tries of the turn', async () => {
    const { retry, emitNotice } = setup()
    const busy = (status: number, code?: string) =>
      retry.retryGatewayError(new ModelFabricInProcessError('x', status, 'gm', code))
    expect(await busy(400)).toBe(false)
    expect(await busy(401)).toBe(false)
    expect(await busy(429)).toBe(false)
    expect(await busy(502, 'upstream_html_response')).toBe(false)
    expect(await retry.retryGatewayError(new Error('HTTP 502'))).toBe(false)
    expect(await busy(502)).toBe(true)
    expect(emitNotice).toHaveBeenCalledWith(expect.stringContaining('HTTP 502'))
    await play(retry, [])
    expect(await retry.retryAfter(reset, true, [])).toBe(true)
    expect(await busy(504)).toBe(false)
  })

  it('retries synthetic network failures with the dropped-connection notice and never retries missing keys', async () => {
    const { retry, emitNotice } = setup()
    const synthetic = (status: number, code: string, message = 'local error') =>
      retry.retryGatewayError(new ModelFabricInProcessError(message, status, 'gm', code))

    expect(await synthetic(502, 'no_active_keys', 'Provider "gm" has no active API keys configured.')).toBe(false)
    expect(await synthetic(503, 'no_active_keys', 'Provider "gm" has no active API keys.')).toBe(false)
    expect(await synthetic(503, 'provider_unavailable', 'Provider "gm" is disabled.')).toBe(false)
    expect(await synthetic(503, 'service_closed', 'Model Routing Center service is closed.')).toBe(false)
    expect(emitNotice).not.toHaveBeenCalled()

    expect(await synthetic(502, 'upstream_timeout', 'Upstream connection timed out after 30000ms.')).toBe(true)
    expect(emitNotice).toHaveBeenLastCalledWith(
      'Model connection dropped before a reply arrived; trying again (1/2).'
    )

    // Genuine upstream 503 (no synthetic code) keeps the service-busy notice and shares the two-try cap.
    expect(await retry.retryGatewayError(new ModelFabricInProcessError('Service Unavailable', 503, 'gm'))).toBe(true)
    expect(emitNotice).toHaveBeenLastCalledWith('The model service is busy (HTTP 503); trying again (2/2).')
    expect(await synthetic(502, 'upstream_network_error', 'getaddrinfo ENOTFOUND api.example.com')).toBe(false)
  })

  it('leaves other errors, the last iteration, and stopped turns alone', async () => {
    expect(await setup().retry.retryAfter(new Error('401 bad key'), true, [])).toBe(false)
    expect(await setup().retry.retryAfter(reset, false, [])).toBe(false)
    const stopped = new AbortController()
    stopped.abort()
    expect(await setup(stopped.signal).retry.retryAfter(reset, true, [])).toBe(false)
  })
})
