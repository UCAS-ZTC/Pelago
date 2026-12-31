// Covers needs_owner daily pause/resume/secondary bot-pause, per-run & daily cost caps (incl. subtasks),
// unknown own-login cost & optional duration cap, default-ON overlap locks & self-healing, and event triage filtering.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import {
  automationCostMeasurability,
  automationDayKey,
  isAutomationOverlapPrevented
} from '../../shared/automations/automation-limits'
import {
  FAILURE_TRIAGE_RULE_ID,
  failureTriageRule
} from '../../shared/ztc-events/pelago-failure-triage'
import { evaluateZtcCondition } from '../../shared/ztc-events/ztc-event-matcher'
import { createPelagoAutomationGuardHostOps } from '../bots/pelago-org/pelago-automation-guard-host-ops'
import { inProcessPelagoOrg } from '../bots/pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { recordChildDepth } from '../bots/pelago-model-routing/pelago-model-subrun-slots'
import { notifyImmediateModelUsage } from '../bots/pelago-model-routing/pelago-model-usage-hooks'
import { closeTestStores, testState } from '../persistence/persistence-test-harness'
import { AGENT_HOME, storeWith } from './automation-launch.test-fixture'
import { AutomationService } from './automation-service'
import {
  AutomationOverlapError,
  evaluateScheduledAutomationGuards,
  findLiveActiveAutomationRun,
  releaseActiveAutomationRunsForBot
} from './run-history/automation-run-limits-guard'
import { resolveAutomationNeedsOwnerOnOwnerReply } from './run-history/runtime-automation-limits-wiring'
import { startAutomationRunWatchdog } from './run-history/automation-run-watchdog'
import { createAutomationRunWriter } from './run-history/run-writer'
import { clearAutomationRunResultRegistryForTests } from './run-history/automation-run-result-registry'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

function makeBot(id: string, agent: Bot['agent'] = 'pelago-direct', paused = false): Bot {
  return {
    id,
    name: `Bot ${id}`,
    folderWorkspaceId: `ws-${id}`,
    chatSessionId: `home-${id}`,
    agent,
    paused,
    notifications: { couldNotFinish: true },
    createdAt: 1,
    updatedAt: 1
  } as unknown as Bot
}

function createTestOrgFacade(dbPath: string, bots: readonly Bot[] = []) {
  const orgStore = PelagoOrgStore.open(dbPath)
  const remote = inProcessPelagoOrg(() => orgStore)
  const automationGuards = createPelagoAutomationGuardHostOps({
    hasActiveStore: async () => true,
    store: () => remote,
    runtime: () =>
      ({
        listAutomations: () => [],
        bots: { list: () => bots }
      }) as never,
    notify: () => {}
  })
  return {
    orgStore,
    pelagoOrg: {
      automationGuards,
      listDelegations: () => remote.listDelegations({ limit: 200 })
    }
  }
}

