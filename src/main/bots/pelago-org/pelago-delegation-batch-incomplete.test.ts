// A batch that announced more tasks than were handed out: remind once, then close it without a long wait.
import { afterEach, describe, expect, it } from 'vitest'
import { readDelegationNotice } from '../../../shared/ztc-bots/pelago-delegation-notice-text'
import {
  BATCH_INCOMPLETE_CLOSE_MS,
  buildPelagoBatchIncompletePrompt
} from './pelago-delegation-batch-incomplete'
import { BATCH_NOTIFY_MAX_AGE_MS } from './pelago-delegation-batch-queries'
import { createWholeJobHarness } from './pelago-teamwork-whole-job.test-fixture'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((run) => run()))
})

/** The top manager announces two tasks, hands out one, and that one comes back and is accepted. */
async function oneOfTwoDone() {
  const h = await createWholeJobHarness()
  cleanups.push(() => h.dispose())
  const chief = h.bots[0]!
  const worker = h.bots[2]!
  const first = await h.getSupervisor().dispatch({
    issuerBot: chief,
    issuerSessionId: chief.chatSessionId,
    toBot: worker.id,
    title: 'First half',
    body: 'Do the first half',
    batchId: 'halves',
    expectedCount: 2,
    notifyPolicy: 'batch_all',
    timeoutMinutes: 120
  })
  const chiefTurnEnds = () =>
    h.getSupervisor().onIssuerTurnFinished({
      botId: chief.id,
      sessionId: chief.chatSessionId!,
      outcome: 'success'
    })
  const settleFirst = async () => {
    await h.getSupervisor().report({
      callerBot: worker,
      delegationId: first.delegationId,
      summary: 'First half done'
    })
    await h.getSupervisor().actOnDelegation({
      callerBot: chief,
      delegationId: first.delegationId,
      action: 'accept'
    })
  }
  const completes = () => h.woken.filter((wake) => wake.prompt.startsWith('[Pelago Batch Complete'))
  return { h, chief, worker, first, chiefTurnEnds, settleFirst, completes }
}

describe('a batch with fewer tasks handed out than announced', () => {
  it('closes soon after a reminded issuer handed out nothing more', async () => {
    const { h, chief, chiefTurnEnds, settleFirst, completes } = await oneOfTwoDone()
    await chiefTurnEnds()
    await settleFirst()
    await h.getSupervisor().sweepStalledDelegations()
    expect(completes()).toHaveLength(0)

    h.advanceMs(BATCH_INCOMPLETE_CLOSE_MS)
    h.setBusy(chief.id, true)
    await h.getSupervisor().sweepStalledDelegations()
    expect(completes()).toHaveLength(0)

    h.setBusy(chief.id, false)
    await h.getSupervisor().sweepStalledDelegations()
    await h.getSupervisor().sweepStalledDelegations()
    expect(completes()).toHaveLength(1)
  })

  it('waits for the second task when the issuer hands it out after the first', async () => {
    const { h, chief, worker, chiefTurnEnds, settleFirst, completes } = await oneOfTwoDone()
    await chiefTurnEnds()
    await settleFirst()
    await h.getSupervisor().dispatch({
      issuerBot: chief,
      issuerSessionId: chief.chatSessionId,
      toBot: worker.id,
      title: 'Second half',
      body: 'Do the second half',
      batchId: 'halves',
      expectedCount: 2,
      notifyPolicy: 'batch_all',
      timeoutMinutes: 120
    })
    h.advanceMs(BATCH_INCOMPLETE_CLOSE_MS * 2)
    await h.getSupervisor().sweepStalledDelegations()
    expect(completes()).toHaveLength(0)
  })

  it('leaves a batch from long ago alone, so an update wakes nobody over old work', async () => {
    const { h, settleFirst, completes } = await oneOfTwoDone()
    await settleFirst()
    const before = h.woken.length
    h.advanceMs(BATCH_NOTIFY_MAX_AGE_MS + 1)
    h.reopen()
    expect(h.getStore().hasSweepableDelegations(h.now())).toBe(false)
    await h.getSupervisor().sweepStalledDelegations()
    expect(completes()).toHaveLength(0)
    expect(h.woken).toHaveLength(before)
  })
})

describe('the reminder', () => {
  it('never pushes work out early and shows a person only the batch and its count', () => {
    for (const useNativeCollabTools of [true, false]) {
      const prompt = buildPelagoBatchIncompletePrompt({
        batchId: 'halves',
        dispatchedCount: 1,
        expectedCount: 2,
        useNativeCollabTools
      })
      expect(prompt).toContain('depends on work still under way')
      expect(prompt).toContain('simply end your turn')
      expect(readDelegationNotice(prompt)).toEqual({
        kind: 'question',
        names: [],
        text: 'halves \u00b7 1/2'
      })
    }
  })
})
