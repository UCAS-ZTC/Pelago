// Regression test for D068:
// Non-owner messages (external connectors, automation runs, askers, memory sources, non-own devices)
// must never dismiss an employee's open Look-around suggestions.
import { describe, expect, it } from 'vitest'
import { EMPTY_BOT_LOOK, type BotLookState } from './bot-look-around-state'
import { dismissForgottenSuggestions } from './bot-suggestion-forget'

function makeStoreWithSuggestion(): {
  store: {
    update: <T>(botId: string, fn: (s: BotLookState) => { state: BotLookState; result: T }) => T
  }
  getStatus: () => string | undefined
} {
  let state: BotLookState = {
    ...EMPTY_BOT_LOOK,
    suggestions: [
      {
        id: 'sug-1',
        runSessionId: 'look-run-1',
        title: 'Migrate billing webhook retries',
        why: 'Billing webhook retries failed twice last night',
        ask: 'Migrate billing webhook retries to durable queue',
        status: 'open',
        createdAt: 1_000
      }
    ]
  }
  return {
    store: {
      update: (_botId, fn) => {
        const next = fn(state)
        state = next.state
        return next.result
      }
    },
    getStatus: () => state.suggestions[0]?.status
  }
}

describe('dismissForgottenSuggestions enforces strict owner-only messages (D068)', () => {
  it('ignores connector, automation-run, asker, and non-own-device messages but honors direct owner messages', () => {
    const forgetBlocks = [{ type: 'text' as const, text: 'Forget migrating billing webhook retries' }]

    for (const nonOwnerMsg of [
      { role: 'user' as const, origin: 'connector' as const, blocks: forgetBlocks },
      { role: 'user' as const, origin: 'bot-created' as const, blocks: forgetBlocks },
      { role: 'user' as const, automationRun: { automationId: 'a1', runId: 'r1' }, blocks: forgetBlocks },
      { role: 'user' as const, asker: { kind: 'bot', name: 'OtherBot' }, blocks: forgetBlocks },
      { role: 'user' as const, memorySource: 'tidy-up', blocks: forgetBlocks },
      { role: 'user' as const, typedBy: { by: 'device' as const, own: false }, blocks: forgetBlocks }
    ]) {
      const { store, getStatus } = makeStoreWithSuggestion()
      dismissForgottenSuggestions(store, 'bot-1', nonOwnerMsg as never, 2_000)
      expect(getStatus()).toBe('open')
    }

    const { store, getStatus } = makeStoreWithSuggestion()
    dismissForgottenSuggestions(store, 'bot-1', { role: 'user', blocks: forgetBlocks }, 2_000)
    expect(getStatus()).toBe('dismissed')
  })
})