describe('needs_owner daily pause, cost/duration caps, overlap locks, and failure triage', () => {
  let orgStore: PelagoOrgStore | null = null

  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'pelago-limits-'))
    clearAutomationRunResultRegistryForTests()
  })

  afterEach(async () => {
    clearAutomationRunResultRegistryForTests()
    orgStore?.dispose()
    orgStore = null
    await closeTestStores()
    vi.useRealTimers()
    vi.restoreAllMocks()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('pauses remaining runs today on needs_owner (notify once), resumes on next day or owner reply/button, and keeps bot-wide daily pause OFF by default', async () => {
    const bot = makeBot('bot-1', 'pelago-direct')
    const facade = createTestOrgFacade(join(testState.dir, 'pelago-org.sqlite'), [bot])
    orgStore = facade.orgStore

    const { store, automation: taskA } = await storeWith({
      name: 'Invoice check',
      prompt: 'Check invoices',
      timezone: 'Asia/Shanghai',
      bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    const taskB = store.createAutomation({
      name: 'Other daily check',
      prompt: 'Check PRs',
      projectId: '',
      agentId: 'claude',
      workspaceMode: 'existing',
      timezone: 'Asia/Shanghai',
      rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
      dtstart: Date.now(),
      bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    const runs = createAutomationRunWriter(store, null)
    const day1 = Date.parse('2026-12-30T02:00:00Z')
    const day1Key = automationDayKey('Asia/Shanghai', day1)
    const day2 = Date.parse('2026-12-31T02:00:00Z')

    const first = await facade.pelagoOrg.automationGuards.upsert({
      automationId: taskA.id,
      dayKey: day1Key,
      kind: 'needs_owner',
      botId: bot.id,
      runId: 'run-1',
      sessionId: 'sess-a1',
      summary: 'Waiting for invoice approval',
      needs: 'Approve invoice #42',
      claimNotification: true
    })
    expect(first.shouldNotify).toBe(true)

    const second = await facade.pelagoOrg.automationGuards.upsert({
      automationId: taskA.id,
      dayKey: day1Key,
      kind: 'needs_owner',
      botId: bot.id,
      runId: 'run-2',
      sessionId: 'sess-a1',
      summary: 'Still waiting',
      needs: 'Approve invoice #42',
      claimNotification: true
    })
    expect(second.shouldNotify).toBe(false)

    // Task A is skipped today; Task B is NOT paused because secondary bot-wide pause is OFF by default.
    const guardA = await evaluateScheduledAutomationGuards({
      store,
      runs,
      automation: taskA,
      ports: { pelagoOrg: facade.pelagoOrg, findBot: () => bot },
      now: day1
    })
    expect(guardA?.errorCode).toBe('needsOwnerPausedToday')

    const guardBDefault = await evaluateScheduledAutomationGuards({
      store,
      runs,
      automation: taskB,
      ports: { pelagoOrg: facade.pelagoOrg, findBot: () => bot },
      now: day1
    })
    expect(guardBDefault).toBeNull()

    // Owner clicks secondary button "pause this employee's other scheduled tasks today".
    await facade.pelagoOrg.automationGuards.setBotPausedForDay(bot.id, day1Key, true, taskA.id, day1)
    const guardBPaused = await evaluateScheduledAutomationGuards({
      store,
      runs,
      automation: taskB,
      ports: { pelagoOrg: facade.pelagoOrg, findBot: () => bot },
      now: day1
    })
    expect(guardBPaused?.errorCode).toBe('botPausedToday')

    // Next calendar day: BOTH Task A and Task B auto-resume cleanly!
    expect(
      await evaluateScheduledAutomationGuards({
        store,
        runs,
        automation: taskA,
        ports: { pelagoOrg: facade.pelagoOrg, findBot: () => bot },
        now: day2
      })
    ).toBeNull()
    expect(
      await evaluateScheduledAutomationGuards({
        store,
        runs,
        automation: taskB,
        ports: { pelagoOrg: facade.pelagoOrg, findBot: () => bot },
        now: day2
      })
    ).toBeNull()

    // Owner replying in that chat clears today's needs_owner pause immediately.
    const cleared = await resolveAutomationNeedsOwnerOnOwnerReply(
      { pelagoOrg: facade.pelagoOrg, bots: { list: () => [bot] } } as never,
      'sess-a1'
    )
    expect(cleared).toBeGreaterThanOrEqual(1)
    expect(
      await evaluateScheduledAutomationGuards({
        store,
        runs,
        automation: taskA,
        ports: { pelagoOrg: facade.pelagoOrg, findBot: () => bot },
        now: day1
      })
    ).toBeNull()
  })

  it('enforces per-run cost cap (including child subrun spend) immediately and protects failure code from late cancel overwrite', async () => {
    const bot = makeBot('bot-cost', 'pelago-direct')
    const facade = createTestOrgFacade(join(testState.dir, 'pelago-org.sqlite'), [bot])
    orgStore = facade.orgStore

    const { store, automation } = await storeWith({
      name: 'Expensive job',
      prompt: 'Analyze logs',
      maxRunCostUsd: 0.5,
      bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    const runs = createAutomationRunWriter(store, null)
    const now = Date.now()
    const created = await runs.createRun(automation, now, 'scheduled')
    const run = await runs.updateRun({
      runId: created.id,
      expectedAutomationId: automation.id,
      status: 'dispatched',
      sessionKind: 'chat',
      chatSessionId: 'root-sess',
      dispatchedAt: now
    })

    recordChildDepth('sub-sess-1', 1, 'root-sess')
    const cancelled: string[] = []
    const notices: string[] = []
    const spendBySession: Record<string, number> = { 'root-sess': 0.2, 'sub-sess-1': 0.35 }

    const watchdog = startAutomationRunWatchdog({
      automation,
      run,
      bot,
      deps: {
        cancelSession: async (sid) => {
          cancelled.push(sid)
        },
        markDispatchResult: async (result) => {
          await runs.updateRun(result)
        },
        notifyOwner: ({ failure }) => notices.push(failure.error),
        pelagoOrg: facade.pelagoOrg,
        readSessionsSpendUsd: async (ids) =>
          ids.reduce((sum, id) => sum + (spendBySession[id] ?? 0), 0)
      }
    })

    try {
      notifyImmediateModelUsage({
        botId: bot.id,
        sessionId: 'sub-sess-1',
        costUsd: 0.35,
        createdAt: Date.now()
      })
      await vi.waitFor(() => {
        expect(watchdog.trippedFailure()?.errorCode).toBe('runCostCapExceeded')
      })
      expect(cancelled).toContain('root-sess')
      expect(cancelled).toContain('sub-sess-1')
      expect(notices).toHaveLength(1)
      expect(notices[0]).toContain('$0.55')
      expect(notices[0]).toContain('$0.50')

      // Late generic cancel must NOT overwrite runCostCapExceeded.
      await runs.updateRun({
        runId: run.id,
        expectedAutomationId: automation.id,
        cancel: true,
        status: 'dispatch_failed',
        error: 'Run was cancelled.'
      })
      const saved = store.listAutomationRuns(automation.id).find((r) => r.id === run.id)!
      expect(saved.status).toBe('dispatch_failed')
      expect(saved.errorCode).toBe('runCostCapExceeded')
      expect(saved.error).toContain('$0.55')
    } finally {
      watchdog.dispose()
    }
  })

  it('enforces daily cost cap once per day and skips rest of today', async () => {
    // The run is stamped with the clock's day, so the clock has to be on the day the test speaks of.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-30T10:00:00Z') })
    const bot = makeBot('bot-daily', 'pelago-direct')
    const facade = createTestOrgFacade(join(testState.dir, 'pelago-org.sqlite'), [bot])
    orgStore = facade.orgStore

    const { store, automation } = await storeWith({
      name: 'Daily budget task',
      prompt: 'Summarize',
      timezone: 'UTC',
      maxDailyCostUsd: 1,
      bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    const runs = createAutomationRunWriter(store, null)
    const now = Date.now()
    const created = await runs.createRun(automation, now - 3_600_000, 'scheduled')
    await runs.updateRun({
      runId: created.id,
      expectedAutomationId: automation.id,
      status: 'completed',
      sessionKind: 'chat',
      chatSessionId: 'past-sess',
      dispatchedAt: now - 3_600_000,
      usage: {
        status: 'known',
        provider: 'pelago-direct',
        model: 'gpt',
        inputTokens: 1000,
        outputTokens: 500,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        reasoningOutputTokens: 0,
        totalTokens: 1500,
        estimatedCostUsd: 1.2,
        estimatedCostSource: 'api_equivalent',
        providerSessionId: null,
        attribution: 'provider_session_time_window',
        collectedAt: now - 3_500_000,
        unavailableReason: null,
        unavailableMessage: null
      }
    })

    const notices: string[] = []
    const first = await evaluateScheduledAutomationGuards({
      store,
      runs,
      automation,
      ports: {
        pelagoOrg: facade.pelagoOrg,
        findBot: () => bot,
        notifyOwner: ({ body }) => notices.push(body)
      },
      now
    })
    expect(first?.errorCode).toBe('dailyCostCapReached')
    expect(first?.error).toContain('$1.20')
    expect(first?.error).toContain('$1.00')
    expect(notices).toHaveLength(1)

    // Subsequent trigger same day still skips, but does NOT spam a second notification.
    const second = await evaluateScheduledAutomationGuards({
      store,
      runs,
      automation,
      ports: {
        pelagoOrg: facade.pelagoOrg,
        findBot: () => bot,
        notifyOwner: ({ body }) => notices.push(body)
      },
      now: now + 60_000
    })
    expect(second?.errorCode).toBe('dailyCostCapReached')
    expect(notices).toHaveLength(1)
  })

  it('treats Antigravity own-login cost as unmeasurable (never 0) and enforces optional duration cap without imposing any default', async () => {
    const agyBot = makeBot('bot-agy', 'antigravity')
    expect(automationCostMeasurability({ agentId: 'antigravity', bot: agyBot })).toEqual({
      measurable: false,
      reason: 'engine_own_login'
    })

    vi.useFakeTimers()
    const { store, automation } = await storeWith({
      name: 'Antigravity timed job',
      prompt: 'Watch build',
      agentId: 'antigravity',
      maxRunCostUsd: 0.01,
      maxRunDurationMinutes: 2,
      bot: { botId: agyBot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    const runs = createAutomationRunWriter(store, null)
    const now = Date.now()
    const created = await runs.createRun(automation, now, 'scheduled')
    const run = await runs.updateRun({
      runId: created.id,
      expectedAutomationId: automation.id,
      status: 'dispatched',
      sessionKind: 'chat',
      chatSessionId: 'agy-sess',
      dispatchedAt: now
    })

    const cancelled: string[] = []
    const watchdog = startAutomationRunWatchdog({
      automation,
      run,
      bot: agyBot,
      deps: {
        cancelSession: async (sid) => {
          cancelled.push(sid)
        },
        markDispatchResult: async (result) => {
          await runs.updateRun(result)
        },
        readSessionsSpendUsd: async () => 999
      }
    })
    try {
      notifyImmediateModelUsage({
        botId: agyBot.id,
        sessionId: 'agy-sess',
        costUsd: 999,
        createdAt: Date.now()
      })
      await vi.advanceTimersByTimeAsync(10_000)
      expect(watchdog.trippedFailure()).toBeNull()

      await vi.advanceTimersByTimeAsync(2 * 60_000)
      expect(watchdog.trippedFailure()?.errorCode).toBe('runDurationCapExceeded')
      expect(cancelled).toContain('agy-sess')
    } finally {
      watchdog.dispose()
    }
  })

  it('defaults overlap protection ON for legacy and new tasks, blocks manual overlap unless allowOverlap=true, and self-heals dead locks on closed chat or paused bot', async () => {
    const bot = makeBot('bot-ov', 'pelago-direct')
    const { store, automation } = await storeWith({
      name: 'Overlap test',
      prompt: 'Sync',
      bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    vi.spyOn(store, 'getBots').mockReturnValue([bot])
    vi.spyOn(store, 'getFolderWorkspaces').mockReturnValue([
      { ...AGENT_HOME, id: bot.folderWorkspaceId }
    ])
    expect(automation.preventOverlap).toBeUndefined()
    expect(isAutomationOverlapPrevented(automation)).toBe(true)

    const runs = createAutomationRunWriter(store, null)
    const now = Date.now()
    const created = await runs.createRun(automation, now, 'scheduled')
    const liveRun = await runs.updateRun({
      runId: created.id,
      expectedAutomationId: automation.id,
      status: 'dispatched',
      sessionKind: 'chat',
      chatSessionId: 'live-chat',
      dispatchedAt: now - 10_000
    })

    const guardLive = await evaluateScheduledAutomationGuards({
      store,
      runs,
      automation,
      ports: {
        findBot: () => bot,
        inspectChatSession: () => ({ exists: true, running: true })
      },
      now
    })
    expect(guardLive?.errorCode).toBe('overlapRunning')

    const service = new AutomationService(store, {
      limitsGuard: {
        findBot: () => bot,
        inspectChatSession: () => ({ exists: true, running: true })
      }
    })
    await expect(service.runNow(automation.id)).rejects.toBeInstanceOf(AutomationOverlapError)
    const forced = await service.runNow(automation.id, { allowOverlap: true })
    expect(forced.id).not.toBe(liveRun.id)
    await runs.updateRun({ runId: forced.id, status: 'completed' })

    const healed = await findLiveActiveAutomationRun({
      store,
      runs,
      automation,
      ports: {
        findBot: () => bot,
        inspectChatSession: () => ({ exists: false, running: false })
      },
      now
    })
    expect(healed).toBeNull()
    expect(store.listAutomationRuns(automation.id).find((r) => r.id === liveRun.id)?.status).toBe(
      'dispatch_failed'
    )

    const created2 = await runs.createRun(automation, now + 1000, 'scheduled')
    const run2 = await runs.updateRun({
      runId: created2.id,
      expectedAutomationId: automation.id,
      status: 'dispatched',
      sessionKind: 'chat',
      chatSessionId: 'live-chat-2',
      dispatchedAt: now
    })
    const released = await releaseActiveAutomationRunsForBot({
      store,
      runs,
      botId: bot.id,
      reason: 'Bot paused'
    })
    expect(released).toBe(1)
    expect(store.listAutomationRuns(automation.id).find((r) => r.id === run2.id)?.status).toBe(
      'dispatch_failed'
    )
  })

  it('prevents default failure triage rule from waking engineering on needs_owner or nothing_to_do', () => {
    const rule = failureTriageRule('eng-bot', {
      name: 'Failure Triage',
      description: 'Triage failures',
      routeName: 'Triage',
      prompt: 'Look into failure'
    })
    expect(rule.id).toBe(FAILURE_TRIAGE_RULE_ID)

    const routeWhen = rule.routes[0]!.when
    const baseEvent = {
      eventId: 'ev-1',
      type: 'automation.failed',
      source: 'automation',
      occurredAt: Date.now(),
      correlationId: 'corr-1',
      rootKey: 'automation:a1',
      depth: 0,
      result: {},
      payload: {
        automationId: 'a1',
        runId: 'r1',
        status: 'dispatch_failed',
        error: 'Something failed',
        failedBecause: 'unknown'
      }
    }

    expect(evaluateZtcCondition(routeWhen, baseEvent)).toBe(true)
    expect(
      evaluateZtcCondition(routeWhen, {
        ...baseEvent,
        payload: { ...baseEvent.payload, outcome: 'needs_owner' }
      })
    ).toBe(false)
    expect(
      evaluateZtcCondition(routeWhen, {
        ...baseEvent,
        payload: { ...baseEvent.payload, outcome: 'nothing_to_do' }
      })
    ).toBe(false)
    expect(
      evaluateZtcCondition(routeWhen, {
        ...baseEvent,
        payload: { ...baseEvent.payload, outcome: 'not_said' }
      })
    ).toBe(true)
  })
})
