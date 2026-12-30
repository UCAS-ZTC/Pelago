// Round 2 reproduction & regression tests for Part II (Global Automation Emergency Stop):
// 1) Resume requires explicit resumeHeldMode when held items exist (+ governance proposals carry it)
// 2) Persisted replaying_held survives restart and resumes sequential replay on startup
// 3) runOnceDue does not race with overdue one-shot reminders held for sequential replay
// 4) stopRunningAutomaticWork passes sinceMs so earlier owner delegations in Home Chat are untouched
// 5) Owner chats, owner delegations, unknown-origin chats & owner subruns continue across restart while stopped;
//    only automatic-origin sessions are blocked, and held automatic subruns deliver after resume
// 6) automation.emergencyStop.get / status hides held-item titles from plain employees & managers
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Automation } from '../../shared/automations/automation-definition'
import {
  EMERGENCY_STOP_EVENT_REASON,
  EMERGENCY_STOP_ONCE_REASON
} from '../../shared/automations/automation-emergency-stop'
import type { Bot } from '../../shared/bot-types'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { createPelagoAutomationGuardHostOps } from '../bots/pelago-org/pelago-automation-guard-host-ops'
import { inProcessPelagoOrg } from '../bots/pelago-org/pelago-org-ops'
import { applyApprovedPelagoProposal } from '../bots/pelago-org/pelago-governance-executor'
import {
  clearModelSubrunRegistryForTests,
  registerSubrunRecord
} from '../bots/pelago-model-routing/pelago-model-subrun-registry'
import { bindHostModelLedgerWorker } from '../bots/pelago-model-routing/pelago-model-ledger-singleton'
import { continueStructuredAgentSessionsAtLaunch } from '../runtime/agent-session/lifecycle/structured-agent-session-launch-continuation'
import { StructuredAgentSessionUsageLimitContinue } from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-continue'
import { AUTOMATION_UNIFIED_RUNS_METHODS } from '../runtime/rpc/methods/automations/automation-unified-runs-methods'
import { attachBotCliAuthToContext } from '../runtime/rpc/server/bot-cli-auth-tokens'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { runDueAutomations } from './automation-due-runs'
import type { AutomationTriggerRunContext } from './automation-trigger-runs'
import { executeAutomationEmergencyStop } from './emergency-stop/automation-emergency-stop-service'
import {
  resumeEmergencyStopReplayOnStartup,
  stopRunningAutomaticWork
} from './emergency-stop/automation-emergency-stop-actions'

let dir: string
let dbPath: string
let orgStore: PelagoOrgStore

const CHIEF_BOT = { id: 'bot-chief', name: 'Chief', folderWorkspaceId: 'fw-chief', chatSessionId: 'sess-chief-home', org: { role: 'chief' } } as unknown as Bot
const LEAD_BOT = { id: 'bot-lead', name: 'Lead', folderWorkspaceId: 'fw-lead', chatSessionId: 'sess-lead-home', org: { role: 'lead', managerBotId: 'bot-chief' } } as unknown as Bot
const MEMBER_BOT = { id: 'bot-member', name: 'Alice', folderWorkspaceId: 'fw-member', chatSessionId: 'sess-alice-home', org: { role: 'member', managerBotId: 'bot-lead' } } as unknown as Bot

function makeAuto(overrides: Partial<Automation> & { id: string }): Automation {
  return {
    name: 'Check',
    prompt: 'Do check',
    enabled: true,
    timezone: 'UTC',
    rrule: 'FREQ=HOURLY;INTERVAL=1',
    dtstart: 1_760_000_000_000,
    nextRunAt: 1_760_000_000_000,
    createdAt: 1_759_990_000_000,
    updatedAt: 1_759_990_000_000,
    ...overrides
  } as unknown as Automation
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-estop-r2-'))
  dbPath = join(dir, 'pelago-org.sqlite')
  orgStore = PelagoOrgStore.open(dbPath)
})

afterEach(() => {
  clearModelSubrunRegistryForTests()
  bindHostModelLedgerWorker(null)
  orgStore.dispose()
  rmSync(dir, { recursive: true, force: true })
})

