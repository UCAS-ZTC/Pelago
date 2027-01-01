// The home page showed 88 waiting results while 330 were waiting, and never the oldest ones: the window counted what
// happened to be among the newest 100 tasks.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EMPLOYEE_ANSWER_MS } from '../../../shared/ztc-bots/pelago-owner-attention'
import { PELAGO_OWNER_WAITING_METHODS } from '../../runtime/rpc/methods/pelago-owner-waiting-methods'
import { MAX_OWNER_PROPOSALS } from '../../../shared/ztc-bots/pelago-owner-waiting-contract'
import type { PelagoOrgRemote } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'
import { createPelagoTaskReads } from './pelago-task-reads'

const NOW = 10 * EMPLOYEE_ANSWER_MS
let store: PelagoOrgStore

beforeEach(() => {
  store = PelagoOrgStore.open(':memory:')
})
afterEach(() => store.dispose())

function waiting(
  title: string,
  at: number,
  status: 'submitted' | 'failed' | 'escalated' | 'stalled' | 'in_progress' = 'submitted',
  extra: { issuerBotId?: string; summary?: string } = {}
): string {
  const { delegationId } = store.createDelegation(
    { issuerBotId: extra.issuerBotId ?? null, assigneeBotId: 'ada', title, body: 'x' },
    at
  )
  store.updateDelegation(delegationId, { status, summary: extra.summary ?? 'Done.' }, at)
  return delegationId
}

const read = (options: Partial<Parameters<PelagoOrgStore['readOwnerWaiting']>[0]> = {}) =>
  store.readOwnerWaiting({ now: NOW, stuckLimit: 30, resultLimit: 30, ...options })

describe('tasks waiting for the owner', () => {
  it('counts all 330 results and pages them newest first, down to the oldest', () => {
    for (let index = 0; index < 330; index += 1) {
      waiting(`Result ${index}`, 1_000 + index)
    }
    waiting('Still working', 5_000, 'in_progress')
    const first = read()
    expect(first.resultCount).toBe(330)
    expect(first.results).toHaveLength(30)
    expect(first.results[0]?.title).toBe('Result 329')
    const all = read({ resultLimit: 330 })
    expect(all.results.map((task) => task.title)).toEqual(
      Array.from({ length: 330 }, (_, index) => `Result ${329 - index}`)
    )
  })

  it('puts trouble in its own list, longest waiting first', () => {
    waiting('Second', 2_000, 'stalled')
    waiting('First', 1_000, 'failed')
    waiting('Third', 3_000, 'escalated')
    const page = read({ stuckLimit: 2 })
    expect(page.stuckCount).toBe(3)
    expect(page.stuck.map((task) => task.title)).toEqual(['First', 'Second'])
    expect(page.resultCount).toBe(0)
  })

  it('leaves an employee time to check a result, and says when the owner is asked', () => {
    waiting('Checked by a colleague', NOW - 1_000, 'submitted', { issuerBotId: 'lead' })
    expect(read()).toMatchObject({ resultCount: 0, nextAt: NOW - 1_000 + EMPLOYEE_ANSWER_MS })
    expect(read({ now: NOW - 1_000 + EMPLOYEE_ANSWER_MS }).resultCount).toBe(1)
  })

  it('does not count what was marked as read, put off, or only says that all is quiet', () => {
    const settled = waiting('Read', 1_000)
    const settledTrouble = waiting('Read, then failed', 1_000, 'failed')
    const later = waiting('Later', 1_000)
    waiting('Patrol', 1_000, 'submitted', { summary: 'HEARTBEAT_OK' })
    waiting('Open', 1_000)
    const page = read({
      settledIds: [settled, settledTrouble],
      snoozed: [{ id: later, until: NOW + 5 }]
    })
    expect(page.results.map((task) => task.title)).toEqual(['Open'])
    expect(page.stuckCount).toBe(1)
    expect(page.quiet.map((task) => task.title)).toEqual(['Patrol'])
    expect(page.nextAt).toBe(NOW + 5)
  })

  it('hands every waiting approval to the window, not only the newest 200', () => {
    for (let index = 0; index < 230; index += 1) {
      store.createProposal(
        {
          actorBotId: 'ada',
          actorBotName: 'Ada',
          action: 'bot.configure',
          targetId: 'ada',
          summary: `Request ${index}`,
          payloadJson: '{}'
        },
        1_000 + index
      )
    }
    expect(store.listOwnerProposals(MAX_OWNER_PROPOSALS)).toHaveLength(230)
  })

  it('tells how the asked tasks stand, however old they are', () => {
    const old = waiting('Old', 1)
    store.updateDelegation(old, { status: 'canceled' }, 2)
    for (let index = 0; index < 150; index += 1) {
      waiting(`Newer ${index}`, 1_000 + index)
    }
    expect(store.readDelegationStates([old, 'D-unknown', old])).toEqual([
      { delegationId: old, status: 'canceled' }
    ])
  })
})

describe('what the window may ask', () => {
  const method = (name: string) => {
    const found = PELAGO_OWNER_WAITING_METHODS.find((entry) => entry.name === name)
    if (!found) {
      throw new Error(`no method ${name}`)
    }
    return found as unknown as {
      handler: (params: unknown, context: unknown) => Promise<Record<string, unknown>>
    }
  }
  const context = (more: Record<string, unknown> = {}) => ({
    caller: { kind: 'desktop' },
    runtime: {
      bots: { list: () => [] },
      pelagoOrg: {
        taskReads: createPelagoTaskReads(
          async () => true,
          () => store as unknown as PelagoOrgRemote
        )
      }
    },
    ...more
  })

  it('answers the owner from the real tables', async () => {
    const id = waiting('Poster', 1_000)
    const page = await method('bots.org.ownerWaiting').handler(
      { stuckLimit: 5, resultLimit: 5 },
      context()
    )
    expect(page.resultCount).toBe(1)
    expect(
      await method('bots.delegation.states').handler({ ids: [id] }, context())
    ).toEqual({ states: [{ delegationId: id, status: 'submitted' }] })
    expect(
      await method('bots.delegation.get').handler({ delegationId: id }, context())
    ).toMatchObject({ delegation: { title: 'Poster' } })
  })

  it('refuses a plugin, a paired browser and a caller nobody knows', async () => {
    const params = { ids: ['D-1'] }
    await expect(
      method('bots.delegation.states').handler(params, context({ plugin: { id: 'p' } }))
    ).rejects.toThrow(/Only the owner/)
    await expect(
      method('bots.delegation.states').handler(
        params,
        context({
          caller: { kind: 'paired-device', deviceId: 'b' },
          pairedDeviceId: 'b',
          callerScope: { kind: 'runtime-paired', grants: [], browser: true }
        })
      )
    ).rejects.toThrow(/Only the owner/)
    await expect(
      method('bots.delegation.states').handler(params, context({ caller: undefined }))
    ).rejects.toThrow(/Only the owner/)
    await expect(
      method('bots.delegation.tallies').handler(undefined, context({ plugin: { id: 'p' } }))
    ).rejects.toThrow(/Only the owner/)
  })
})
