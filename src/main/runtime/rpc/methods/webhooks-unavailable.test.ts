// Tests for Finding #8: friendly actionable Local-First explanation replacing raw `webhooks_unavailable` while preserving RPC error code.
import { describe, expect, it } from 'vitest'
import type { RpcContext } from '../core'
import { mapDispatcherError } from '../responses/dispatcher-error-response'
import {
  WEBHOOK_METHODS,
  WEBHOOKS_UNAVAILABLE_MESSAGE,
  WebhooksUnavailableError
} from './webhooks'

describe('Finding #8: friendly Local-First webhooks_unavailable error', () => {
  const listMethod = WEBHOOK_METHODS.find((m) => m.name === 'webhooks.list')!

  it('throws WebhooksUnavailableError with code webhooks_unavailable and actionable guidance when webhooks service is absent', async () => {
    const context = {
      caller: { kind: 'local-cli' },
      runtime: {
        getWebhooks: () => null
      }
    } as unknown as RpcContext

    let caught: unknown
    try {
      await listMethod.handler({ botId: 'bot-1' }, context)
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(WebhooksUnavailableError)
    expect((caught as WebhooksUnavailableError).code).toBe('webhooks_unavailable')
    expect((caught as Error).message).toBe(WEBHOOKS_UNAVAILABLE_MESSAGE)
    expect((caught as Error).message).toContain('Local-First')
    expect((caught as Error).message).toContain('Cloud Compatibility')
    expect((caught as Error).message).toContain('pelago event rules list')

    // Verify RPC dispatcher maps it cleanly with preserved code + friendly message
    const mapped = mapDispatcherError(
      { id: 'req-1', authToken: '', method: 'webhooks.list' },
      { runtimeId: 'rt-1' },
      caught
    )
    expect(mapped.ok).toBe(false)
    if (!mapped.ok) {
      expect(mapped.error.code).toBe('webhooks_unavailable')
      expect(mapped.error.message).toContain('Local-First')
      expect(mapped.error.message).toContain('pelago event rules list')
    }
  })
})
