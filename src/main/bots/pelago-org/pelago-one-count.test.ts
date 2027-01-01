// The host's side of "one number everywhere": a real organization host on a real file. The task's card on Home knows
// an approval of the task or of one below it, the list of runs says "needs you" exactly where Home does, and the
// briefing counts the whole table, not the newest hundred tasks.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { automationDayKey } from '../../../shared/automations/automation-limits'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { summarizeAutomationRunUsage } from '../../../shared/automations/history/automation-usage-summary'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDelegationStatus } from '../../../shared/ztc-bots/pelago-delegation-contract'
import { EMPLOYEE_ANSWER_MS } from '../../../shared/ztc-bots/pelago-owner-attention'
import { queryUnifiedRunHistory } from '../../automations/unified-runs/unified-run-history-service'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { AUTOMATION_METHODS } from '../../runtime/rpc/methods/automations/automations'
import { PelagoPipelinesStore } from '../pelago-pipelines/pelago-pipelines-store'
import type { ZtcCardUpsertInput } from '../ztc-cards/ztc-cards-store'
import { enrichDelegationsWithLiveProgress } from './pelago-delegation-live-progress'
import { buildHostOperatingDigest } from './pelago-operating-digest-input'
import { PelagoOrgHost } from './pelago-org-host'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PelagoOrgStore } from './pelago-org-store'
import { readOwnerOpenCounts } from './pelago-owner-open-counts'

const BOTS = [
  { id: 'chief', name: 'Chief', agent: 'pelago-direct', paused: false, org: { role: 'chief' } },
  { id: 'ada', name: 'Ada', agent: 'pelago-direct', paused: false, org: { managerBotId: 'chief' } }
] as unknown as Bot[]
const AUTOMATION = {
  id: 'auto-1',
  name: 'Morning post',
  enabled: true,
  timezone: 'UTC',
  bot: { botId: 'ada' }
}

let dir: string
let store: PelagoOrgStore
let pipelines: PelagoPipelinesStore
let org: PelagoOrgHost
let runs: AutomationRun[]
let cards: Map<string, ZtcCardUpsertInput>

function runtime(): OrcaRuntimeService {
  return {
    bots: { enabled: () => true, list: () => BOTS },
    botCards: {
      upsert: async (card: ZtcCardUpsertInput) => cards.set(card.cardId, card),
      remove: async () => {}
    },
    botItems: { needsYouCounts: async () => ({ counts: { ada: 2, gone: 9 }, at: 0 }) },
    pelagoArtifacts: { getManySummaries: async () => [] },
    pelagoOrg: org,
    pelagoPipelines: {
      listDefinitions: async () => pipelines.listDefinitions(false),
      listRunsKeyset: async (filter: object) => pipelines.listRunsKeyset(filter),
      listDrafts: async () => pipelines.listDrafts()
    },
    ztcEvents: {
      engine: { emit: async () => null, listRules: async () => [] },
      listDispatchesKeyset: async () => []
    },
    listAutomations: () => [AUTOMATION],
    listAutomationRuns: () => runs,
    notifyBotsChanged: vi.fn()
  } as unknown as OrcaRuntimeService
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-one-count-'))
  store = PelagoOrgStore.open(join(dir, 'pelago-org.sqlite'))
  pipelines = PelagoPipelinesStore.open(join(dir, 'bot-pipelines.sqlite'))
  runs = []
  cards = new Map()
  org = new PelagoOrgHost({
    db: { org: () => inProcessPelagoOrg(() => store) },
    runtime,
    notify: () => {},
    readUiLanguage: () => 'en'
  })
  org.store()
})
afterEach(() => {
  org.dispose()
  store.dispose()
  pipelines.dispose()
  rmSync(dir, { recursive: true, force: true })
})

function task(
  title: string,
  status: PelagoDelegationStatus,
  { at = Date.now(), by = null, parent }: { at?: number; by?: string | null; parent?: string } = {}
): string {
  const { delegationId } = store.createDelegation(
    {
      issuerBotId: by,
      assigneeBotId: by ? 'ada' : 'chief',
      title,
      body: 'x',
      ...(parent ? { parentDelegationId: parent } : {})
    },
    at
  )
  store.updateDelegation(delegationId, { status, summary: 'Done.' }, at)
  return delegationId
}

