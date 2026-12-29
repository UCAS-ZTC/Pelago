// Regression fence: an employee passes a yes on only when the owner really gave one, to this plan, after they saw
// it, in the turn that runs now (see postmortem 20261228-turn-trust-read-from-previous-turn).
import { beforeEach, describe, expect, it } from 'vitest'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import { workflowDraftRowId } from './pelago-workflow-chat-rows'
import { isPlainAnswer, ownerAnswerIn } from './pelago-workflow-owner-answer'

type Row = { itemId: string; sequence: number; body: Record<string, unknown> }
let items: Row[]
let submissions: Record<string, unknown>[]
let cards: Map<string, Record<string, unknown>>
let sequence: number

const reads = {
  operationWindow: async () => ({ snapshot: { items: [...items], submissions }, complete: true }),
  item: async (itemId: string) => items.find((item) => item.itemId === itemId) ?? null,
  queue: async ({ messageId }: { messageId: string }) => ({ kind: 'get', card: cards.get(messageId) ?? null })
} as never

function add(itemId: string, body: Record<string, unknown>): number {
  sequence += 1
  items.push({ itemId, sequence, body, revision: 1, observedAt: sequence } as Row)
  return sequence
}
function say(id: string, text: string, more: Record<string, unknown> = {}, send: Record<string, unknown> = {}) {
  const itemId = agentJournalSubmissionKey(id)
  add(itemId, { kind: 'message', role: 'user', blocks: [{ type: 'text', text }], ...more })
  submissions.push({
    clientMessageId: id,
    providerItemId: null,
    dispatchState: 'accepted',
    submittedSequence: sequence,
    origin: 'client',
    resolvedAt: 1,
    ...send
  })
  return itemId
}
const turn = (id: string, userItemId: string, state = 'running') =>
  add(id, { kind: 'turn', turnId: id, state, userItemId, startedAt: 1 })
const end = (id: string) => {
  const row = items.find((item) => item.itemId === id)!
  row.body = { ...row.body, state: 'completed' }
}
const plan = { pipelineId: 'pipe_1', revision: 1 }
const show = (revision = 1) =>
  add(agentJournalSubmissionKey(workflowDraftRowId('pipe_1', revision)), { kind: 'status', text: 'plan' })
const answer = (revision = 1) => ownerAnswerIn(reads, { ...plan, revision })

describe('the owner answers a waiting plan', () => {
  beforeEach(() => {
    items = []
    submissions = []
    cards = new Map()
    sequence = 0
    turn('t1', say('m1', 'every weekday at 9 ...'))
    show()
  })

  it('counts a message they wrote after seeing it', async () => {
    end('t1')
    turn('t2', say('m2', 'ok, switch it on'))
    expect(await answer()).toEqual({ text: 'ok, switch it on' })
  })

  it('does not count the turn that made the plan, nor a word thrown into it', async () => {
    expect(await answer()).toBeNull()
    add(agentJournalSubmissionKey('m1b'), {
      kind: 'message',
      role: 'user',
      blocks: [{ type: 'text', text: 'ok' }]
    })
    items.at(-1)!.body = { ...items.at(-1)!.body }
    Object.assign(items.at(-1)!, { turnScope: { kind: 'turn', turnItemId: 't1' } })
    expect(await answer()).toBeNull()
  })

  it.each([
    ['an event', { origin: 'connector' }, {}],
    ['a schedule', { memorySource: 'Automation "Morning"', automationRun: { id: 'a' } }, {}],
    ['a task from a manager', { memorySource: 'Delegation dispatch' }, { source: { kind: 'user' } }],
    ['a step of a workflow', { memorySource: 'SOP Pipeline "X"' }, { source: { kind: 'user' } }],
    ['another agent', { from: { kind: 'agent', senders: [] } }, {}],
    ['a program using the owner\u2019s command line', { typedBy: { by: 'agent' } }, {}],
    ['Pelago going on after a restart', {}, { origin: 'host' }]
  ])('does not count %s', async (_name, body, send) => {
    end('t1')
    turn('t2', say('m2', 'ok', body, send))
    expect(await answer()).toBeNull()
  })

  it('does not read an ended turn as the one that runs', async () => {
    end('t1')
    turn('t2', say('m2', 'what does it cost?'))
    end('t2')
    // A new turn runs, but its row is not saved yet.
    expect(await answer()).toBeNull()
  })

  it('does not take a yes to an earlier revision for the next one', async () => {
    end('t1')
    turn('t2', say('m2', 'ok'))
    show(2)
    expect(await answer(2)).toBeNull()
    end('t2')
    turn('t3', say('m3', 'now it is right, ok'))
    expect(await answer(2)).toEqual({ text: 'now it is right, ok' })
  })

  it('counts a queued message from when it was written', async () => {
    const before = { queuedMessageId: 'q1', origin: 'host' }
    cards.set('q1', { queuedAt: { epoch: 'e', sequence: 2 }, body: {} })
    end('t1')
    turn('t2', say('m2', 'and also mail it', {}, before))
    expect(await answer()).toBeNull()

    cards.set('q2', { queuedAt: { epoch: 'e', sequence: 4 }, body: {} })
    end('t2')
    turn('t3', say('m3', 'ok', {}, { queuedMessageId: 'q2', origin: 'host' }))
    expect(await answer()).toEqual({ text: 'ok' })
  })
})

describe('a plain yes', () => {
  it.each(['可以', '好的，启用吧', '确认', '没问题', 'ok', 'Yes, go ahead', '同意', '可以，就這樣'])('%s', (text) => {
    expect(isPlainAnswer({ text }, 'confirm')).toBe(true)
  })
  it.each(['不要了', '先别启用', '可以，但是改成 10 点', '要多少钱？', 'yes but change the time', 'do not', '嗯嗯', 'try it first, ok', '先试跑一次'])(
    'not: %s',
    (text) => {
      expect(isPlainAnswer({ text }, 'confirm')).toBe(false)
    }
  )
  it.each(['可以，启用后马上跑一次。', '确认启用，然后试一下', 'yes, enable it and run it once'])(
    'takes "%s" for a yes to the plan, not to a trial alone',
    (text) => {
      expect(isPlainAnswer({ text }, 'confirm')).toBe(true)
    }
  )
  it.each(['先试一下再启用', '可以，先跑一次再确认', 'ok, run it first and then enable it'])('waits for more after: %s', (text) => {
    expect(isPlainAnswer({ text }, 'confirm')).toBe(false)
  })
  it('takes "try it" for a trial only', () => {
    expect(isPlainAnswer({ text: '先试跑一次' }, 'trial')).toBe(true)
    expect(isPlainAnswer({ text: 'try it first' }, 'trial')).toBe(true)
  })
})
