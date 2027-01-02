// What the end of the app cut off and nobody takes up again is not shown as in progress: on the real stores, chat record,
// offers, chat host, supervisor and engines that are real processes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isDelegationInProgress, isDelegationToResume } from '../../../shared/ztc-bots/pelago-delegation-in-progress'
import { pelagoSystemNoteText } from '../../../shared/ztc-bots/pelago-system-note'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { queryUnifiedRunHistory } from '../../automations/unified-runs/unified-run-history-service'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import type { StandInAgent } from '../bot-finished-job-chats.test-fixture'
import { readMatterDetails } from '../pelago-matter/matter-details'
import { buildDelegationsSection } from './pelago-company-overview-sections'
import { NOT_RESUMED_NOTE } from './pelago-delegation-stalled'
import { listDelegationsForWindow } from './pelago-delegations-for-window'
import { enrichDelegationsWithLiveProgress } from './pelago-delegation-live-progress'
import { ENGINES, eventually, openMatterCompany, type MatterCompany } from './pelago-matter-stop.test-fixture'
import { clearStoppedTaskChatsForTests } from './pelago-stopped-task-chats'
import { countTalliesInProgress, readTaskTallies } from './pelago-task-tallies'
import { readTasksToResume, tasksStandingStill, watchTasksToResume } from './pelago-tasks-to-resume'

const DAY_MS = 24 * 60 * 60_000
let company: MatterCompany | undefined
beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(async () => {
  await company?.close()
  company = undefined
  vi.restoreAllMocks()
})

type Card = { title: string; subtitle?: string | null; status?: string }
type Opened = MatterCompany & { cards: Map<string, Card>; notices: () => number }

async function open(agent: StandInAgent = 'codex'): Promise<Opened> {
  const c = await openMatterCompany(agent)
  company = c
  // The words are those of the owner's language, whatever the computer of the test speaks.
  Object.assign(c.settings, { uiLanguage: 'zh' })
  const cards = new Map<string, Card>()
  Object.defineProperties(c.runtime, {
    // In the app they answer from a worker thread.
    botCards: { value: { upsert: async (card: Card) => void cards.set(card.title, card), remove: async () => {} } },
    pelagoArtifacts: { value: { getManySummaries: async () => [] } },
    ztcEvents: { value: { engine: { listRules: async () => [], emit: async () => {} }, listDispatchesKeyset: async () => [] } }
  })
  const told = vi.spyOn(c.runtime, 'notifyBotsChanged')
  return Object.assign(c, { cards, notices: () => told.mock.calls.filter(([scope]) => scope?.kinds?.includes('org')).length })
}

/** The app is closed and started again; what the start takes up by itself is known at once. */
async function restart(c: Opened): Promise<StructuredAgentSessionHost> {
  await c.quit()
  clearStoppedTaskChatsForTests()
  const host = await c.startAgain()
  watchTasksToResume(c.runtime, host, { waitForReservationIfStarted: async () => {} })
  return host
}

const shown = async (c: Opened): Promise<PelagoDelegationRecord[]> =>
  enrichDelegationsWithLiveProgress(c.runtime, await listDelegationsForWindow(c.org, { limit: 60 }))
const named = async (c: Opened, match: (task: PelagoDelegationRecord) => boolean): Promise<string[]> =>
  (await shown(c)).filter(match).map(({ title }) => title).sort()
const inProgress = async (c: Opened): Promise<number> => countTalliesInProgress(await readTaskTallies(c.runtime))
const runs = (c: Opened) => queryUnifiedRunHistory(c.runtime, null, { kinds: ['delegation'] })
const matterOf = async (c: Opened, id: string) => (await readMatterDetails(c.runtime, { kind: 'task', id }))!

/** Nora has done her own part and only waits for what she hands out next. */
async function restingTask(c: Opened) {
  const top = await c.handOut(null, 'nora', 'Posters', 'Posters')
  await eventually(() => expect(c.status(top.delegationId)).toBe('submitted'))
  c.orgStore.updateDelegation(top.delegationId, { status: 'in_progress', settledAt: null }, Date.now())
  return top
}

