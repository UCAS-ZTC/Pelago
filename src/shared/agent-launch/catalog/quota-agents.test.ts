import { expect, it } from 'vitest'
import { makeTestBot } from '../../bots/bot.test-fixture'
import { quotaAgents } from './quota-agents'

it('counts the programs employees work with, without any switch in settings', () => {
  const employees = [
    makeTestBot({ id: 'a', agent: 'antigravity' }),
    makeTestBot({ id: 'b', agent: 'antigravity' }),
    makeTestBot({ id: 'c', agent: 'pelago-direct' })
  ]
  expect(quotaAgents(undefined, employees)).toEqual(['antigravity'])
  expect(quotaAgents(['claude'], employees)).toEqual(['claude', 'antigravity'])
  expect(quotaAgents([], [])).toEqual([])
})

it('leaves out employees who are paused or run on a model of the routing center', () => {
  expect(
    quotaAgents(null, [
      makeTestBot({ id: 'a', agent: 'antigravity', paused: true }),
      makeTestBot({ id: 'b', agent: 'codex', modelFabric: { providerId: 'group', modelId: 'gm' } })
    ])
  ).toEqual([])
})
