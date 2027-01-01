// Bot rules promise a later turn after background work only to agents checked to start one.
import { describe, expect, it } from 'vitest'
import { botRulesSections } from './bot-preamble'

const LATER_TURN =
  'If background work you started finishes after this turn, Pelago starts a later turn to report it.'

describe('bot rules on a later turn after background work', () => {
  it('state it for a known agent and say nothing about it for an unproven agent', () => {
    for (const agent of ['claude', 'antigravity', 'codex', 'pelago-direct'] as const) {
      expect(botRulesSections(agent).rules).toContain(LATER_TURN)
    }
    for (const agent of ['cursor'] as const) {
      const { rules } = botRulesSections(agent)
      expect(rules).not.toContain('background work you started')
      expect(rules).not.toContain('started on its own')
    }
  })
})
