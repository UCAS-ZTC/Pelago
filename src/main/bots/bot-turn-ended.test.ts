// Regression tests for R3-08: structured failed-turn error resolution instead of raw "Agent pelago-direct failure.".
import { describe, expect, it } from 'vitest'
import type { StructuredAgentSessionRequestFailure } from '../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import { resolveRequestFailureErrorText } from './bot-turn-ended'

function makeFailure(
  overrides: Partial<StructuredAgentSessionRequestFailure> = {}
): StructuredAgentSessionRequestFailure {
  return {
    sessionId: 'bot-group-member-1',
    agent: 'pelago-direct',
    kind: 'turn',
    id: 'turn-1',
    outcome: 'failure',
    read: async () => null,
    ...overrides
  }
}

describe('R3-08 resolveRequestFailureErrorText', () => {
  it('prefers explicit child process death reason when available', async () => {
    const text = await resolveRequestFailureErrorText(
      makeFailure({
        death: {
          fence: 1,
          cause: 'exit',
          rootGone: true,
          reason: 'Process exited with code 1'
        } as StructuredAgentSessionRequestFailure['death']
      })
    )
    expect(text).toBe('Process exited with code 1')
  })

  it('extracts structured pelago-direct diagnostic from journal snapshot instead of raw English fallback', async () => {
    const text = await resolveRequestFailureErrorText(
      makeFailure({
        read: async () => ({
          sessionId: 'bot-group-member-1',
          items: [
            {
              itemId: 'err-1',
              revision: 1,
              sequence: 1,
              observedAt: 1000,
              body: {
                kind: 'status',
                tone: 'error',
                text: 'reasoning_only_empty_response: The model produced only reasoning tokens without a final reply.'
              }
            }
          ],
          submissions: []
        }) as never
      })
    )
    expect(text).toContain('reasoning_only_empty_response:')
    expect(text).not.toContain('Agent pelago-direct failure')
  })

  it('falls back to stable translatable pelago_turn_failed / pelago_turn_interrupted tokens when journal has no status row', async () => {
    const failed = await resolveRequestFailureErrorText(makeFailure({ outcome: 'failure' }))
    expect(failed).toMatch(/^pelago_turn_failed:/)
    expect(failed).not.toContain('Agent pelago-direct failure')

    const interrupted = await resolveRequestFailureErrorText(
      makeFailure({ outcome: 'interruption' })
    )
    expect(interrupted).toMatch(/^pelago_turn_interrupted:/)
    expect(interrupted).not.toContain('Agent pelago-direct interruption')
  })
})
