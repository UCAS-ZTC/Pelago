import { describe, expect, it } from 'vitest'
import { newBotRecord } from './bot-new-record'

describe('newBotRecord', () => {
  it('defaults omitted agent to pelago-direct and preserves explicit agents', () => {
    const fallback = newBotRecord({ name: 'Ops Assistant' }, 1_700_000_000_000)
    expect(fallback.agent).toBe('pelago-direct')

    const explicit = newBotRecord({ name: 'Coder', agent: 'codex' }, 1_700_000_000_000)
    expect(explicit.agent).toBe('codex')
  })
})
