import { expect, it } from 'vitest'
import { NO_STRUCTURED_AGENTS } from '../providers/testing/structured-agent-session-adapter-router.test-fixture'
import {
  structuredAgentSessionImmediatePermission,
  structuredAgentSessionLaunchPermission
} from './structured-agent-session-launch-permission'

const record = {
  sessionId: 'tidy-up-1',
  provider: 'claude' as const,
  permissionMode: 'full-access' as const
}

it('reads the ask a tool-free run launches with, not its chat’s full access (#51965)', async () => {
  const deps = { agents: NO_STRUCTURED_AGENTS, readOnlyRun: (id: string) => id === 'tidy-up-1' }
  await expect(structuredAgentSessionLaunchPermission(deps, record)).resolves.toBe('ask')
  expect(structuredAgentSessionImmediatePermission(deps, record)).toBe('ask')
})

it('keeps an ordinary chat’s full access', async () => {
  const deps = { agents: NO_STRUCTURED_AGENTS, readOnlyRun: () => false }
  await expect(structuredAgentSessionLaunchPermission(deps, record)).resolves.toBe('full-access')
  expect(structuredAgentSessionImmediatePermission(deps, record)).toBe('full-access')
})

it('starts an employee so that it asks, for the company’s rules to answer, whatever its chat chose', () => {
  const read = (provider: string, permissionMode: string, employee: boolean) =>
    structuredAgentSessionImmediatePermission(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only `definition` is read of the agents.
      { agents: { definition: () => ({}) }, answeredByCompanyRules: () => employee } as never,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these three fields are read.
      { sessionId: 'chat-1', provider, permissionMode } as never
    )
  // Codex has no mode of its own for edits: there the asking mode lets it edit its folder.
  for (const [provider, asks] of [
    ['antigravity', 'accept-edits'],
    ['codex', 'ask']
  ] as const) {
    for (const chosen of ['full-access', 'auto', 'own']) {
      expect([provider, chosen, read(provider, chosen, true)]).toEqual([provider, chosen, asks])
    }
    expect(read(provider, 'ask', true)).toBe('ask')
    expect(read(provider, 'full-access', false)).toBe('full-access')
  }
  // Pelago Direct reads the rules itself; Claude's requests are not Pelago's to answer.
  expect(read('pelago-direct', 'full-access', true)).toBe('full-access')
  expect(read('claude', 'full-access', true)).toBe('full-access')
})

it.each(['antigravity', 'codex', 'claude', 'pelago-direct'])(
  'an employee looks around asking, on %s too, so that the first message does not start it anew for ever',
  (provider) => {
    const read = (chosen: string) =>
      structuredAgentSessionImmediatePermission(
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only `definition` is read of the agents.
        { agents: { definition: () => ({}) }, readOnlyRun: () => true, answeredByCompanyRules: () => false } as never,
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these three fields are read.
        { sessionId: 'look-1', provider, permissionMode: chosen } as never
      )
    expect(['ask', 'accept-edits', 'full-access'].map(read)).toEqual(['ask', 'ask', 'ask'])
  }
)