describe('which tasks stand still', () => {
  const task = (id: string, above: string | null, chat = `chat-${id}`): PelagoDelegationRecord =>
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: nothing else of a task is read here.
    ({ delegationId: id, parentDelegationId: above, assigneeBotId: `bot-${id}`, assigneeSessionId: chat, status: 'in_progress' }) as never
  const tree = [task('top', null), task('mid', 'top'), task('low', 'mid'), task('side', 'mid')]
  const still = (cut: string[], working: string[] = []) =>
    [...tasksStandingStill(tree, new Map(cut.map((id) => [`chat-${id}`, 5])), (chat) => working.includes(chat))]
      .map(([id, waits]) => [id, waits.belowBotId, waits.sessionIds])

  it('one above waits only when nothing below it goes on and it does not work itself', () => {
    expect(still(['low'])).toEqual([['low', null, ['chat-low']]])
    expect(still(['low', 'side'])).toEqual([
      ['top', 'bot-low', ['chat-low', 'chat-side']],
      ['mid', 'bot-low', ['chat-low', 'chat-side']],
      ['low', null, ['chat-low']],
      ['side', null, ['chat-side']]
    ])
    expect(still(['low', 'side'], ['chat-mid'])).toEqual([['low', null, ['chat-low']], ['side', null, ['chat-side']]])
    expect(still([])).toEqual([])
  })

  it('one that has not begun yet keeps nobody at work', () => {
    const next = { ...task('next', 'mid'), assigneeSessionId: null, status: 'assigned' as const }
    const found = tasksStandingStill([...tree, next], new Map([['chat-low', 5], ['chat-side', 5]]), () => false)
    expect([...found.keys()]).toEqual(['top', 'mid', 'low', 'side'])
  })

  it('two tasks that name each other as the one above end nothing', () => {
    const round = [task('a', 'b'), task('b', 'a')]
    expect([...tasksStandingStill(round, new Map(), () => false)]).toEqual([])
  })
})

