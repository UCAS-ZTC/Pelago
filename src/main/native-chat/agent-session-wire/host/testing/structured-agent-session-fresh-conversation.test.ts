// At a natural end a chat on a program that keeps its own thread goes on in a fresh one, from overviews. Through the
// real host, journal and record store; the program is played. What the owner sees stays one chat.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../../../shared/agent-session/journal/agent-session-journal-types'
import { AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION } from '../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch'
import { listStructuredProviderSessionOwnership } from '../structured-provider-session-ownership'
import {
  registerPelagoFreshStartJudge,
  registerPelagoHistoryFolder
} from '../../operations/pelago-handoff-folded-history'
import { HOST_TEST_NOW, HOST_TEST_SESSION as SESSION, HOST_TEST_THREAD as THREAD, hostTestOperationId } from './structured-agent-session-host-test-data.test-fixture'
import {
  createQueuedMessageTestRig,
  QUEUED_RIG_CALLER,
  type QueuedMessageTestRig
} from './structured-agent-session-queued-message-rig.test-fixture'
import { eventually } from './structured-agent-session-queued-message-rig-provider.test-fixture'

const PAST = '[the chat so far, folded]'
let rig: QueuedMessageTestRig
const judge = vi.fn(async () => true)

beforeEach(() => {
  judge.mockReset().mockResolvedValue(true)
  registerPelagoFreshStartJudge(judge)
  registerPelagoHistoryFolder(async () => ({ text: PAST, throughSequence: 1_000 }))
})
afterEach(async () => {
  registerPelagoFreshStartJudge(null)
  registerPelagoHistoryFolder(null)
  await rig.dispose()
})

const record = () => rig.store.getRecord(SESSION)!
const head = (): string | undefined => record().providerHandleChain.at(-1)?.handle.nativeId
const texts = (): string[] =>
  rig.dispatch.mock.calls.map(([{ body }]) =>
    body.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('\n')
  )

/** One message, taken, answered and its turn ended as `outcome` says. */
async function say(text: string, turn: string, outcome: 'success' | 'failure' = 'success'): Promise<string> {
  const sends = rig.dispatch.mock.calls.length + 1
  const { id, result } = rig.send(text, undefined, { fence: record().lease.runtimeFence })
  await result
  await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(sends))
  await rig.settleAccepted(id, turn)
  rig.providerEvents().appendItem(
    { provider: 'codex', threadId: head()!, turnId: `turn-${turn}`, ordinal: 9 },
    { kind: 'turn', turnId: `turn-${turn}`, state: 'completed', outcome, completedAt: HOST_TEST_NOW },
    { turnScope: AGENT_JOURNAL_THREAD_SCOPE }
  )
  await rig.host.flushStreamedEvents(SESSION)
  await eventually(() =>
    expect(rig.host.collaboratorsForTests().conversationDelivery.loop.isRunning(SESSION)).toBe(false)
  )
  return id
}
const rows = async () => {
  const page = await rig.host.history({ sessionId: SESSION, direction: 'tail' })
  if (!page.ok) {
    throw new Error('history refused')
  }
  return page.page.items
}