const ask = (delegationId: string) =>
  org.createProposal({
    actorBotId: 'ada',
    actorBotName: 'Ada',
    action: 'exec.shell',
    targetId: 'ada',
    delegationId,
    summary: 'Restart the server',
    payloadJson: '{}'
  })

describe('the card of a task on Home', () => {
  const subtitle = (): string => [...cards.values()][0]?.subtitle ?? ''
  const body = (): string => JSON.stringify([...cards.values()][0]?.blocks ?? [])

  it('knows an approval of a task below it, and forgets it with the answer', async () => {
    const root = task('Open the shop', 'in_progress')
    const below = task('Set up the server', 'in_progress', { by: 'chief', parent: root })
    store.updateDelegation(below, { progressNote: 'Reading the manual' })
    const { proposalId, approverBotId } = await ask(below)
    // The owner's own request; what a manager answers is not the owner's wait.
    expect(approverBotId ?? null).toBeNull()
    await vi.waitFor(() => expect(subtitle()).toContain('Ada is waiting for your approval'))
    expect(body()).toContain('Waiting for your approval')
    expect(body()).not.toContain('Reading the manual')

    await org.decideProposal(proposalId, 'approved')
    await vi.waitFor(() => expect(subtitle()).not.toContain('approval'))
    expect(body()).toContain('Reading the manual')
  })

  it('knows an approval of the task itself', async () => {
    await ask(task('Set up the server', 'in_progress'))
    await vi.waitFor(() => expect(subtitle()).toContain('waiting for your approval'))
  })

  it('stays as it is for a request that belongs to no task', async () => {
    task('Set up the server', 'in_progress')
    await org.createProposal({
      actorBotId: 'ada',
      actorBotName: 'Ada',
      action: 'exec.shell',
      targetId: 'ada',
      summary: 'x',
      payloadJson: '{}'
    })
    expect(cards.size).toBe(0)
  })
})

describe('the list of tasks', () => {
  const waits = async (): Promise<Record<string, string>> => {
    const tasks = await enrichDelegationsWithLiveProgress(runtime(), await org.listDelegations(), Date.now(), 'en')
    return Object.fromEntries(
      tasks.map(({ title, liveProgress }) => [
        title,
        liveProgress?.waitingBelowName ? `${liveProgress.waitingBelowName}: ${liveProgress.waitingOnKind}` : (liveProgress?.waitingOnKind ?? '')
      ])
    )
  }

  it('says on every task above who below waits for the owner, for each sheet that follows', async () => {
    const root = task('Open the shop', 'in_progress')
    const middle = task('Get the site ready', 'in_progress', { by: 'chief', parent: root })
    const below = task('Order the domain', 'in_progress', { by: 'chief', parent: middle })
    const atWork = { 'Open the shop': 'subordinate', 'Get the site ready': 'subordinate', 'Order the domain': '' }
    const waiting = { 'Open the shop': 'Ada: approval', 'Get the site ready': 'Ada: approval', 'Order the domain': 'approval' }
    expect(await waits()).toEqual(atWork)
    const first = await ask(below)
    expect(await waits()).toEqual(waiting)
    await org.decideProposal(first.proposalId, 'approved')
    expect(await waits()).toEqual(atWork)
    const second = await ask(below)
    store.updateDelegation(below, { progressNote: 'Filling in the form' })
    expect(await waits()).toEqual(waiting)
    await org.decideProposal(second.proposalId, 'rejected')
    expect((await waits())['Open the shop']).toBe('subordinate')
  })

  it('does not call the owner for what a manager decides', async () => {
    const root = task('Open the shop', 'in_progress')
    const below = task('Order the domain', 'in_progress', { by: 'chief', parent: root })
    store.createProposal({
      actorBotId: 'ada', actorBotName: 'Ada', action: 'exec.shell', targetId: 'ada', delegationId: below,
      summary: 'x', payloadJson: '{}', approverBotId: 'chief'
    })
    expect(await waits()).toEqual({ 'Open the shop': 'subordinate', 'Order the domain': 'approval' })
  })
})

