// What the run history says about a closed task: whether its employee handed anything in, and how long they worked on
// it. The real supervisor writes the tasks into the real table; only the chats it would start are left out.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import zhCatalog from '../../../shared/i18n/pelago-zh.json'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { PelagoDelegationSupervisor } from '../../bots/pelago-org/pelago-delegation-supervisor'
import { inProcessPelagoOrg } from '../../bots/pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../../bots/pelago-org/pelago-org-store'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import SyncDatabase from '../../sqlite/sync-database'
import { queryBriefingRecentRuns } from './unified-run-briefing-service'
import { queryUnifiedRunHistory } from './unified-run-history-service'
import { mapDelegationToUnified } from './unified-run-mappers'

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const START = Date.UTC(2027, 0, 1, 1, 0, 0)
const BLOCKED = 'The training server refuses my key.'

const person = (id: string, name: string, managerBotId: string | null): Bot =>
  ({ id, name, agent: 'pelago-direct', chatSessionId: `home-${id}`, org: { role: managerBotId ? 'member' : 'chief', managerBotId } }) as unknown as Bot
const CHIEF = person('chief', 'Chief', null)
const ADA = person('ada', 'Ada', 'chief')
const BEN = person('ben', 'Ben', 'chief')

let dir: string
let file: string
let store: PelagoOrgStore
let now: number
let supervisor: PelagoDelegationSupervisor

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-run-work-'))
  file = join(dir, 'org.sqlite')
  store = PelagoOrgStore.open(file)
  now = START
  const remote = inProcessPelagoOrg(() => store)
  let chats = 0
  supervisor = new PelagoDelegationSupervisor({
    store: () => remote,
    listBots: () => [CHIEF, ADA, BEN],
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 60 }),
    startSubordinateSession: async (bot) => `task-${bot.id}-${++chats}`,
    sendToBotSession: async () => {},
    deliverWorkMessage: async (_bot, chat) => ({ sessionId: chat ?? 'none', delivered: true }),
    hasActiveWorkersForSession: () => false,
    emitEvent: async () => {},
    notifyChanged: () => {},
    now: () => now
  })
})

afterEach(() => {
  store.dispose()
  rmSync(dir, { recursive: true, force: true })
})

const hand = (toBot: string, title: string, after?: string[]) =>
  supervisor.dispatch({ issuerBot: CHIEF, issuerSessionId: 'home-chief', toBot, title, body: 'Do it.', ...(after ? { after } : {}) })
const chatOf = (id: string) => store.getDelegation(id)!.assigneeSessionId!
const report = (bot: Bot, { delegationId }: PelagoDelegationRecord, summary: string) =>
  supervisor.report({ callerBot: bot, callerSessionId: chatOf(delegationId), delegationId, summary })
const blocked = (bot: Bot, { delegationId }: PelagoDelegationRecord, severity?: 'warn') =>
  supervisor.escalate({ callerBot: bot, callerSessionId: chatOf(delegationId), delegationId, reason: BLOCKED, severity })
const accept = ({ delegationId }: PelagoDelegationRecord) =>
  supervisor.actOnDelegation({ callerBot: null, delegationId, action: 'accept' })
const reject = ({ delegationId }: PelagoDelegationRecord) =>
  supervisor.actOnDelegation({ callerBot: null, delegationId, action: 'reject', feedback: 'Once more.' })

/** As an older version closed it: nothing says how it stood before. */
function forgetHowItStood({ delegationId }: PelagoDelegationRecord): void {
  const db = new SyncDatabase(file)
  db.prepare('UPDATE pelago_delegations SET result_json = NULL WHERE delegation_id = ?').run(delegationId)
  db.close()
}

function runtime(): OrcaRuntimeService {
  return {
    bots: { enabled: () => true, list: () => [CHIEF, ADA, BEN] },
    listAutomations: () => [],
    listAutomationRuns: () => [],
    pelagoOrg: {
      listDepartments: async () => [],
      listDelegationsKeyset: async (f: Parameters<PelagoOrgStore['listDelegationsKeyset']>[0]) => store.listDelegationsKeyset(f),
      automationGuards: {
        queryBriefingDelegations: async (f: Parameters<PelagoOrgStore['queryBriefingDelegations']>[0]) =>
          store.queryBriefingDelegations(f)
      }
    },
    pelagoPipelines: {
      listDefinitions: async () => [],
      listRunsKeyset: async () => [],
      queryBriefingRuns: async () => ({
        items: [], doneCount: 0, failedCount: 0, existingRunIds: [], linkedArtifactIds: [], linkedTaskIds: [],
        linkedContextIds: [], linkedSessionIds: []
      })
    },
    ztcEvents: {
      engine: { listRules: async () => [] },
      listDispatchesKeyset: async () => [],
      listFinishedDispatches: async () => []
    },
    pelagoArtifacts: { getManySummaries: async () => [], listInWindow: async () => [] }
  } as unknown as OrcaRuntimeService
}

