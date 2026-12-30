// A stop the host sends on its own account must be one the chat takes. Until 0.2.22 its operation id had no valid form:
// every stop for a limit, and every "Stop all", was refused without a word and the employee went on.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { structuredAgentSessionPayloadFingerprint } from '../../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import { stopStructuredSessionAsHost } from './structured-agent-session-host-stop'

type Host = Parameters<typeof stopStructuredSessionAsHost>[0]

function hostAnswering(answer: () => Promise<unknown>, known = true) {
  const cancel = vi.fn((_caller: unknown, _params: { envelope: Record<string, unknown> }) => answer())
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the stop reads only the record's fence
  const host = {
    cancel,
    deps: { store: { getRecord: () => (known ? { lease: { runtimeFence: 7 } } : null) } }
  } as unknown as Host
  return { host, cancel }
}

describe('stopping a chat as the host', () => {
  afterEach(() => vi.restoreAllMocks())

  it('sends an operation id and a fingerprint the host accepts', async () => {
    const { host, cancel } = hostAnswering(async () => ({ ok: true, value: { cancelled: true } }))
    expect(await stopStructuredSessionAsHost(host, 'chat-1', 'pelago-emergency-stop')).toBe(true)
    const { envelope } = cancel.mock.calls[0]![1]
    expect(envelope.clientOperationId).toMatch(/^\d{13}-[0-9a-f]{32}$/)
    expect(envelope).toMatchObject({
      sessionId: 'chat-1',
      expectedRuntimeFence: 7,
      payloadFingerprint: structuredAgentSessionPayloadFingerprint({
        method: 'agentSession.cancel',
        sessionId: 'chat-1',
        fields: {}
      })
    })
  })

  it.each([
    ['refuses', async () => ({ ok: false, refusal: { code: 'operation_id_invalid' } })],
    ['throws', () => Promise.reject(new Error('closed'))]
  ])('says so when the chat %s', async (_how, answer) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { host } = hostAnswering(answer)
    expect(await stopStructuredSessionAsHost(host, 'chat-1', 'pelago-emergency-stop')).toBe(false)
    expect(warn).toHaveBeenCalled()
  })

  it('has nothing to stop in a chat that is gone', async () => {
    const { host, cancel } = hostAnswering(async () => ({ ok: true }), false)
    expect(await stopStructuredSessionAsHost(host, 'chat-1', 'pelago-emergency-stop')).toBe(false)
    expect(cancel).not.toHaveBeenCalled()
  })
})