describe('the list of runs', () => {
  const outcomes = async (): Promise<Record<string, string>> => {
    const { items } = await queryUnifiedRunHistory(runtime(), null, {})
    return Object.fromEntries(
      items.map((item) => [item.title, item.isAnswered ? 'answered' : (item.waitingFor?.kind ?? item.outcome)])
    )
  }

  /** The run's own page, the page of its schedule, and the overview of schedules. */
  const pagesSay = async (): Promise<unknown[]> => {
    const host = {
      ...runtime(),
      showAutomationRun: (_id: string, runId: string) => runs.find((run) => run.id === runId)!,
      listAutomationsForScope: () => ({
        automations: [AUTOMATION],
        items: [
          { automationId: 'auto-1', selector: { kind: 'self' }, usageSummary: summarizeAutomationRunUsage(runs) }
        ]
      }),
      listAutomationRunsByAutomation: () => new Map()
    }
    const call = async (name: string, params: object): Promise<Record<string, unknown>> => {
      const method = AUTOMATION_METHODS.find((entry) => entry.name === name)!
      return (await method.handler(params as never, { runtime: host } as never)) as Record<string, unknown>
    }
    const one = (await call('automation.runs', { automationId: 'auto-1', runId: 'run-1' })) as { run: AutomationRun }
    const all = (await call('automation.runs', { automationId: 'auto-1' })) as { runs: AutomationRun[] }
    const list = (await call('automation.list', {})) as {
      items: { usageSummary: { lastRunOutcome: string } }[]
    }
    return [one.run.outcome, all.runs[0]!.outcome, list.items[0]!.usageSummary.lastRunOutcome]
  }

  it('says "needs you" for the tasks Home counts, and for no others', async () => {
    const long = Date.now() - EMPLOYEE_ANSWER_MS - 1_000
    task('Mine, handed in', 'submitted')
    task('Theirs, unchecked', 'submitted', { by: 'chief', at: long })
    task('Theirs, stuck', 'stalled', { by: 'chief', at: long })
    task('Theirs, just handed in', 'submitted', { by: 'chief' })
    task('Theirs, just stuck', 'escalated', { by: 'chief' })
    const quiet = task('Patrol', 'submitted')
    store.updateDelegation(quiet, { summary: 'HEARTBEAT_OK' })
    expect(await outcomes()).toEqual({
      'Mine, handed in': 'needs_owner',
      'Theirs, unchecked': 'needs_owner',
      'Theirs, stuck': 'needs_owner',
      'Theirs, just handed in': 'review',
      'Theirs, just stuck': 'handle',
      Patrol: 'nothing_to_do'
    })
    const home = await org.taskReads.ownerWaiting({ now: Date.now(), stuckLimit: 9, resultLimit: 9 })
    expect(home.stuckCount + home.resultCount).toBe(3)
  })

  it('leaves out a part its manager gave to somebody else, on every page and in the briefing', async () => {
    const long = Date.now() - 2 * EMPLOYEE_ANSWER_MS
    const root = task('Open the shop', 'in_progress', { at: long })
    for (const status of ['failed', 'escalated', 'stalled'] as const) {
      task(`Part ${status}`, status, { by: 'chief', parent: root, at: long })
    }
    const now = Date.now()
    const count = async () => {
      const home = await org.taskReads.ownerWaiting({ now, stuckLimit: 9, resultLimit: 9 })
      const { waitingForOwner, stalled } = await readOwnerOpenCounts(runtime(), now)
      return { home: home.stuckCount, briefing: waitingForOwner - 2, stalled }
    }
    expect(await count()).toEqual({ home: 3, briefing: 3, stalled: 1 })
    task('Another way', 'in_progress', { by: 'chief', parent: root })
    expect(await count()).toEqual({ home: 0, briefing: 0, stalled: 0 })
    expect(await outcomes()).toMatchObject({
      'Part failed': 'failed', 'Part escalated': 'failed', 'Part stalled': 'failed', 'Another way': 'running'
    })
  })

  it('stops asking once the owner has answered the run', async () => {
    const at = Date.now()
    runs = [
      {
        id: 'run-1',
        automationId: 'auto-1',
        title: 'Morning post',
        status: 'completed',
        outcome: 'needs_owner',
        outcomeNeeds: 'The password changed.',
        trigger: 'scheduled',
        chatSessionId: 's-1',
        scheduledFor: at,
        createdAt: at,
        startedAt: at,
        dispatchedAt: at
      } as unknown as AutomationRun
    ]
    await org.automationGuards.upsert({
      automationId: 'auto-1',
      dayKey: automationDayKey('UTC', at),
      kind: 'needs_owner',
      botId: 'ada',
      runId: 'run-1',
      sessionId: 's-1',
      needs: 'The password changed.'
    })
    expect(await outcomes()).toEqual({ 'Morning post': 'needs_owner' })
    expect(await org.automationGuards.listActiveNeedsOwner()).toHaveLength(1)

    expect(await pagesSay()).toEqual(['needs_owner', 'needs_owner', 'needs_owner'])

    await org.automationGuards.resolve({ sessionId: 's-1', resolvedBy: 'owner_reply' })
    expect(await outcomes()).toEqual({ 'Morning post': 'answered' })
    expect(await pagesSay()).toEqual(['answered', 'answered', 'answered'])
    expect(runs[0]!.outcome).toBe('needs_owner')
    expect(await org.automationGuards.listActiveNeedsOwner()).toHaveLength(0)
  })

  it('keeps a run that nobody noted as open', async () => {
    const at = Date.now()
    runs = [
      {
        id: 'run-old',
        automationId: 'auto-1',
        title: 'Morning post',
        status: 'completed',
        outcome: 'needs_owner',
        trigger: 'scheduled',
        scheduledFor: at,
        createdAt: at,
        dispatchedAt: at
      } as unknown as AutomationRun
    ]
    expect(await outcomes()).toEqual({ 'Morning post': 'needs_owner' })
  })
})

