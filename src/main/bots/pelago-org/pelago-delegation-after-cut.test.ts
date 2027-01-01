// A task that waits for another one meets the stop of its matter and the end of the app: it never begins once the matter
// is stopped, and begins by itself when the work that was cut off is resumed and handed in. On the real stores, chat
// host, supervisor and engines that are real processes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enrichDelegationsWithLiveProgress } from './pelago-delegation-live-progress'
import { eventually, openMatterCompany, type MatterCompany } from './pelago-matter-stop.test-fixture'
import { clearStoppedTaskChatsForTests } from './pelago-stopped-task-chats'
import { readTasksToResume } from './pelago-tasks-to-resume'

let company: MatterCompany | undefined
beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(async () => {
  await company?.close()
  company = undefined
  vi.restoreAllMocks()
})

/** The chief's matter: Ben prints, Kim hands out what Ben printed. */
async function open() {
  const c = (company = await openMatterCompany('codex'))
  const top = await c.handOut(null, 'nora', 'Posters', c.works('top.txt'))
  const print = await c.handOut('nora', 'ben', 'Print', c.works('print.txt'), top.chat)
  const next = await c.org.supervisor.dispatch({
    issuerBot: c.bot('nora'), issuerSessionId: top.chat, toBot: 'kim', title: 'Hand out', body: 'Hand them out.', after: [print.delegationId]
  })
  await c.commandsRun(2)
  expect(next).toMatchObject({ status: 'assigned', assigneeSessionId: null })
  return { c, top, print, next }
}
const sweep = (c: MatterCompany) => c.org.supervisor.sweepStalledDelegations(Date.now() + 60_000)

// The stand-ins are found with `ps`.
describe.skipIf(process.platform === 'win32')('a task that waits for another one', () => {
  it('ends with its matter and never begins afterwards', { timeout: 60_000 }, async () => {
    const { c, top, print, next } = await open()
    await c.stop(top.delegationId)
    expect([top, print, next].map(({ delegationId }) => c.status(delegationId))).toEqual(['canceled', 'canceled', 'canceled'])
    await sweep(c)
    expect(c.orgStore.getDelegation(next.delegationId)).toMatchObject({ status: 'canceled', assigneeSessionId: null })
    await c.commandsRun(0)
  })

  it('stands still with the work that was cut off, and begins once that is resumed and handed in', { timeout: 90_000 }, async () => {
    const { c, top, print, next } = await open()
    await c.quit()
    clearStoppedTaskChatsForTests()
    await c.startAgain()
    c.startApp()
    expect([...(await readTasksToResume(c.runtime)).keys()].sort()).toEqual([top.delegationId, print.delegationId].sort())
    await sweep(c)
    const [shown] = await enrichDelegationsWithLiveProgress(c.runtime, [c.orgStore.getDelegation(next.delegationId)!])
    expect(shown).toMatchObject({ status: 'assigned', assigneeSessionId: null, liveProgress: { waitingOnName: 'Ben' } })

    await c.org.supervisor.report({
      callerBot: c.bot('ben'), callerSessionId: print.chat, delegationId: print.delegationId, summary: 'Printed.'
    })
    await eventually(() => expect(c.status(next.delegationId)).not.toBe('assigned'))
    expect(c.orgStore.getDelegation(next.delegationId)?.assigneeSessionId).toBeTruthy()
  })
})
