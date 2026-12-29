import { expect, it } from 'vitest'
import { botRulesSections } from './bot-preamble'

it('tells only an Antigravity employee what its restart message means', () => {
  expect(botRulesSections('antigravity').rules).toContain('background tasks were stopped')
  for (const agent of ['claude', 'codex', 'pelago-direct'] as const) {
    expect(botRulesSections(agent).rules).not.toContain('background tasks were stopped')
  }
})
