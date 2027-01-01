// Regression fence: after a turn ran out of quota the owner's message is found in the real journal and goes to the next
// model by itself. The record of the failure holds no message, so the owner was always asked to send it again.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentSessionFailureFact } from '../../../shared/agent-session/failures/agent-session-failure'
import { agentSessionFailureWords } from '../../../shared/agent-session/failures/agent-session-failure-words'
import { markOutsideWords } from '../../../shared/ztc-bots/pelago-outside-words'
import { DELEGATION_DISPATCH_SOURCE, DELEGATION_UPDATE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import {
  clearTurnExternalReadsForTests,
  markTurnReadExternalContent
} from '../../pelago-direct/pelago-direct-turn-external-reads'
import { whyItFailed } from '../pelago-org/pelago-org-host-bot-events'
import { isNonEscalatableErrorText } from './pelago-auto-escalation'
import { CHAT, chatOutOfQuota, TURN } from './pelago-failed-turn.test-fixture'
import { safeRetryOfTurn } from './pelago-failover-retry-read'
import { claimFailoverAutoRetrySlot } from './pelago-quota-failover-retry'

const ORDER = 'Prepare the reading day from D:\\fair.md.'

describe('what goes to the next model when the quota is used up', () => {
  let chat: Awaited<ReturnType<typeof chatOutOfQuota>>
  const retry = () => safeRetryOfTurn(chat.rig.host, CHAT, TURN)

  beforeEach(async () => {
    chat = await chatOutOfQuota()
    clearTurnExternalReadsForTests()
  })
  afterEach(() => chat.rig.dispose())

  it('is the owner\u2019s message, still marked as theirs', async () => {
    await chat.failed(ORDER, undefined, { by: 'host' })
    const failure = await (await chat.rig.host.journalReads(CHAT)).requestFailure('turn', TURN)
    expect(failure.items.map(({ body }) => body.kind)).toEqual(['turn', 'status'])
    expect(await retry()).toEqual({
      promptText: ORDER,
      sourceKey: TURN,
      typedBy: { by: 'host' }
    })
  })

  it('is nothing once the turn of the owner had done something', async () => {
    await chat.failed(ORDER, undefined, { by: 'host' })
    await chat.didSomething()
    expect(await retry()).toBeNull()
  })

  it('is nothing for a turn that is not the newest', async () => {
    await chat.failed(ORDER, undefined, { by: 'host' })
    await chat.laterTurn()
    expect(await retry()).toBeNull()
  })

  // A new chat for the same task met the same used-up quota; the manager then changed the employee's program for good.
  it('is the task itself, sent as Pelago\u2019s message again and not as the owner\u2019s', async () => {
    await chat.failed('Write the speech.', { memorySource: DELEGATION_DISPATCH_SOURCE })
    const task = await retry()
    expect(task).toEqual({ promptText: 'Write the speech.', sourceKey: TURN, memorySource: DELEGATION_DISPATCH_SOURCE })
    expect(claimFailoverAutoRetrySlot(CHAT, task!, true, false)).toEqual(task)
  })

  it('goes on with a task half done, in the same chat', async () => {
    await chat.failed('Write the speech.', { memorySource: DELEGATION_DISPATCH_SOURCE })
    await chat.didSomething()
    const task = await retry()
    expect(task).toMatchObject({ memorySource: DELEGATION_UPDATE_SOURCE })
    expect(task?.promptText).toMatch(/used up its quota.*go on from there/s)
    expect(task?.promptText).not.toContain('Write the speech.')
  })

  it('repeats nothing that holds or followed words from outside', async () => {
    await chat.failed('The page says so.', { memorySource: markOutsideWords(DELEGATION_UPDATE_SOURCE) })
    expect(await retry()).toBeNull()
    markTurnReadExternalContent(CHAT)
    const task = { promptText: 'Write it.', sourceKey: 'another', memorySource: DELEGATION_DISPATCH_SOURCE }
    expect(claimFailoverAutoRetrySlot(CHAT, task, true, false)).toBeNull()
  })
})

describe('what the manager reads when a task could not go on', () => {
  it('is the cause, and a used-up quota is not tried again on the same program', async () => {
    const line = agentSessionFailureWords(agentSessionFailureFact('usageLimitReached'), { surface: 'row', agentName: 'Antigravity' })
    const said = await whyItFailed({
      agent: 'antigravity',
      outcome: 'failure',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the items are read.
      read: async () => ({ items: [{ itemId: 'f', sequence: 1, body: { kind: 'status', tone: 'warning', ...line } }] }) as never
    })
    expect(said).toBe('Antigravity hit its usage limit.')
    expect(isNonEscalatableErrorText(said)).toBe(true)
  })
})