describe('the briefing', () => {
  it('counts the whole table and everything Home counts', async () => {
    const now = Date.now()
    for (let index = 0; index < 120; index += 1) {
      task(`Result ${index}`, 'submitted', { at: 1_000 + index })
    }
    task('Running for long', 'in_progress', { at: 10 })
    task('Stuck for long', 'stalled', { at: 20 })
    for (let index = 0; index < 120; index += 1) {
      task(`Accepted ${index}`, 'accepted', { at: 5_000 + index })
    }
    await ask(task('Running', 'in_progress'))
    store.createDelegationQuestion({
      direction: 'upward',
      sourceKind: 'delegation',
      taskTitle: 'Which colour?',
      askerBotId: 'ada',
      questionText: 'Red or blue?',
      questionNorm: 'red or blue',
      hopChain: [],
      currentTargetBotId: null
    })
    const openCounts = await readOwnerOpenCounts(runtime(), now)
    // 120 results, 1 stuck, 1 approval, 1 question and 2 matters of an employee who is still here.
    expect(openCounts).toEqual({ inProgress: 2, stalled: 1, waitingForOwner: 125 })

    const { stats } = buildHostOperatingDigest(
      {
        now,
        windowStart: now - 1,
        degraded: false,
        unreadSources: [],
        bots: BOTS,
        departments: [],
        delegations: store.listDelegations({ limit: 100 }),
        pendingProposals: store.listOwnerProposals(20),
        liveCards: [],
        pipelines: [],
        pipelineRuns: [],
        events: [],
        eventsTruncated: false,
        rules: [],
        finops: null,
        openCounts,
        secrets: []
      },
      { period: 'daily', now }
    )
    expect(stats).toMatchObject({
      activeDelegations: 2,
      stalledDelegations: 1,
      waitingForOwner: 125
    })
  })
})
