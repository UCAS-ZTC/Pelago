// Round-2 TDD tests for items 1, 2, 3, 6, 7, 8, 10, 13:
// event non-overlap, deferred event replay across restart, once postponement, external/strict run_result,
// fail-closed ledger & guard reads, scoped delegation/subrun spend & owner-turn safety, multi-timezone resume,
// and stopping live turns on bot unavailability.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  EVENT_ONLY_SCHEDULE,
  type AutomationRunEvent
} from '../../shared/automation-event-triggers'
import { automationDayKey } from '../../shared/automations/automation-limits'
import type { Bot } from '../../shared/bot-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { setStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { makeTestBot } from '../bots/bot.test-fixture'
import { recordChildDepth } from '../bots/pelago-model-routing/pelago-model-subrun-slots'
import { createPelagoAutomationGuardHostOps } from '../bots/pelago-org/pelago-automation-guard-host-ops'
import { inProcessPelagoOrg } from '../bots/pelago-org/pelago-org-ops'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import {
  PELAGO_DIRECT_COLLAB_TOOLS,
  isPelagoDirectAutomationToolName
} from '../pelago-direct/pelago-direct-collab-tool-defs'
import { selectDirectCollabTools } from '../pelago-direct/pelago-direct-collab-tool-defs-automation'
import { classifyExecutionGovernanceGate } from '../pelago-direct/pelago-direct-governance-policy'
import { closeTestStores, testState } from '../persistence/persistence-test-harness'
import { attachBotCliAuthToContext } from '../runtime/rpc/server/bot-cli-auth-tokens'
import { AUTOMATION_OUTCOME_METHODS } from '../runtime/rpc/methods/automations/automation-outcome-methods'
import type { RpcContext } from '../runtime/rpc/core'
import { AGENT_HOME, storeWith } from './automation-launch.test-fixture'
import { AutomationService } from './automation-service'
import {
  computeAutomationTodaySpendUsd,
  evaluateScheduledAutomationGuards,
  releaseActiveAutomationRunsForBot
} from './run-history/automation-run-limits-guard'
import {
  clearAutomationRunResultRegistryForTests,
  registerActiveAutomationRun
} from './run-history/automation-run-result-registry'
import {
  collectAutomationRunRelatedSessions,
  startAutomationRunWatchdog
} from './run-history/automation-run-watchdog'
import { shouldCancelSessionForAutomationRun } from './run-history/runtime-automation-limits-wiring'
import { createAutomationRunWriter } from './run-history/run-writer'
import { notifyImmediateModelUsage } from '../bots/pelago-model-routing/pelago-model-usage-hooks'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

function makeBot(id: string, agent: Bot['agent'] = 'pelago-direct'): Bot {
  return makeTestBot({
    id,
    name: `Bot ${id}`,
    agent,
    folderWorkspaceId: `ws-${id}`,
    chatSessionId: `home-${id}`
  })
}

function makeOrgFacade(dbPath: string, getRuntime: () => Record<string, unknown>) {
  const orgStore = PelagoOrgStore.open(dbPath)
  const remote = inProcessPelagoOrg(() => orgStore)
  const automationGuards = createPelagoAutomationGuardHostOps({
    hasActiveStore: async () => true,
    store: () => remote,
    runtime: () => getRuntime() as never,
    notify: () => {}
  })
  return {
    orgStore,
    pelagoOrg: {
      automationGuards,
      listDelegations: (f?: Parameters<typeof remote.listDelegations>[0]) =>
        remote.listDelegations(f ?? {})
    }
  }
}