describe('Global Automation Emergency Stop — Round 2 fixes', () => {
  it('Item 1: refuses to resume when held items exist and resumeHeldMode is omitted (never silently discards or deletes reminders)', async () => {
    const now = 1_760_000_100_000
    const onceAuto = makeAuto({
      id: 'once-keep',
      name: 'Important Reminder',
      once: { by: now - 30_000 },
      nextRunAt: now - 30_000
    })
    const deleteSpy = vi.fn()
    const guards = createPelagoAutomationGuardHostOps({
      hasActiveStore: async () => true,
      hasActiveStoreStrict: async () => true,
      store: () => inProcessPelagoOrg(() => orgStore),
      runtime: () => runtime,
      notify: () => {}
    })
    const runtime = {
      listAutomations: () => [onceAuto],
      listAutomationRuns: () => [],
      requireStore: () => ({
        listAutomations: () => [onceAuto],
        advanceAutomationNextRuns: vi.fn(),
        deleteAutomation: deleteSpy,
        flushPendingOrThrowAsync: async () => {}
      }),
      pelagoOrg: {
        automationGuards: guards,
        recordAudit: vi.fn(async () => ({ auditId: 'A-1' })),
        listAudits: vi.fn(async () => [])
      },
      notifyAutomationsChanged: vi.fn(),
      notifyBotsChanged: vi.fn()
    } as unknown as OrcaRuntimeService

    orgStore.writeAutomationEmergencyStop({ stopped: true, actorKind: 'owner', reason: 'Freeze' })
    orgStore.enqueueDeferredAutomationEvent({
      automationId: 'auto-ev',
      eventKey: 'ev-1',
      eventJson: JSON.stringify({ key: 'ev-1' }),
      reason: EMERGENCY_STOP_EVENT_REASON
    })

    // Resume without resumeHeldMode -> MUST NOT resume, MUST NOT delete onceAuto, MUST return held list!
    const res = await executeAutomationEmergencyStop(
      runtime,
      { actorKind: 'owner' },
      { stopped: false }
    )
    expect(res.ok).toBe(false)
    expect((res as { needsHeldChoice?: boolean }).needsHeldChoice).toBe(true)
    expect(res.state.stopped).toBe(true)
    expect(res.state.heldCount).toBeGreaterThanOrEqual(1)
    expect(res.state.heldItems.some((item) => item.title === 'Important Reminder')).toBe(true)
    expect(deleteSpy).not.toHaveBeenCalled()
    expect(orgStore.readAutomationEmergencyStop().stopped).toBe(true)

    // Executing an approved legacy proposal missing resumeHeldMode while held items exist MUST NOT discard!
    await expect(
      applyApprovedPelagoProposal(runtime, {
        proposalId: 'P-resume-missing-mode',
        actorBotId: CHIEF_BOT.id,
        actorBotName: CHIEF_BOT.name,
        approverBotId: null,
        delegationId: null,
        action: 'automation.emergency_resume',
        targetId: 'global',
        summary: 'Resume automatic runs',
        reason: null,
        payloadJson: JSON.stringify({ stopped: false }),
        status: 'approved',
        decisionNote: null,
        createdAt: now,
        decidedAt: now
      } as never)
    ).rejects.toThrow(/sequential|discard/i)
    expect(deleteSpy).not.toHaveBeenCalled()
    expect(orgStore.readAutomationEmergencyStop().stopped).toBe(true)
  })

  it('Item 2: persists replayingHeld in SQLite across restart and resumes remaining held items on startup', async () => {
    orgStore.writeAutomationEmergencyStop({ stopped: false, actorKind: 'owner', replayingHeld: true })
    orgStore.enqueueDeferredAutomationEvent({
      automationId: 'auto-1',
      eventKey: 'ev-restart-1',
      eventJson: JSON.stringify({
        triggerId: 't1',
        key: 'ev-restart-1',
        source: 'github',
        event: 'push',
        subject: 'r',
        occurredAt: 1_760_000_000_000
      }),
      reason: EMERGENCY_STOP_EVENT_REASON
    })

    // Close & reopen DB (simulating restart mid-replay).
    orgStore.dispose()
    orgStore = PelagoOrgStore.open(dbPath)
    const afterRestart = orgStore.readAutomationEmergencyStop()
    expect(afterRestart.replayingHeld).toBe(true)

    const replayedKeys: string[] = []
    const guards = createPelagoAutomationGuardHostOps({
      hasActiveStore: async () => true,
      hasActiveStoreStrict: async () => true,
      store: () => inProcessPelagoOrg(() => orgStore),
      runtime: () => runtime,
      notify: () => {}
    })
    const runtime = {
      listAutomations: () => [makeAuto({ id: 'auto-1', name: 'Push Sync' })],
      listAutomationRuns: () => [],
      pelagoOrg: { automationGuards: guards },
      runAutomationForEvent: async (
        _id: string,
        ev: { key: string },
        opts?: { claimReplay?: () => Promise<boolean> }
      ) => {
        await opts?.claimReplay?.()
        replayedKeys.push(ev.key)
        return { id: 'run-replayed', status: 'completed' }
      },
      notifyAutomationsChanged: vi.fn(),
      notifyBotsChanged: vi.fn()
    } as unknown as OrcaRuntimeService

    const count = await resumeEmergencyStopReplayOnStartup(runtime)
    expect(count).toBe(1)
    expect(replayedKeys).toEqual(['ev-restart-1'])
    expect(orgStore.readAutomationEmergencyStop().replayingHeld).toBe(false)
  })

  it('Item 3: runOnceDue skips one-shot reminders that are held in the sequential replay queue', async () => {
    const now = 1_760_000_100_000
    const onceA = makeAuto({ id: 'once-a', name: 'Reminder A', once: { by: now - 10_000 }, nextRunAt: now - 10_000 })
    const onceB = makeAuto({ id: 'once-b', name: 'Reminder B', once: { by: now - 5_000 }, nextRunAt: now - 5_000 })

    orgStore.enqueueDeferredAutomationEvent({
      automationId: 'once-a',
      eventKey: `once:once-a:${now - 10_000}`,
      eventJson: JSON.stringify({ kind: 'once', automationId: 'once-a', automationName: 'Reminder A', dueAt: now - 10_000 }),
      reason: EMERGENCY_STOP_ONCE_REASON
    })
    orgStore.enqueueDeferredAutomationEvent({
      automationId: 'once-b',
      eventKey: `once:once-b:${now - 5_000}`,
      eventJson: JSON.stringify({ kind: 'once', automationId: 'once-b', automationName: 'Reminder B', dueAt: now - 5_000 }),
      reason: EMERGENCY_STOP_ONCE_REASON
    })

    const createRunSpy = vi.fn(async () => ({ id: 'run-race', status: 'pending' }))
    const dispatchSpy = vi.fn()
    await runDueAutomations({
      ctx: {
        store: {
          listAutomations: () => [onceA, onceB],
          listAutomationRuns: () => [],
          getAutomationScheduleSpreadMs: () => 0
        },
        runs: { createRun: createRunSpy, updateRun: vi.fn(), repeatSkip: vi.fn(), foldEvent: vi.fn() },
        inLane: (_id, op) => op(),
        resolveTarget: () => ({}),
        describeRefusal: async () => null,
        checkScheduledGuards: async () => null,
        isOnceHeldForSequentialReplay: async (id: string) =>
          orgStore
            .listPendingDeferredEventsByReasonPrefix(EMERGENCY_STOP_ONCE_REASON)
            .some((row) => row.automationId === id),
        launch: dispatchSpy,
        dispatch: dispatchSpy
      } as unknown as AutomationTriggerRunContext,
      now,
      isActive: () => true,
      captureTarget: (a) => a
    })

    expect(createRunSpy).not.toHaveBeenCalled()
    expect(dispatchSpy).not.toHaveBeenCalled()
  })

  it('Item 4: stopRunningAutomaticWork passes sinceMs so earlier owner delegations in the same Home Chat are NOT canceled', async () => {
    const T1_OWNER = 1_760_000_000_000
    const T2_AUTO_START = 1_760_000_120_000
    const T3_AUTO_CHILD = 1_760_000_125_000

    // Earlier owner delegation issued from Alice's Home Chat long before the scheduled task started.
    orgStore.createDelegation(
      {
        issuerBotId: null,
        issuerSessionId: 'sess-alice-home',
        assigneeBotId: 'bot-lead',
        assigneeSessionId: 'sess-owner-delegated-earlier',
        title: 'Owner face-to-face task',
        body: 'Do this for me'
      },
      T1_OWNER
    )
    // Later delegation spawned during the scheduled task run.
    orgStore.createDelegation(
      {
        issuerBotId: 'bot-member',
        issuerSessionId: 'sess-alice-home',
        assigneeBotId: 'bot-lead',
        assigneeSessionId: 'sess-auto-spawned-child',
        title: 'Auto subtask',
        body: 'Spawned by scheduled run'
      },
      T3_AUTO_CHILD
    )

    const canceledSessionIds: string[] = []
    const { setStructuredAgentSessionHost } = await import(
      '../native-chat/agent-session-wire/host/structured-agent-session-registry'
    )
    setStructuredAgentSessionHost({
      deps: {
        store: {
          getRecord: (sid: string) => ({
            sessionId: sid,
            lease: { runtimeFence: 1 }
          })
        }
      },
      cancel: vi.fn(async (_caller: unknown, req: { envelope: { sessionId: string } }) => {
        canceledSessionIds.push(req.envelope.sessionId)
      })
    } as never)

    try {
      const runtime = {
        bots: { list: () => [MEMBER_BOT, LEAD_BOT] },
        listAutomationRuns: () => [
          {
            id: 'run-home-chat',
            automationId: 'auto-1',
            trigger: 'scheduled',
            status: 'dispatched',
            sessionKind: 'chat',
            chatSessionId: 'sess-alice-home',
            startedAt: T2_AUTO_START,
            dispatchedAt: T2_AUTO_START,
            createdAt: T2_AUTO_START
          }
        ],
        pelagoOrg: {
          listDelegations: async () => orgStore.listDelegations({ limit: 200 })
        },
        markAutomationDispatchResult: vi.fn(async () => ({}))
      } as unknown as OrcaRuntimeService

      await stopRunningAutomaticWork(runtime, 'Stopped')
      expect(canceledSessionIds).toContain('sess-auto-spawned-child')
      expect(canceledSessionIds).not.toContain('sess-owner-delegated-earlier')
    } finally {
      setStructuredAgentSessionHost(null)
    }
  })

  it('Item 5: while stopped, restart continuation & usage-limit continue ONLY block automatic-origin sessions and let owner/unknown-origin chats proceed', async () => {
    const continuedByLaunch: string[][] = []
    const candidates = [
      { sessionId: 'sess-owner-chat', recordedAt: 1_500 },
      { sessionId: 'sess-auto-sched', recordedAt: 1_500 },
      { sessionId: 'sess-unknown', recordedAt: 1_500 }
    ]
    const launchRes = await continueStructuredAgentSessionsAtLaunch({
      restartResume: {
        adoptCrashCuts: vi.fn(async () => 0),
        continueAfterRestart: vi.fn(async (ids?: readonly string[]) => {
          continuedByLaunch.push([...(ids ?? [])])
          return {
            continued: (ids ?? []).map((sessionId) => ({ sessionId, outcome: 'continued' as const }))
          }
        }),
        passOverAutomatic: vi.fn(async () => {}),
        list: async () => candidates as never,
        listFailures: async () => []
      },
      store: { listHeldSessionIds: () => [], replacedRuntime: () => undefined },
      startedAt: 2_000,
      previousRunStartedAt: async () => 1_000,
      resumeWorkOnRestart: () => true,
      isEmergencyStopped: async () => true,
      isAutomaticSession: async (sessionId: string) => sessionId === 'sess-auto-sched'
    } as never)

    expect(launchRes.continued.has('sess-owner-chat')).toBe(true)
    expect(launchRes.continued.has('sess-unknown')).toBe(true)
    expect(launchRes.continued.has('sess-auto-sched')).toBe(false)

    // Usage-limit auto-continue: owner chat still sends; automatic session is skipped.
    const sentSessions: string[] = []
    const now = 30_000
    const cut = { resetsAt: 5_000, turnEndedAt: 1_000, fence: 1, turnItemId: 't-1', chain: 0 }
    const usageContinue = new StructuredAgentSessionUsageLimitContinue({
      host: {
        logger: { info: () => {}, warn: () => {}, error: () => {} },
        launchAccountHome: async () => null,
        usageLimitAutoContinue: {
          isEnabled: () => true,
          isWorkspaceAsleep: () => false,
          accountWitness: () => 'default',
          launchAccountId: () => 'default',
          subscribe: () => () => {}
        },
        store: {
          hostId: 'local',
          listVisibleSessionIds: () => ['sess-owner-chat', 'sess-auto-sched'],
          listBackgroundSessionIds: () => [],
          isSessionTabVisible: () => true,
          isSessionInBackground: () => false,
          getRecord: (id: string) => ({
            sessionId: id,
            location: { executionHostId: 'local', workspaceId: 'ws-1', workspaceKind: 'folder', wslDistro: null },
            provider: 'claude',
            lease: { runtimeFence: 1 }
          }),
          cancelUsageLimitContinue: vi.fn()
        }
      },
      sessions: new Map([
        ['sess-owner-chat', {}],
        ['sess-auto-sched', {}]
      ]),
      readLoadedCut: () => cut,
      readSavedCut: async () => cut,
      serialize: async (_id: string, fn: () => Promise<unknown>) => fn(),
      send: vi.fn(async (params: { envelope?: { sessionId?: string }; sessionId?: string }) => {
        const sid = params.envelope?.sessionId ?? params.sessionId
        if (sid) {
          sentSessions.push(sid)
        }
        return { ok: true }
      }),
      publish: vi.fn(),
      now: () => now,
      isEmergencyStopped: async () => true,
      isAutomaticSession: async (sessionId: string) => sessionId === 'sess-auto-sched'
    } as never)
    await usageContinue.tick()
    expect(sentSessions).toContain('sess-owner-chat')
    expect(sentSessions).not.toContain('sess-auto-sched')
  })

  it('Item 6: automation.emergencyStop.get hides held item titles from plain employees and managers, showing them only to owner and Chief', async () => {
    const getMethod = AUTOMATION_UNIFIED_RUNS_METHODS.find(
      (m) => m.name === 'automation.emergencyStop.get'
    )!
    orgStore.writeAutomationEmergencyStop({ stopped: true, actorKind: 'owner', reason: 'Secret freeze' })
    orgStore.enqueueDeferredAutomationEvent({
      automationId: 'auto-secret',
      eventKey: 'ev-secret',
      eventJson: JSON.stringify({ key: 'ev-secret' }),
      reason: EMERGENCY_STOP_EVENT_REASON
    })
    const guards = createPelagoAutomationGuardHostOps({
      hasActiveStore: async () => true,
      hasActiveStoreStrict: async () => true,
      store: () => inProcessPelagoOrg(() => orgStore),
      runtime: () => runtime,
      notify: () => {}
    })
    const runtime = {
      bots: { enabled: () => true, list: () => [CHIEF_BOT, LEAD_BOT, MEMBER_BOT] },
      lookAround: { botOfLook: () => null },
      listAutomations: () => [makeAuto({ id: 'auto-secret', name: 'Board Payroll Sync' })],
      listAutomationRuns: () => [],
      pelagoOrg: { automationGuards: guards }
    } as unknown as OrcaRuntimeService

    const workspaceBySession: Record<string, string> = {
      [CHIEF_BOT.chatSessionId!]: 'folder:fw-chief',
      [LEAD_BOT.chatSessionId!]: 'folder:fw-lead',
      [MEMBER_BOT.chatSessionId!]: 'folder:fw-member'
    }
    const { setStructuredAgentSessionHost } = await import(
      '../native-chat/agent-session-wire/host/structured-agent-session-registry'
    )
    setStructuredAgentSessionHost({
      deps: {
        store: {
          getConversation: (sid: string) =>
            workspaceBySession[sid] ? { location: { workspaceId: workspaceBySession[sid] } } : null
        }
      }
    } as never)

    try {
      const makeCtx = (sessionId?: string | null) => {
        const ctx = {
          caller: sessionId ? { kind: 'local-cli' } : { kind: 'desktop' },
          runtime
        }
        if (sessionId) {
          attachBotCliAuthToContext(ctx, { kind: 'session', sessionId })
        }
        return ctx
      }

      // Owner sees full held items list & titles.
      const ownerRes = (await getMethod.handler({} as never, makeCtx() as never)) as {
        stopped: boolean
        heldCount: number
        heldItems: { title: string }[]
      }
      expect(ownerRes.stopped).toBe(true)
      expect(ownerRes.heldCount).toBe(1)
      expect(ownerRes.heldItems[0]?.title).toBe('Board Payroll Sync')

      // Chief sees full held items list & titles.
      const chiefRes = (await getMethod.handler(
        { callerSessionId: CHIEF_BOT.chatSessionId } as never,
        makeCtx(CHIEF_BOT.chatSessionId) as never
      )) as typeof ownerRes
      expect(chiefRes.stopped).toBe(true)
      expect(chiefRes.heldItems[0]?.title).toBe('Board Payroll Sync')

      // Manager & plain member see stopped + stoppedAt ONLY — NO held items/titles!
      for (const bot of [LEAD_BOT, MEMBER_BOT]) {
        const empRes = (await getMethod.handler(
          { callerSessionId: bot.chatSessionId } as never,
          makeCtx(bot.chatSessionId) as never
        )) as typeof ownerRes & { stoppedAt: number | null }
        expect(empRes.stopped).toBe(true)
        expect(empRes.stoppedAt).toBeGreaterThan(0)
        expect(empRes.heldItems).toEqual([])
        expect(empRes.heldCount).toBe(0)
      }
    } finally {
      setStructuredAgentSessionHost(null)
    }
  })

  it('Item 5b: reconcileModelSubrunsOnStartup delivers owner subruns immediately while stopped, holds automatic subruns until resume', async () => {
    const subrunOwner = {
      runId: 'sub-owner',
      botId: MEMBER_BOT.id,
      callerSessionId: 'sess-owner-direct',
      callerTurnId: null,
      childSessionId: 'child-owner',
      batchKey: 'batch-owner',
      asyncMode: false,
      actsForOwner: true,
      agent: 'pelago-direct' as const,
      providerId: null,
      model: 'test',
      tier: 'balanced' as const,
      specialty: null,
      status: 'failed' as const,
      deliveryState: 'pending' as const,
      promptPreview: 'Owner task',
      summary: null,
      modifiedFiles: [],
      errorMessage: 'Interrupted',
      startedAt: 1_000,
      updatedAt: 2_000,
      settledAt: 2_000
    }
    const subrunAuto = {
      ...subrunOwner,
      runId: 'sub-auto',
      callerSessionId: 'sess-sched-run',
      childSessionId: 'child-auto',
      batchKey: 'batch-auto',
      promptPreview: 'Scheduled task'
    }
    const deliveredIds: string[] = []
    bindHostModelLedgerWorker({
      call: async (_store: string, _dbPath: string, op: string, args: readonly unknown[]) => {
        if (op === 'markRunningModelSubrunsInterrupted') {
          return [subrunOwner, subrunAuto]
        }
        if (op === 'listModelSubruns') {
          const filter = (args[0] ?? {}) as { batchKey?: string; deliveryState?: string }
          return [subrunOwner, subrunAuto].filter((row) => {
            if (filter.batchKey && row.batchKey !== filter.batchKey) {
              return false
            }
            const curState = deliveredIds.includes(row.runId) ? 'none' : 'pending'
            if (filter.deliveryState && curState !== filter.deliveryState) {
              return false
            }
            return true
          })
        }
        if (op === 'markModelSubrunsDelivered') {
          deliveredIds.push(...(args[0] as string[]))
          return undefined
        }
        return undefined
      }
    } as never)
    await registerSubrunRecord(subrunOwner, new AbortController())
    await registerSubrunRecord(subrunAuto, new AbortController())

    orgStore.writeAutomationEmergencyStop({ stopped: true, actorKind: 'owner' })
    const guards = createPelagoAutomationGuardHostOps({
      hasActiveStore: async () => true,
      hasActiveStoreStrict: async () => true,
      store: () => inProcessPelagoOrg(() => orgStore),
      runtime: () => runtime,
      notify: () => {}
    })
    const runtime = {
      bots: { list: () => [MEMBER_BOT] },
      listAutomations: () => [],
      listAutomationRuns: () => [
        { id: 'r-sched', automationId: 'a1', trigger: 'scheduled', status: 'dispatched', chatSessionId: 'sess-sched-run' }
      ],
      requireStore: () => ({ listAutomations: () => [] }),
      pelagoOrg: {
        automationGuards: guards,
        recordAudit: vi.fn(async () => ({ auditId: 'A-1' })),
        findLatestDelegationForSession: async () => ({ kind: 'none' })
      },
      pelagoPipelines: {
        findLatestStepBySession: async () => ({ kind: 'none' })
      },
      notifyAutomationsChanged: vi.fn(),
      notifyBotsChanged: vi.fn()
    } as unknown as OrcaRuntimeService

    const { reconcileModelSubrunsOnStartup } = await import(
      '../bots/pelago-model-routing/pelago-model-subrun-wake'
    )
    await reconcileModelSubrunsOnStartup(runtime, 3_000)
    // Owner subrun delivered immediately even while stopped; automatic subrun stayed held!
    expect(deliveredIds).toContain('sub-owner')
    expect(deliveredIds).not.toContain('sub-auto')

    // After resuming, the held automatic subrun MUST be delivered!
    const resumed = await executeAutomationEmergencyStop(
      runtime,
      { actorKind: 'owner' },
      { stopped: false }
    )
    expect(resumed.ok).toBe(true)
    expect(deliveredIds).toContain('sub-auto')
  })
})