// The stand-ins are found with `ps`.
describe.skipIf(process.platform === 'win32')('tasks the end of the app cut off', () => {
  it.each(ENGINES)('on %s: wait everywhere until they are resumed', { timeout: 90_000 }, async (_name, agent) => {
    const c = await open(agent)
    const top = await c.handOut(null, 'nora', 'Posters', c.works('top.txt'))
    const low = await c.handOut('nora', 'ben', 'Print', c.works('low.txt'), top.chat)
    const other = await c.handOut(null, 'kim', 'Flyers', c.works('other.txt'))
    await c.commandsRun(3)
    const all = ['Flyers', 'Posters', 'Print']
    expect(await named(c, isDelegationInProgress)).toEqual(all)
    expect([await inProgress(c), (await runs(c)).todaySummary.running]).toEqual([3, 3])

    const host = await restart(c)
    expect(await named(c, isDelegationToResume)).toEqual(all)
    expect(await named(c, isDelegationInProgress)).toEqual([])
    expect(await inProgress(c)).toBe(0)
    const listed = await runs(c)
    expect(listed.items.map(({ outcome, waitingFor }) => [outcome, waitingFor?.kind])).toEqual(
      all.map(() => ['unspecified', 'resume'])
    )
    expect(listed.todaySummary).toMatchObject({ total: 3, running: 0, done: 0, failed: 0 })
    expect(listed.formattedText).toContain('Waiting to resume')
    expect((await runs(c)).items).toHaveLength(3)
    expect((await queryUnifiedRunHistory(c.runtime, null, { kinds: ['delegation'], outcomes: ['running'] })).items).toEqual([])
    const matter = await matterOf(c, low.delegationId)
    expect(matter).toMatchObject({ state: 'to_resume', othersRunning: 0, endedAt: null, canInstruct: true })
    expect([...matter.resumes!].sort()).toEqual([top.chat, low.chat].sort())
    const section = buildDelegationsSection(await shown(c), {
      callerBotId: 'chief', isCompanyWide: true, subordinateIds: new Set(), subordinateNames: new Set(), subordinateDeptNames: new Set(),
      botNameById: new Map(), secrets: [], now: Date.now(), windowStart: 0, locale: 'en'
    })
    expect([section.inProgress.total, section.overdue.total, section.toResume?.total]).toEqual([0, 0, 3])
    // The stored card of each of the owner's tasks says the same.
    await eventually(() => {
      expect([...c.cards.values()].map(({ title, status }) => [title, status]).sort()).toEqual([['Flyers', 'warn'], ['Posters', 'warn']])
      expect(c.cards.get('Flyers')?.subtitle).toContain('待恢复 · Kim')
    })

    // Time alone neither gives them up nor begins them anew in another chat.
    await c.org.supervisor.sweepStalledDelegations(Date.now() + DAY_MS)
    expect([top, low, other].map(({ delegationId }) => c.orgStore.getDelegation(delegationId))).toMatchObject([
      { status: 'in_progress', assigneeSessionId: top.chat },
      { status: 'in_progress', assigneeSessionId: low.chat },
      { status: 'in_progress', assigneeSessionId: other.chat }
    ])

    const before = c.notices()
    let whileResuming: Promise<string[]> | undefined
    const answer = await host.restartResume.continueAfterRestart([...matter.resumes!], 'owner', undefined, {
      onReserved: () => {
        whileResuming = readTasksToResume(c.runtime).then((waits) => [...waits.keys()])
      }
    })
    expect(answer.continued.map(({ outcome }) => outcome)).toEqual(['continued', 'continued'])
    expect(await whileResuming).toEqual([other.delegationId])
    expect(await named(c, isDelegationToResume)).toEqual(['Flyers'])
    expect((await matterOf(c, top.delegationId)).state).not.toBe('to_resume')
    await eventually(() => {
      expect(c.notices()).toBeGreaterThan(before)
      expect(c.cards.get('Posters')?.subtitle).not.toContain('待恢复')
    })
    expect(c.cards.get('Flyers')?.subtitle).toContain('待恢复')
  })

  it('a matter still at work elsewhere says both', { timeout: 60_000 }, async () => {
    const c = await open()
    const top = await restingTask(c)
    const low = await c.handOut('nora', 'ben', 'Print', c.works('low.txt'), top.chat)
    await c.commandsRun(1)
    await restart(c)
    // Nora rested and only waits for Ben, whose work was cut off.
    const above = (await shown(c)).find(({ title }) => title === 'Posters')
    expect(above?.liveProgress).toMatchObject({ source: 'waiting_resume', waitingBelowName: 'Ben', resumeSessionIds: [low.chat] })
    await c.handOut('nora', 'kim', 'Colours', c.works('colours.txt'), top.chat)
    await c.commandsRun(1)
    expect(await named(c, isDelegationInProgress)).toEqual(['Colours', 'Posters'])
    expect(await matterOf(c, top.delegationId)).toMatchObject({ state: 'to_resume', othersRunning: 1, resumes: [low.chat] })
  })

  it('an order in a chat that was cut off is not done', { timeout: 60_000 }, async () => {
    const c = await open()
    const chief = c.bot('chief')
    const chat = await c.openChat(chief, chief.chatSessionId!)
    await c.ask(chat, `Count the cups.\n${c.works('cups.txt')}`)
    await c.commandsRun(1)
    const order = await c.host.conversationOutline(chat)
    const ref = { kind: 'chat' as const, id: chat, messageId: order.entries.at(-1)!.itemId }
    expect((await readMatterDetails(c.runtime, ref))?.state).toBe('running')
    await restart(c)
    expect(await readMatterDetails(c.runtime, ref)).toMatchObject({ state: 'to_resume', resumes: [chat], endedAt: null })
  })

  it('what the owner does not want resumed stands without progress, and nobody below or above is started by it', { timeout: 60_000 }, async () => {
    const c = await open()
    const top = await c.handOut(null, 'nora', 'Posters', c.works('top.txt'))
    const low = await c.handOut('nora', 'ben', 'Print', c.works('low.txt'), top.chat)
    const other = await c.handOut(null, 'kim', 'Flyers', c.works('other.txt'))
    await c.commandsRun(3)
    const host = await restart(c)
    const said = (await c.texts(top.chat)).length
    await host.restartResume.dismiss([top.chat, low.chat])
    await eventually(() => {
      expect([top, low].map(({ delegationId }) => c.orgStore.getDelegation(delegationId))).toMatchObject([
        { status: 'stalled', lastError: NOT_RESUMED_NOTE },
        { status: 'stalled', lastError: NOT_RESUMED_NOTE }
      ])
      expect(c.cards.get('Posters')?.subtitle).toContain('需要留意')
    })
    expect(pelagoSystemNoteText(NOT_RESUMED_NOTE, 'zh')).toBe('Pelago 关闭时中断，未恢复。')
    expect(c.events.filter(({ type }) => type === 'delegation.stalled')).toHaveLength(2)
    expect((await c.texts(top.chat)).length).toBe(said)
    expect(await named(c, isDelegationToResume)).toEqual(['Flyers'])
    expect(await inProgress(c)).toBe(0)
    expect((await matterOf(c, top.delegationId)).state).toBe('needs_owner')
    expect(c.status(other.delegationId)).toBe('in_progress')
  })

  it('who gave out a task that is not resumed hears of it', { timeout: 60_000 }, async () => {
    const c = await open()
    const top = await restingTask(c)
    const low = await c.handOut('nora', 'ben', 'Print', c.works('low.txt'), top.chat)
    await c.commandsRun(1)
    const host = await restart(c)
    await host.restartResume.dismiss([low.chat])
    await eventually(async () => {
      expect(c.status(low.delegationId)).toBe('stalled')
      expect((await c.texts(top.chat)).join('\n')).toContain(NOT_RESUMED_NOTE)
    })
    expect(c.status(top.delegationId)).not.toBe('stalled')
  })

  it('a message of the owner in the chat ends the waiting, and nothing waits while the start still decides', { timeout: 60_000 }, async () => {
    const c = await open()
    const task = await c.handOut(null, 'nora', 'Posters', c.works('a.txt'))
    await c.commandsRun(1)
    await c.quit()
    clearStoppedTaskChatsForTests()
    const host = await c.startAgain()
    const decided = Promise.withResolvers<void>()
    watchTasksToResume(c.runtime, host, { waitForReservationIfStarted: () => decided.promise })
    expect(await named(c, isDelegationInProgress)).toEqual(['Posters'])
    decided.resolve()
    await eventually(async () => expect(await named(c, isDelegationToResume)).toEqual(['Posters']))
    await c.ask(task.chat, c.works('b.txt'))
    await c.commandsRun(1)
    await eventually(async () => expect(await named(c, isDelegationInProgress)).toEqual(['Posters']))
  })
})
