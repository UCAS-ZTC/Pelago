import { expect, it } from 'vitest'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import { composeAndUpgradeHandoffResult } from './pelago-handoff-checkpoint-hook'

it('tells a model that takes a chat over what the chat runs on now', async () => {
  const handOver = (record?: Partial<AgentSessionRecord>) =>
    composeAndUpgradeHandoffResult(
      {
        isDelta: false,
        fromProvider: 'antigravity',
        defaultPreamble: 'BEFORE',
        defaultCloser: 'AFTER',
        excerpt: 'assistant: I run on Antigravity.',
        messageCount: 1,
        items: []
      },
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these fields are read.
      record as AgentSessionRecord | undefined
    )
  const direct = await handOver({
    provider: 'pelago-direct',
    modelFabric: { providerId: 'ztc-fuse', modelId: 'group/gm' }
  })
  expect(direct?.text).toMatch(/^\[Pelago: from here on you run on Pelago Direct, model group\/gm\./)
  expect(direct?.text).toContain('assistant: I run on Antigravity.')
  expect(direct?.chars).toBe(direct?.text.length)
  expect((await handOver({ provider: 'antigravity' }))?.text).toContain('you run on Antigravity.')
  expect((await handOver())?.text.startsWith('BEFORE')).toBe(true)
})
