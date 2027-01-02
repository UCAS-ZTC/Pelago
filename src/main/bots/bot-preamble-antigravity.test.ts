import { expect, it } from 'vitest'
import { botRulesSections } from './bot-preamble'

it('tells only an Antigravity employee what its restart message means', () => {
  expect(botRulesSections('antigravity').rules).toContain('background tasks were stopped')
  for (const agent of ['claude', 'codex', 'pelago-direct'] as const) {
    expect(botRulesSections(agent).rules).not.toContain('background tasks were stopped')
  }
})

it('names one way for each kind of work, in the words of the engine and for the place in the company', () => {
  const line = (agent: 'pelago-direct' | 'antigravity', tier: 'flat' | 'chief' | 'member') =>
    botRulesSections(agent, false, tier).rules.split('\n').find((rule) => rule.startsWith('- One way for each kind of work'))
  expect(line('pelago-direct', 'chief')).toContain('`delegation_dispatch`')
  expect(line('antigravity', 'chief')).toMatch(/bot dispatch`.*orchestration send --to bot:<name> --type question\|handoff`.*automation.*event rule.*workflow/)
  expect(line('antigravity', 'member')).not.toContain('bot dispatch')
  // Without a company there is nobody to hand work down to, and items are where the owner decides.
  expect(line('antigravity', 'flat')).toBeUndefined()
})
