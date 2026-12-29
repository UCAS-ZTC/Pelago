import { afterEach, describe, expect, it, vi } from 'vitest'

const call = vi.hoisted(() => vi.fn())
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', () => ({ callRuntimeRpc: call }))

import { activateStructuredAgentSessionTabOnOwner } from './structured-agent-session-tab-activation'

afterEach(() => vi.restoreAllMocks())

describe('telling the host which chat is open', () => {
  it('notes a refusal instead of leaving an unhandled error', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const refusal = new Error('tab_not_found')
    call.mockRejectedValue(refusal)

    activateStructuredAgentSessionTabOnOwner('folder:1', 'session-1', { kind: 'local' })
    await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce())

    expect(call).toHaveBeenCalledWith(
      { kind: 'local' },
      'session.tabs.activate',
      expect.objectContaining({ tabId: 'agent-session:session-1' })
    )
    expect(warn.mock.calls[0]).toContain(refusal)
  })
})
