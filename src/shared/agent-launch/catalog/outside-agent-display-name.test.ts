import { describe, expect, it } from 'vitest'
import { outsideAgentDisplayName } from './tui-agent-display-names'

describe('the program an employee runs on', () => {
  it('is named only when it is not Pelago itself', () => {
    expect(outsideAgentDisplayName('pelago-direct')).toBeNull()
    expect(outsideAgentDisplayName('codex')).toBe('Codex')
    expect(outsideAgentDisplayName('something-new')).toBe('something-new')
  })
})