describe('a fresh conversation of the same program', () => {
  it('begins with the next message, carries the folded past once, and leaves one chat with both threads', async () => {
    rig = await createQueuedMessageTestRig({ restartable: true })
    judge.mockResolvedValue(false)
    await say('first order', 'one')
    // Before the first message there is nothing to leave behind.
    expect(judge).not.toHaveBeenCalled()
    judge.mockResolvedValueOnce(true)
    await say('second order', 'two')
    expect(head()).not.toBe(THREAD)
    expect(texts()[1]).toContain('this chat goes on here in a fresh conversation')
    expect(texts()[1]).toContain(PAST)
    expect(texts()[1]).toContain('second order')
    expect(record().providerHandoff).toBeUndefined()
    expect(record().leftProviderThreads).toMatchObject([{ provider: 'codex' }])

    const thread = head()
    await say('third order', 'three')
    expect(texts()[2]).toBe('third order')
    expect(head()).toBe(thread)

    const items = await rows()
    expect(items.flatMap(({ body }) => (body.kind === 'message' ? body.blocks : []))).toHaveLength(3)
    expect(
      items.some(({ body }) => body.kind === 'status' && body.presentation === AGENT_SESSION_HARNESS_SWITCHED_PRESENTATION)
    ).toBe(false)
    const owned = listStructuredProviderSessionOwnership([rig.store.getConversation(SESSION)!])
    expect(owned.map(({ providerSessionId, role }) => [providerSessionId, role])).toEqual([
      [THREAD, 'earlier'],
      [thread, 'head']
    ])

    await rig.crashRestartHostFromDisk()
    expect(head()).toBe(thread)
    expect(record().leftProviderThreads).toMatchObject([{ provider: 'codex' }])
  })

  it('is not even thought of while a turn runs, another message waits, or the record is unclear', async () => {
    rig = await createQueuedMessageTestRig({ restartable: true })
    const first = await rig.workingSend()
    await rig.send('follow-up', 'queue-if-active').result
    await rig.send('and one more', 'queue-if-active').result
    expect(judge).not.toHaveBeenCalled()
    await rig.settleAccepted(first, 'one')
    await eventually(() => expect(rig.dispatch).toHaveBeenCalledTimes(2))
    expect(judge).not.toHaveBeenCalled()
    expect(head()).toBe(THREAD)
  })

  it('goes back to the thread it left when the program could not begin a new one', async () => {
    rig = await createQueuedMessageTestRig({ restartable: true })
    judge.mockResolvedValue(false)
    await say('first order', 'one')
    judge.mockResolvedValueOnce(true)
    rig.failNextStart(new Error('the program did not start'))
    await rig.send('second order', undefined, { fence: record().lease.runtimeFence }).result
    await eventually(() => expect(record().providerHandoff?.mode).toBe('folded'))
    await eventually(() =>
      expect(rig.host.collaboratorsForTests().conversationDelivery.loop.isRunning(SESSION)).toBe(false)
    )
    expect(record().providerHandleChain).toEqual([])
    await say('third order', 'three')
    expect(head()).toBe(THREAD)
    expect(record().leftProviderThreads).toBeUndefined()
    expect(record().providerHandoff).toBeUndefined()
    expect(texts().at(-1)).not.toContain(PAST)
  })

  it('waits while the last turn did not end well: only its own thread can take it up', async () => {
    rig = await createQueuedMessageTestRig({ restartable: true })
    await say('first order', 'one', 'failure')
    await say('go on', 'two')
    expect(judge).not.toHaveBeenCalled()
    expect(head()).toBe(THREAD)
    await say('another order', 'three')
    expect(judge).toHaveBeenCalledTimes(1)
    expect(head()).not.toBe(THREAD)
  })

  it('stays in its thread when the judge fails', async () => {
    rig = await createQueuedMessageTestRig({ restartable: true })
    judge.mockRejectedValue(new Error('no answer'))
    await say('first order', 'one')
    await say('second order', 'two')
    expect(head()).toBe(THREAD)
    expect(texts()).toEqual(['first order', 'second order'])
  })
})

describe('editing an earlier message after a fresh start', () => {
  const rewind = async (itemId: string) => {
    const cursor = await rig.host.collaboratorsForTests().sessions.get(SESSION)!.journal.reads.cursor()
    const fields = { itemId, expectedEpoch: cursor.epoch }
    return rig.host.rewind(QUEUED_RIG_CALLER, {
      envelope: {
        ...rig.envelope(fields, 'agentSession.rewind', hostTestOperationId()),
        expectedRuntimeFence: record().lease.runtimeFence
      },
      ...fields
    })
  }
  const messages = async (): Promise<string[]> =>
    (await rows()).flatMap(({ itemId, body }) => (body.kind === 'message' && body.role === 'user' ? [itemId] : []))

  it('is refused for a message of the thread that was left, as after every change of the program', async () => {
    rig = await createQueuedMessageTestRig({ restartable: true, rewind: async () => ({ ok: true }) })
    judge.mockResolvedValue(false)
    await say('first order', 'one')
    judge.mockResolvedValueOnce(true)
    await say('second order', 'two')
    expect(await rewind((await messages())[0]!)).toMatchObject({
      ok: false,
      refusal: { details: { rewindReason: 'invalid-target' } }
    })
  })

  it('gives the past along again when the first message of the fresh thread is taken back', async () => {
    rig = await createQueuedMessageTestRig({ restartable: true, rewind: async () => ({ ok: true }) })
    judge.mockResolvedValue(false)
    await say('first order', 'one')
    judge.mockResolvedValueOnce(true)
    await say('second order', 'two')
    expect(await rewind((await messages())[1]!)).toMatchObject({ ok: true })
    expect(await messages()).toHaveLength(1)
    await say('second order, better', 'three')
    expect(texts().at(-1)).toContain(PAST)
    expect(texts().at(-1)).toContain('second order, better')
  })
})
