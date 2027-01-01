// A failure is the owner's only while nobody dealt with it: read back from the real table.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PelagoDelegationStatus } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { stoodBeforeOf } from '../../../shared/ztc-bots/pelago-matter-stop-contract'
import { delegationAsksOwner, EMPLOYEE_ANSWER_MS } from '../../../shared/ztc-bots/pelago-owner-attention'
import { PelagoOrgStore } from './pelago-org-store'

const T = 1_000_000
const LATER = T + 10 * EMPLOYEE_ANSWER_MS
let store: PelagoOrgStore
beforeEach(() => {
  store = PelagoOrgStore.open(':memory:')
})
afterEach(() => store.dispose())

type Given = { by?: string | null; under?: string; batch?: string; chat?: string; title?: string; body?: string }
function give(at: number, { by = 'lead', under, batch, chat = 'chat-lead', title = 'Count the cups', body = 'x' }: Given = {}): string {
  return store.createDelegation(
    {
      issuerBotId: by, issuerSessionId: by ? chat : null, assigneeBotId: 'ada', title, body,
      ...(under ? { parentDelegationId: under } : {}), ...(batch ? { batchId: batch } : {})
    },
    at
  ).delegationId
}
const set = (id: string, status: PelagoDelegationStatus, at: number): void => {
  store.updateDelegation(
    id,
    status === 'stalled' ? { status, stallNotifiedAt: at } : { status, settledAt: at, lastError: 'It broke.' },
    at
  )
}
/** The same answer from Home, from the record alone and from every list. */
function asksOwner(id: string): boolean {
  const { stuck, stuckCount, results } = store.readOwnerWaiting({ now: LATER, stuckLimit: 99, resultLimit: 99 })
  const isOnHome = [...stuck, ...results].some((task) => task.delegationId === id)
  expect(stuck).toHaveLength(stuckCount)
  const listed = store.listDelegations({ limit: 200 }).find((task) => task.delegationId === id)!
  for (const task of [store.getDelegation(id)!, listed]) {
    expect(delegationAsksOwner(task, LATER)).toBe(isOnHome)
  }
  return isOnHome
}

describe.each(['failed', 'escalated', 'stalled'] as const)('a part that is %s', (status) => {
  it('stays the owner\u2019s when nothing happened afterwards', () => {
    const top = give(T, { by: null })
    give(T, { under: top, title: 'Planned before' })
    const part = give(T, { under: top })
    set(part, status, T + 100)
    expect(asksOwner(part)).toBe(true)
  })

  it('is dealt with once its manager gave out other work for the same task', () => {
    const top = give(T, { by: null })
    const part = give(T, { under: top })
    set(part, status, T + 100)
    give(T + 200, { under: top, title: 'Count them again' })
    expect(asksOwner(part)).toBe(false)
    expect(store.getDelegation(part)).toMatchObject({ status, dealtWithAt: T + 200 })
  })
})

describe('what does not deal with a failure', () => {
  it('work of somebody else, for another task, or planned in the same batch', () => {
    const top = give(T, { by: null })
    const other = give(T, { by: null })
    const part = give(T, { under: top, batch: 'b' })
    set(part, 'failed', T + 100)
    give(T + 200, { by: 'chief', under: top, title: 'Else' })
    give(T + 200, { under: other, title: 'Else' })
    give(T + 200, { under: top, batch: 'b', title: 'Next of the batch' })
    expect(asksOwner(part)).toBe(true)
    // The same work once more is an answer, in the same batch too.
    give(T + 300, { under: top, batch: 'b' })
    expect(asksOwner(part)).toBe(false)
  })

  it('the next day of a daily task, or the same words in another chat', () => {
    const part = give(T)
    set(part, 'failed', T + 100)
    give(T + 200, { chat: 'chat-other' })
    give(T + 200, { title: 'Something else' })
    give(T + 101 + EMPLOYEE_ANSWER_MS)
    expect(asksOwner(part)).toBe(true)
  })

  it('a task above it that was handed in before, or that fell over itself', () => {
    const handedIn = give(T, { by: null })
    const a = give(T, { under: handedIn })
    set(handedIn, 'submitted', T + 50)
    set(a, 'failed', T + 100)
    expect(asksOwner(a)).toBe(true)
    const broken = give(T, { by: null })
    const b = give(T, { under: broken })
    set(b, 'failed', T + 100)
    set(broken, 'failed', T + 200)
    expect(asksOwner(b)).toBe(true)
  })

  it('anything, for a task the owner gave: only the owner deals with that one', () => {
    const own = give(T, { by: null })
    set(own, 'escalated', T + 100)
    give(T + 200, { by: null })
    expect(asksOwner(own)).toBe(true)
  })
})

describe('what deals with it besides', () => {
  it('the same work out of the same chat while it was the manager\u2019s to answer, and work that names it', () => {
    const again = give(T)
    set(again, 'failed', T + 100)
    give(T + 200)
    expect(asksOwner(again)).toBe(false)
    const named = give(T, { title: 'Poster' })
    set(named, 'failed', T + 100)
    give(T + 5 * EMPLOYEE_ANSWER_MS, { title: 'Repair', chat: 'chat-other', body: `Finish what ${named} left.` })
    expect(asksOwner(named)).toBe(false)
  })

  it.each(['submitted', 'accepted', 'escalated'] as const)('the task above it being %s since', (status) => {
    const top = give(T, { by: null })
    const part = give(T, { under: top })
    set(part, 'failed', T + 100)
    set(top, status, T + 200)
    expect(asksOwner(part)).toBe(false)
    // It waits once: as the task above it.
    expect(asksOwner(top)).toBe(status !== 'accepted')
  })

  it('a report that was sent back since still told of it', () => {
    const top = give(T, { by: null })
    const part = give(T, { under: top })
    set(part, 'failed', T + 100)
    const history = [{ revision: 0, status: 'submitted', summary: 'One part failed.', feedback: 'Again.', settledAt: T + 200, rejectedAt: T + 300 }]
    store.updateDelegation(top, { status: 'in_progress', settledAt: null, revisionHistoryJson: JSON.stringify(history) }, T + 300)
    expect(asksOwner(part)).toBe(false)
  })

  it('the task above it being given out again, with all below it', () => {
    const root = give(T, { by: null })
    const middle = give(T, { by: 'chief', under: root })
    const part = give(T, { under: middle })
    set(part, 'failed', T + 100)
    set(middle, 'stalled', T + 200)
    expect(asksOwner(part)).toBe(true)
    give(T + 300, { by: 'chief', under: root, title: 'Second try' })
    expect([asksOwner(part), asksOwner(middle)]).toEqual([false, false])
  })
})

describe('the end of a task', () => {
  it('keeps how it stood before, and since when', () => {
    const part = give(T)
    set(part, 'submitted', T + 100)
    store.updateDelegation(part, { status: 'accepted', settledAt: T + 900, resultJson: '{"note":"fine"}' }, T + 900)
    expect(stoodBeforeOf(store.getDelegation(part)!)).toEqual({ status: 'submitted', at: T + 100 })
    expect(JSON.parse(store.getDelegation(part)!.resultJson!)).toMatchObject({ note: 'fine' })
    const running = give(T)
    store.updateDelegation(running, { status: 'canceled', settledAt: T + 900 }, T + 900)
    expect(store.getDelegation(running)!.resultJson).toBeNull()
  })
})
