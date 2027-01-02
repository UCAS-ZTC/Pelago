// Work that is sent back: a finding, an answer to it, and work that only waits. With the real task store and supervisor
// and files on disk; the words of the managers are those of our test companies.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { countedRevisions, sentBackAnswerOf } from '../../../shared/ztc-bots/pelago-delegation-send-back'
import { createWholeJobHarness, inspectWakeUiState } from './pelago-teamwork-whole-job.test-fixture'
import { SUBMITTED_REVIEW_ESCALATE_MS, SUBMITTED_REVIEW_REMIND_MS } from './pelago-delegation-watchdog'

const WRONG_FINDING = '\u6b63\u6587\u73b0\u5728104\u5b57\uff0c\u8bf7\u538b\u5230100\u5b57\u4ee5\u5185\u3002'
const WHY_NOT = '\u6b63\u6587\u662f 89 \u5b57\uff0c104 \u662f\u8fde\u6807\u9898\u548c\u7a7a\u683c\u4e00\u8d77\u6570\u7684\u3002'

let job: Awaited<ReturnType<typeof createWholeJobHarness>>
afterEach(() => job.dispose())

async function start(agent: 'pelago-direct' | 'antigravity' | 'codex', maxRevisions = 3) {
  job = await createWholeJobHarness({ agent, initialNow: Date.now() })
  const bot = (id: string) => job.bots.find((one) => one.id === id)!
  const parent = await job.getSupervisor().dispatch({ issuerBot: bot('chief'), issuerSessionId: 'home-chief', toBot: '\u4e1a\u52a1\u4e3b\u7ba1', title: '\u8bfb\u4e66\u65e5', body: '\u7b79\u5907', timeoutMinutes: 240 })
  const { delegationId, assigneeSessionId } = await job.getSupervisor().dispatch({
    issuerBot: bot('lead'), issuerSessionId: parent.assigneeSessionId, parentDelegationId: parent.delegationId,
    toBot: '\u5458\u5de5\u7532', title: '\u62a5\u540d\u901a\u77e5', body: '\u5199\u901a\u77e5', maxRevisions
  })
  const folder = join(job.botsRoot, '_shared', 'deliverables')
  mkdirSync(folder, { recursive: true })
  const path = join(folder, '\u901a\u77e5.md')
  writeFileSync(path, '\u660e\u5929\u5f00\u4f1a\u3002')
  return {
    path, parent,
    task: () => job.getStore().getDelegation(delegationId)!,
    handsIn: (correctionNote?: string, deliverablePaths: string[] | undefined = [path], summary = '\u5199\u597d\u4e86\u3002') =>
      job.getSupervisor().report({ callerBot: bot('emp1'), callerSessionId: assigneeSessionId!, delegationId, summary, deliverablePaths, correctionNote }),
    sendsBack: (feedback?: string) => job.getSupervisor().actOnDelegation({ callerBot: bot('lead'), delegationId, action: 'reject', feedback }),
    told: (id: string) => job.woken.filter(({ botId }) => botId === id).map(({ prompt }) => prompt)
  }
}

describe.each(['pelago-direct', 'antigravity', 'codex'] as const)('a finding that is not right, on %s', (agent) => {
  const field = agent === 'pelago-direct' ? '`correction_note`' : /`(?:correction_note|--correction)`/

  it('is answered with the work as it was, and that is no failed revision', async () => {
    const work = await start(agent, 1)
    await work.handsIn()
    await work.sendsBack(WRONG_FINDING)
    const [redo] = work.told('emp1')
    expect(redo).toMatch(field)
    expect(redo).toContain('does not count as a failed revision')
    // The owner sees only what the manager wrote.
    expect(inspectWakeUiState(redo!)).toMatchObject({ kind: 'redo', openedText: WRONG_FINDING })

    // It need not name the files again.
    const again = await work.handsIn(WHY_NOT, [])
    expect(again.reportReceipt).toMatchObject({ outcome: 'answered' })
    expect(sentBackAnswerOf(work.task().resultJson)).toEqual({ note: WHY_NOT, leftAsItWas: true })
    expect(work.task().resultJson).toContain('\u901a\u77e5.md')
    const told = work.told('lead').at(-1)!
    expect(told).toContain('The work is as it was')
    expect(told).toContain(WHY_NOT)

    // One revision was allowed. This was none, so the manager can still send it back once.
    expect(countedRevisions(work.task())).toBe(0)
    await work.sendsBack('\u5c11\u4e86\u5730\u70b9\u3002')
    expect(work.task()).toMatchObject({ status: 'in_progress', revisionCount: 2 })
    expect(work.told('emp1').at(-1)).toContain('Rework Request (1/1)')
  })
})