describe('Task F Round 2 reliability, permissions & cost safeguards', () => {
  let tmpDir = ''
  const storesToClose: PelagoOrgStore[] = []

  beforeEach(() => {
    tmpDir = mkdtempSync(join(tmpdir(), 'pelago-r2-reliability-'))
    testState.dir = tmpDir
    clearAutomationRunResultRegistryForTests()
  })

  afterEach(async () => {
    setStructuredAgentSessionHost(null)
    for (const s of storesToClose.splice(0)) {
      s.dispose()
    }
    await closeTestStores()
    vi.useRealTimers()
    vi.restoreAllMocks()
    rmSync(tmpDir, { recursive: true, force: true })
  })

  it('Item 1: event triggers never skip for overlap even when a previous run is active', async () => {
    const bot = makeBot('bot-ev')
    const { store, automation } = await storeWith({
      name: 'Inbox watcher',
      prompt: 'Handle email',
      bot: { botId: bot.id, runsIn: 'new', resultsTo: 'chat' },
      on: [{ id: 'trig-mail', source: 'github', event: 'comment' }]
    })
    vi.spyOn(store, 'getBots').mockReturnValue([bot])
    vi.spyOn(store, 'getFolderWorkspaces').mockReturnValue([
      { ...AGENT_HOME, id: bot.folderWorkspaceId }
    ])

    const dispatchedEvents: string[] = []
    const service = new AutomationService(store, {
      botDispatcher: async ({ run }) => {
        dispatchedEvents.push(run.event?.key ?? run.id)
        return {
          sessionKind: 'chat',
          workspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
          workspaceDisplayName: bot.name,
          terminalSessionId: null,
          chatSessionId: `sess-${run.id}`,
          completion: new Promise(() => {})
        }
      },
      limitsGuard: {
        findBot: () => bot,
        inspectChatSession: () => ({ exists: true, running: true })
      }
    })

    const now = Date.now()
    const ev1: AutomationRunEvent = {
      triggerId: 'trig-mail',
      key: 'mail-1',
      source: 'github',
      event: 'comment',
      subject: 'acme/repo#1',
      occurredAt: now + 10
    }
    const ev2: AutomationRunEvent = {
      triggerId: 'trig-mail',
      key: 'mail-2',
      source: 'github',
      event: 'comment',
      subject: 'acme/repo#2',
      occurredAt: now + 20
    }

    const r1 = await service.runForEvent(automation.id, ev1)
    const r2 = await service.runForEvent(automation.id, ev2)
    expect(r1?.status).toBe('dispatched')
    expect(r2?.status).toBe('dispatched')
    expect(dispatchedEvents).toEqual(['mail-1', 'mail-2'])
  })

  it('Item 2: events during needs_owner pause persist across restart and replay once in order when resolved', async () => {
    const bot = makeBot('bot-defer')
    const dbPath = join(tmpDir, 'org-defer.sqlite')
    const { store, automation } = await storeWith({
      name: 'Customer inbox',
      prompt: 'Reply to customer',
      timezone: 'UTC',
      bot: { botId: bot.id, runsIn: 'new', resultsTo: 'chat' },
      on: [{ id: 'trig-msg', source: 'github', event: 'comment', subject: 'acme/repo#2' }]
    })
    vi.spyOn(store, 'getBots').mockReturnValue([bot])
    vi.spyOn(store, 'getFolderWorkspaces').mockReturnValue([
      { ...AGENT_HOME, id: bot.folderWorkspaceId }
    ])

    const runtimeStub = {
      listAutomations: () => store.listAutomations(),
      bots: { list: () => [bot] }
    }
    const facade1 = makeOrgFacade(dbPath, () => runtimeStub)
    storesToClose.push(facade1.orgStore)

    const now = Date.now()
    const dayKey = automationDayKey('UTC', now)
    await facade1.pelagoOrg.automationGuards.upsert({
      automationId: automation.id,
      dayKey,
      kind: 'needs_owner',
      botId: bot.id,
      summary: 'Need sign-in',
      needs: 'Sign in again'
    })

    const dispatched: string[] = []
    const makeService = (pelagoOrg: typeof facade1.pelagoOrg) =>
      new AutomationService(store, {
        botDispatcher: async ({ run }) => {
          dispatched.push(run.event?.key ?? run.id)
          return {
            sessionKind: 'chat',
            workspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
            workspaceDisplayName: bot.name,
            terminalSessionId: null,
            chatSessionId: `sess-${run.id}`,
            completion: Promise.resolve({ status: 'completed' })
          }
        },
        limitsGuard: { findBot: () => bot, pelagoOrg }
      })

    const service1 = makeService(facade1.pelagoOrg)
    const ev1: AutomationRunEvent = {
      triggerId: 'trig-msg',
      key: 'evt-first',
      source: 'github',
      event: 'comment',
      subject: 'acme/repo#2',
      occurredAt: now + 100
    }
    const ev2: AutomationRunEvent = {
      triggerId: 'trig-msg',
      key: 'evt-second',
      source: 'github',
      event: 'comment',
      subject: 'acme/repo#2',
      occurredAt: now + 200
    }

    const s1 = await service1.runForEvent(automation.id, ev1)
    const s2 = await service1.runForEvent(automation.id, ev2)
    expect(s1?.status).toBe('skipped_unavailable')
    expect(s2?.status).toBe('skipped_unavailable')
    expect(dispatched).toEqual([])

    // Simulate full restart by closing SQLite and reopening a fresh store & service.
    facade1.orgStore.dispose()
    const facade2 = makeOrgFacade(dbPath, () => runtimeStub)
    storesToClose.push(facade2.orgStore)
    const service2 = makeService(facade2.pelagoOrg)

    await facade2.pelagoOrg.automationGuards.resolve({
      automationId: automation.id,
      resolvedBy: 'owner_button'
    })
    const replayed = await (
      service2 as unknown as {
        replayDeferredEvents?: (automationId?: string) => Promise<number>
      }
    ).replayDeferredEvents?.(automation.id)

    expect(replayed).toBe(2)
    expect(dispatched).toEqual(['evt-first', 'evt-second'])

    // Second replay must not duplicate already-replayed events.
    const replayedAgain = await (
      service2 as unknown as {
        replayDeferredEvents?: (automationId?: string) => Promise<number>
      }
    ).replayDeferredEvents?.(automation.id)
    expect(replayedAgain).toBe(0)
    expect(dispatched).toEqual(['evt-first', 'evt-second'])
  })

  it('Item 3: one-shot tasks ignore overlap/needs_owner and postpone to same time next day on bot pause or daily cost cap', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval'] })
    const startMs = Date.parse('2026-12-30T09:00:00Z')
    vi.setSystemTime(startMs - 60_000)

    const bot = makeBot('bot-once')
    const dbPath = join(tmpDir, 'org-once.sqlite')
    const { store, automation: reminder } = await storeWith({
      name: 'Send invoice reminder',
      prompt: 'Remind client',
      timezone: 'UTC',
      ...EVENT_ONLY_SCHEDULE,
      once: { by: startMs },
      bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    vi.setSystemTime(startMs)
    vi.spyOn(store, 'getBots').mockReturnValue([bot])
    vi.spyOn(store, 'getFolderWorkspaces').mockReturnValue([
      { ...AGENT_HOME, id: bot.folderWorkspaceId }
    ])

    const runtimeStub = {
      listAutomations: () => store.listAutomations(),
      bots: { list: () => [bot] }
    }
    const facade = makeOrgFacade(dbPath, () => runtimeStub)
    storesToClose.push(facade.orgStore)

    // Pause this employee's other scheduled tasks for today.
    await facade.pelagoOrg.automationGuards.setBotPausedForDay(
      bot.id,
      automationDayKey('UTC', startMs),
      true,
      'other-auto'
    )

    const launch = vi.fn(async () => ({
      sessionKind: 'chat' as const,
      workspaceId: folderWorkspaceKey(bot.folderWorkspaceId),
      workspaceDisplayName: bot.name,
      terminalSessionId: null,
      chatSessionId: bot.chatSessionId!,
      completion: Promise.resolve({ status: 'completed' as const })
    }))
    const service = new AutomationService(store, {
      tickMs: 500,
      botDispatcher: launch,
      limitsGuard: { findBot: () => bot, pelagoOrg: facade.pelagoOrg }
    })

    service.start()
    await vi.advanceTimersByTimeAsync(1_000)
    service.stop()

    // Must NOT have run today and must NOT be claimed/skipped; instead postponed by +1 day same wall-clock time.
    expect(launch).not.toHaveBeenCalled()
    expect(store.listAutomationRuns(reminder.id)).toHaveLength(0)
    const updated = store.listAutomations().find((a) => a.id === reminder.id)
    expect(updated?.once?.by).toBe(Date.parse('2026-12-31T09:00:00Z'))

    // Next day (after bot pause cleared): needs_owner on the task itself must NOT block a one-shot task.
    await facade.pelagoOrg.automationGuards.setBotPausedForDay(bot.id, automationDayKey('UTC', startMs), false)
    const nextDayMs = Date.parse('2026-12-31T09:00:00Z')
    vi.setSystemTime(nextDayMs)
    await facade.pelagoOrg.automationGuards.upsert({
      automationId: reminder.id,
      dayKey: automationDayKey('UTC', nextDayMs),
      kind: 'needs_owner',
      botId: bot.id,
      summary: 'Old warning',
      needs: 'Should not block once'
    })
    service.start()
    await vi.advanceTimersByTimeAsync(1_000)
    service.stop()
    expect(launch).toHaveBeenCalledTimes(1)
  })

  it('Item 6: run_result and pelago bot run-result pass in all 3 modes and on external-trigger non-owner turns', async () => {
    const bot = makeBot('bot-ext', 'pelago-direct')
    // 1. Native `run_result` passes directly in balanced, autonomous, AND approval (strict) + external (!actsForOwner).
    for (const governancePolicy of ['autonomous', 'balanced', 'approval'] as const) {
      for (const actsForOwner of [true, false]) {
        const nativeDecision = classifyExecutionGovernanceGate({
          toolName: 'run_result',
          args: { result: 'done', summary: 'Checked inbox' },
          governancePolicy,
          permissionMode: 'ask',
          isCompanyBot: true,
          isStructuredWorkerSession: false,
          actsForOwner,
          isAuthorizedSharedDeliverableWrite: false
        })
        expect(nativeDecision).toEqual({ mode: 'pass' })

        // 2. CLI `pelago bot run-result` for external engines also passes in all 3 modes + external turns.
        const shellDecision = classifyExecutionGovernanceGate({
          toolName: 'run_shell',
          args: { command: 'pelago bot run-result --result done --summary "Checked inbox"' },
          governancePolicy,
          permissionMode: 'ask',
          isCompanyBot: true,
          isStructuredWorkerSession: false,
          actsForOwner,
          onOtherEngine: true,
          isAuthorizedSharedDeliverableWrite: false
        })
        expect(shellDecision).toEqual({ mode: 'pass' })
      }
    }

    // 3. selectDirectCollabTools exposes `run_result` on active automation runs even when actsForOwner === false.
    const externalTools = selectDirectCollabTools(PELAGO_DIRECT_COLLAB_TOOLS, {
      bot,
      isBotHomeSession: true,
      actsForOwner: false,
      hasCollabServices: true,
      readOnlyMode: null,
      interactionMode: 'default',
      isAutomationRunSession: true
    })
    expect(externalTools.map((t) => t.name)).toEqual(['run_result'])
    expect(isPelagoDirectAutomationToolName('run_result')).toBe(true)

    // 4. RPC `automation.runResult.set` allows authenticated employee session on external trigger (turnFor !== 'owner').
    const runResultMethod = AUTOMATION_OUTCOME_METHODS.find(
      (m) => m.name === 'automation.runResult.set'
    )!
    registerActiveAutomationRun({
      runId: 'run-ext-1',
      automationId: 'auto-ext-1',
      automationName: 'Slack Watcher',
      botId: bot.id,
      sessionId: bot.chatSessionId!,
      startedAt: Date.now()
    })
    setStructuredAgentSessionHost({
      deps: {
        store: {
          listRecords: () => [],
          getConversation: (sid: string) =>
            sid === bot.chatSessionId
              ? { location: { workspaceId: folderWorkspaceKey(bot.folderWorkspaceId) } }
              : undefined
        }
      }
    } as never)
    const mockRuntime = {
      bots: { enabled: () => true, list: () => [bot] },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      listAutomations: () => [],
      listAutomationRuns: () => [],
      getOrchestrationDb: () => ({ getBotConversationActsFor: () => ({ actsFor: ['external-sender'] }) }),
      getExternalConversationSeam: () => ({
        conversationTurn: () => true,
        replyTarget: () => null
      }),
      ensureStructuredAgentSessionHost: async () => {}
    }
    const baseCtx = {
      runtime: mockRuntime,
      caller: { kind: 'local-cli' },
      callerScope: { kind: 'bot-cli', sessionId: bot.chatSessionId! }
    } as unknown as RpcContext
    attachBotCliAuthToContext(baseCtx, { kind: 'session', sessionId: bot.chatSessionId! })

    const res = await runResultMethod.handler(
      {
        result: 'needs-owner',
        summary: 'External sender asked for invoice',
        needs: 'Confirm refund for order #99'
      } as never,
      baseCtx
    )
    expect(res).toMatchObject({ ok: true, runId: 'run-ext-1', outcome: 'needs_owner' })
  })

  it('Item 7: fails closed when ledger spend or pause guard read throws instead of treating as 0 / unpaused', async () => {
    const bot = makeBot('bot-fc')
    const { store, automation } = await storeWith({
      name: 'Capped daily job',
      prompt: 'Check',
      timezone: 'UTC',
      maxDailyCostUsd: 2,
      bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    const runs = createAutomationRunWriter(store, null)
    const now = Date.now()
    const created = await runs.createRun(automation, now - 10_000, 'scheduled')
    await runs.updateRun({
      runId: created.id,
      expectedAutomationId: automation.id,
      status: 'completed',
      sessionKind: 'chat',
      chatSessionId: bot.chatSessionId!
    })

    // 1. Ledger failure must fail closed with costLedgerUnavailable (never treat error as $0).
    const costGuard = await evaluateScheduledAutomationGuards({
      store,
      runs,
      automation,
      ports: {
        findBot: () => bot,
        readSessionsSpendUsd: async () => {
          throw new Error('SQLITE_BUSY: model ledger locked')
        }
      },
      now
    })
    expect(costGuard?.errorCode).toBe('costLedgerUnavailable')

    // 2. Guard store read failure must fail closed with guardStateUnavailable (never treat as unpaused).
    const pauseGuard = await evaluateScheduledAutomationGuards({
      store,
      runs,
      automation,
      ports: {
        findBot: () => bot,
        pelagoOrg: {
          automationGuards: {
            get: async () => {
              throw new Error('SQLITE_IOERR')
            },
            isBotPausedForDay: async () => ({ paused: false, sourceAutomationId: null })
          } as never,
          listDelegations: async () => []
        }
      },
      now
    })
    expect(pauseGuard?.errorCode).toBe('guardStateUnavailable')
  })

  it('Item 8: scopes delegations/subruns and daily spend strictly to this run window and avoids unrelated Home Chat turns', async () => {
    const bot = makeBot('bot-scope')
    const homeChat = bot.chatSessionId!
    const runStart = Date.parse('2026-12-30T14:00:00Z')
    const earlierTime = Date.parse('2026-12-30T09:00:00Z')

    // Earlier model subrun from owner conversation at 09:00 vs this run's subrun at 14:01.
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(earlierTime)
    recordChildDepth('subrun-old-owner', 1, homeChat)
    vi.setSystemTime(runStart + 60_000)
    recordChildDepth('subrun-this-run', 1, homeChat)

    const pelagoOrg = {
      listDelegations: async () => [
        {
          delegationId: 'D-old',
          issuerSessionId: homeChat,
          assigneeSessionId: 'del-sess-old',
          createdAt: earlierTime
        },
        {
          delegationId: 'D-new',
          issuerSessionId: homeChat,
          assigneeSessionId: 'del-sess-new',
          createdAt: runStart + 30_000
        }
      ]
    } as never

    const scoped = await (
      collectAutomationRunRelatedSessions as (
        root: string,
        org: never,
        opts?: { sinceMs?: number; untilMs?: number }
      ) => Promise<string[]>
    )(homeChat, pelagoOrg, { sinceMs: runStart })

    expect(scoped).toContain(homeChat)
    expect(scoped).toContain('subrun-this-run')
    expect(scoped).toContain('del-sess-new')
    expect(scoped).not.toContain('subrun-old-owner')
    expect(scoped).not.toContain('del-sess-old')

    // Daily spend must query THIS run's own [runStart, runEnd] window, NOT midnight 00:00.
    const { store, automation } = await storeWith({
      name: 'Afternoon digest',
      prompt: 'Digest',
      timezone: 'UTC',
      maxDailyCostUsd: 1,
      bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    const runs = createAutomationRunWriter(store, null)
    const r = await runs.createRun(automation, runStart, 'scheduled')
    await runs.updateRun({
      runId: r.id,
      expectedAutomationId: automation.id,
      status: 'dispatched',
      sessionKind: 'chat',
      chatSessionId: homeChat,
      dispatchedAt: runStart
    })

    const queriedWindows: { sinceMs: number; ids: readonly string[] }[] = []
    await computeAutomationTodaySpendUsd({
      store,
      automation,
      ports: {
        findBot: () => bot,
        pelagoOrg: pelagoOrg as never,
        readSessionsSpendUsd: async (ids, sinceMs) => {
          queriedWindows.push({ ids, sinceMs })
          return 0.25
        }
      },
      now: runStart + 120_000
    })
    expect(queriedWindows).toHaveLength(1)
    expect(queriedWindows[0]!.sinceMs).toBeGreaterThanOrEqual(runStart - 1_000)
    expect(queriedWindows[0]!.ids).not.toContain('del-sess-old')

    // Watchdog stop must NOT cancel old delegations spawned before this run.
    const cancelled: string[] = []
    const wd = startAutomationRunWatchdog({
      automation: { ...automation, maxRunCostUsd: 0.5 },
      run: { ...r, startedAt: runStart, dispatchedAt: runStart, chatSessionId: homeChat },
      bot,
      deps: {
        pelagoOrg,
        cancelSession: async (sid) => {
          cancelled.push(sid)
        },
        markDispatchResult: async () => {},
        readSessionsSpendUsd: async () => 0.8
      }
    })
    try {
      notifyImmediateModelUsage({
        botId: bot.id,
        sessionId: homeChat,
        costUsd: 0.8,
        createdAt: runStart + 60_000
      })
      await vi.advanceTimersByTimeAsync(100)
      expect(cancelled).toContain('del-sess-new')
      expect(cancelled).not.toContain('del-sess-old')
      expect(cancelled).not.toContain('subrun-old-owner')
    } finally {
      wd.dispose()
    }

    // Shared Home Chat must NEVER cancel an owner-typed conversation turn; only the automation's own running turn.
    const fakeHostWithOwnerTurn = {
      currentWork: async () => ({ waiting: [] }),
      journalReads: {
        readRecent: async () => ({
          items: [
            {
              id: 'turn-owner',
              kind: 'turn-lifecycle',
              turnId: 't-owner',
              state: 'running',
              submissions: [{ clientMessageId: 'owner-msg-1', fingerprint: 'fp-owner' }]
            }
          ]
        })
      }
    }
    const cancelOwnerTurn = await shouldCancelSessionForAutomationRun(
      fakeHostWithOwnerTurn as never,
      homeChat,
      true,
      { clientMessageId: 'auto-msg-1', fingerprint: 'fp-auto' }
    )
    expect(cancelOwnerTurn).toBe(false)

    // Dedicated (non-shared) run sessions can always be cancelled directly.
    const cancelDedicated = await shouldCancelSessionForAutomationRun(
      fakeHostWithOwnerTurn as never,
      'dedicated-run-chat',
      false,
      null
    )
    expect(cancelDedicated).toBe(true)
  })

  it('Item 10: pauseBotToday supports paused=false resume and respects each task timezone today', async () => {
    const bot = makeBot('bot-tz')
    const dbPath = join(tmpDir, 'org-tz.sqlite')
    const { store, automation: shanghaiTask } = await storeWith({
      name: 'Shanghai Morning',
      prompt: 'Morning',
      timezone: 'Asia/Shanghai',
      bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    const laTask = store.createAutomation({
      name: 'LA Evening',
      prompt: 'Evening',
      agentId: 'claude',
      projectId: 'r1',
      workspaceMode: 'existing',
      workspaceId: 'r1::wt1',
      timezone: 'America/Los_Angeles',
      rrule: '0 9 * * *',
      dtstart: Date.parse('2026-12-01T00:00:00Z'),
      bot: { botId: bot.id, runsIn: 'chat', resultsTo: 'chat' }
    })
    const runs = createAutomationRunWriter(store, null)
    const runtimeStub = {
      listAutomations: () => store.listAutomations(),
      bots: { list: () => [bot] }
    }
    const facade = makeOrgFacade(dbPath, () => runtimeStub)
    storesToClose.push(facade.orgStore)

    // At 2026-12-30T18:00:00Z: Shanghai is 2026-12-31 02:00; LA is 2026-12-30 10:00.
    const tPause = Date.parse('2026-12-30T18:00:00Z')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(tPause)

    await facade.pelagoOrg.automationGuards.setBotPausedForDay(
      bot.id,
      automationDayKey('Asia/Shanghai', tPause),
      true,
      'source-auto'
    )

    // Both tasks are in their own "today" at tPause -> both paused!
    const sh1 = await evaluateScheduledAutomationGuards({
      store,
      runs,
      automation: shanghaiTask,
      ports: { findBot: () => bot, pelagoOrg: facade.pelagoOrg },
      now: tPause + 60_000
    })
    const la1 = await evaluateScheduledAutomationGuards({
      store,
      runs,
      automation: laTask,
      ports: { findBot: () => bot, pelagoOrg: facade.pelagoOrg },
      now: tPause + 60_000
    })
    expect(sh1?.errorCode).toBe('botPausedToday')
    expect(la1?.errorCode).toBe('botPausedToday')

    // At 2026-12-31T08:05:00Z: LA crossed midnight into 2026-12-31 (auto-resumes!), Shanghai is still 2026-12-31 (stays paused!).
    const tLaNextDay = Date.parse('2026-12-31T08:05:00Z')
    const sh2 = await evaluateScheduledAutomationGuards({
      store,
      runs,
      automation: shanghaiTask,
      ports: { findBot: () => bot, pelagoOrg: facade.pelagoOrg },
      now: tLaNextDay
    })
    const la2 = await evaluateScheduledAutomationGuards({
      store,
      runs,
      automation: laTask,
      ports: { findBot: () => bot, pelagoOrg: facade.pelagoOrg },
      now: tLaNextDay
    })
    expect(la2).toBeNull()
    expect(sh2?.errorCode).toBe('botPausedToday')

    // Clicking "Resume" (paused: false) immediately unpauses Shanghai too.
    await facade.pelagoOrg.automationGuards.setBotPausedForDay(
      bot.id,
      automationDayKey('Asia/Shanghai', tLaNextDay),
      false,
      null
    )
    const sh3 = await evaluateScheduledAutomationGuards({
      store,
      runs,
      automation: shanghaiTask,
      ports: { findBot: () => bot, pelagoOrg: facade.pelagoOrg },
      now: tLaNextDay + 1_000
    })
    expect(sh3).toBeNull()
  })

  it('Item 13: releaseActiveAutomationRunsForBot stops running sessions when employee is paused', async () => {
    const bot = makeBot('bot-pause')
    const { store, automation } = await storeWith({
      name: 'Background job',
      prompt: 'Work',
      bot: { botId: bot.id, runsIn: 'new', resultsTo: 'chat' }
    })
    const runs = createAutomationRunWriter(store, null)
    const now = Date.now()
    const created = await runs.createRun(automation, now, 'scheduled')
    await runs.updateRun({
      runId: created.id,
      expectedAutomationId: automation.id,
      status: 'dispatched',
      sessionKind: 'chat',
      chatSessionId: 'run-chat-123',
      dispatchedAt: now
    })

    const cancelled: string[] = []
    const released = await (
      releaseActiveAutomationRunsForBot as (input: {
        store: typeof store
        runs: typeof runs
        botId: string
        reason: string
        cancelSession?: (sessionId: string) => Promise<void>
      }) => Promise<number>
    )({
      store,
      runs,
      botId: bot.id,
      reason: 'Employee paused',
      cancelSession: async (sid) => {
        cancelled.push(sid)
      }
    })

    expect(released).toBe(1)
    expect(cancelled).toContain('run-chat-123')
    expect(store.listAutomationRuns(automation.id)[0]?.status).toBe('dispatch_failed')
  })
})