async function rowOf({ delegationId }: PelagoDelegationRecord) {
  const page = await queryUnifiedRunHistory(runtime(), null, { now })
  return page.items.find((item) => item.id === `del:${delegationId}`)!
}

describe('a task closed after its employee was blocked', () => {
  it.each(['now', 'by an older version'])('is a failure with its reason, not finished work (closed %s)', async (closed) => {
    const task = await hand('Ada', 'Connect to the training server')
    now += 20 * SECOND
    await blocked(ADA, task)
    now += 28 * HOUR
    await accept(task)
    if (closed !== 'now') {
      forgetHowItStood(task)
    }

    const row = await rowOf(task)
    expect(row.outcome).toBe('failed')
    expect(row.errorText).toBe(`Closed after the employee reported a blocker; nothing was handed in. Blocker: ${BLOCKED}`)
    // 20 seconds of work, or unknown: never the 28 hours it lay there.
    expect(row.durationMs).toBe(closed === 'now' ? 20 * SECOND : null)

    const page = await queryBriefingRecentRuns(runtime(), null, { sinceMs: START, now })
    expect(page).toMatchObject({ doneCount: 0, failedCount: 1, countsExact: true })
    expect(page.items.map(({ outcome }) => outcome)).toEqual(['failed'])
    expect(store.readTaskTallies()).toEqual([
      expect.objectContaining({ assigneeBotId: 'ada', status: 'failed', tasks: 1, timedTasks: 0, timedMs: 0 })
    ])
  })

  it('says so in Chinese, with the reason kept', async () => {
    const task = await hand('Ada', 'Connect')
    await blocked(ADA, task)
    await accept(task)
    const item = mapDelegationToUnified({
      delegation: store.getDelegation(task.delegationId)!,
      botNameById: new Map(),
      now,
      scrub: (text) => text,
      translate: (key, fallback, values) => {
        const words = key.split('.').reduce<unknown>((at, name) => (at as Record<string, unknown>)?.[name], zhCatalog)
        return (typeof words === 'string' ? words : fallback).replace('{{reason}}', String(values?.reason))
      }
    })
    expect(item.errorText).toBe(`上报受阻后结案，没有交付。受阻原因：${BLOCKED}`)
  })

  it('is done when the work was handed in after all', async () => {
    const warned = await hand('Ada', 'With a warning')
    now += MINUTE
    await blocked(ADA, warned, 'warn')
    now += MINUTE
    await report(ADA, warned, 'It works now.')
    now += HOUR
    await accept(warned)
    expect(await rowOf(warned)).toMatchObject({ outcome: 'done', durationMs: 2 * MINUTE })

    const redone = await hand('Ben', 'Blocked, then done')
    now += 5 * MINUTE
    await blocked(BEN, redone)
    now += 3 * HOUR
    await reject(redone)
    now += 7 * MINUTE
    await report(BEN, redone, 'Connected.')
    now += 9 * HOUR
    await accept(redone)
    expect(await rowOf(redone)).toMatchObject({ outcome: 'done', durationMs: 12 * MINUTE })
  })
})

describe('the time of a task', () => {
  it('is the work of the employee, without the hours a report waited', async () => {
    const task = await hand('Ada', 'Write the summary')
    now += 10 * MINUTE
    await report(ADA, task, 'Version one.')
    expect(await rowOf(task)).toMatchObject({ durationMs: 10 * MINUTE })
    now += 4 * HOUR
    await reject(task)
    now += 6 * MINUTE
    expect(await rowOf(task)).toMatchObject({ outcome: 'running', durationMs: 16 * MINUTE })
    await report(ADA, task, 'Version two.')
    now += 5 * HOUR
    await accept(task)
    expect(await rowOf(task)).toMatchObject({ outcome: 'done', durationMs: 16 * MINUTE })
    // The efficiency on the Organization page counts the same time.
    expect(store.readTaskTallies()).toEqual([
      expect.objectContaining({ status: 'accepted', tasks: 1, reworks: 1, timedTasks: 1, timedMs: 16 * MINUTE })
    ])
  })

  it('is left out where nothing says when the work ended', async () => {
    const task = await hand('Ada', 'Old task')
    now += 10 * MINUTE
    await report(ADA, task, 'Done.')
    now += 4 * HOUR
    await accept(task)
    forgetHowItStood(task)
    expect(await rowOf(task)).toMatchObject({ outcome: 'done', durationMs: null })
  })

  it('does not count the wait for the task it builds on', async () => {
    const first = await hand('Ada', 'First')
    const second = await hand('Ben', 'Second', ['First'])
    now += 2 * HOUR
    expect(await rowOf(second)).toMatchObject({ durationMs: null })
    await report(ADA, first, 'Here it is.')
    now += 15 * MINUTE
    await report(BEN, second, 'Made from it.')
    now += HOUR
    await reject(second)
    now += 5 * MINUTE
    await report(BEN, second, 'Again.')
    await accept(second)
    expect(await rowOf(second)).toMatchObject({ outcome: 'done', durationMs: 20 * MINUTE })
  })
})