describe('work that is sent back', () => {
  it('counts the second answer in a row, so that somebody above decides', async () => {
    const work = await start('codex', 1)
    await work.handsIn()
    await work.sendsBack(WRONG_FINDING)
    await work.handsIn(WHY_NOT)
    await work.sendsBack(WRONG_FINDING)
    await work.handsIn(WHY_NOT)
    expect(countedRevisions(work.task())).toBe(1)
    await work.sendsBack(WRONG_FINDING)
    expect(work.task().status).toBe('escalated')
  })

  it('counts as before when the work was changed; the manager reads the words all the same', async () => {
    const work = await start('codex')
    await work.handsIn()
    await work.sendsBack('\u5c11\u4e86\u5730\u70b9\u3002')
    writeFileSync(work.path, '\u660e\u5929\u5728\u4e00\u697c\u5f00\u4f1a\u3002')
    const again = await work.handsIn('\u8865\u4e86\u5730\u70b9\u3002')
    expect(again.reportReceipt).toBeUndefined()
    expect(countedRevisions(work.task())).toBe(1)
    const told = work.told('lead').at(-1)!
    expect(told).toContain('Its maker says to what you sent back: "\u8865\u4e86\u5730\u70b9\u3002"')
    expect(told).not.toContain('The work is as it was')
  })

  it('keeps the answer when the report is corrected after it', async () => {
    const work = await start('codex')
    await work.handsIn()
    await work.sendsBack(WRONG_FINDING)
    await work.handsIn(WHY_NOT)
    await work.handsIn('\u5b57\u6570\u5199\u6e05\u695a\u4e86', [work.path], '\u5199\u597d\u4e86\uff0c89 \u5b57\u3002')
    expect(sentBackAnswerOf(work.task().resultJson)).toEqual({ note: WHY_NOT, leftAsItWas: true })
  })

  it('needs words from a manager, and none from the owner', async () => {
    const work = await start('codex')
    await work.handsIn()
    await expect(work.sendsBack()).rejects.toThrow('what is wrong')
    await expect(work.sendsBack('  ')).rejects.toThrow('what you compared it with')
    expect(work.task().status).toBe('submitted')
    await job.getSupervisor().actOnDelegation({ callerBot: null, delegationId: work.task().delegationId, action: 'reject' })
    expect(work.task().status).toBe('in_progress')
    // The owner's word is not weighed.
    expect(work.told('emp1').at(-1)).not.toContain('Look first whether this is right')
  })
})

describe('work that only waits', () => {
  it('may stay undecided: the manager reads so, and hears no reminder while its question is open', async () => {
    const work = await start('pelago-direct')
    await work.handsIn()
    expect(work.told('lead').at(-1)).toContain('Then do neither: it stays handed in')
    const sup = job.getSupervisor()
    const asked = job.getStore().createDelegationQuestion(
      {
        direction: 'upward', sourceKind: 'delegation', delegationId: work.parent.delegationId, taskTitle: '\u8bfb\u4e66\u65e5',
        askerBotId: 'lead', askerSessionId: work.parent.assigneeSessionId, questionText: '\u6905\u5b50\u6536\u8d39\u5417\uff1f',
        currentTargetBotId: null, currentTargetSessionId: 'home-chief', questionNorm: 'x', hopChain: []
      } as never,
      job.now()
    )
    const before = work.told('lead').length
    job.advanceMs(SUBMITTED_REVIEW_REMIND_MS + SUBMITTED_REVIEW_ESCALATE_MS)
    await sup.sweepStalledDelegations()
    expect(work.told('lead').slice(before).filter((prompt) => prompt.includes('Review'))).toEqual([])
    expect(work.told('chief').filter((prompt) => prompt.includes('Review Escalation'))).toEqual([])
    expect(job.ownerNotes).toEqual([])
    expect(work.task().status).toBe('submitted')

    job.getStore().updateDelegationQuestion(asked.questionId, { status: 'answered', answeredAt: job.now(), answerText: '\u514d\u8d39' } as never, job.now())
    await sup.sweepStalledDelegations()
    expect(work.told('lead').filter((prompt) => prompt.includes('Review Reminder'))).toEqual([])
    job.advanceMs(SUBMITTED_REVIEW_REMIND_MS + 1_000)
    await sup.sweepStalledDelegations()
    expect(work.told('lead').filter((prompt) => prompt.includes('Review Reminder'))).toHaveLength(1)
  })
})
