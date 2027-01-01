// Comprehensive tests for Part II (Global Automation Emergency Stop):
// persistence across restart, fail-closed unreadable state, blocking EVERY automatic entry point,
// owner/face-to-face unaffected, single-task enabled/disabled flags preserved, resume without repeating catch-up,
// held events & one-shot reminders (skip vs sequential one-by-one), and governance/role parity.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AutomationRunEvent } from '../../shared/automation-event-triggers'
import type { Automation } from '../../shared/automations/automation-definition'
import {
  EMERGENCY_STOP_EVENT_REASON,
  EMERGENCY_STOP_ONCE_REASON,
  EMERGENCY_STOP_ZTC_EVENT_REASON
} from '../../shared/automations/automation-emergency-stop'
import type { Bot } from '../../shared/bot-types'
import type { PelagoPipelineDefinition } from '../../shared/ztc-bots/pelago-pipeline-contract'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { createPelagoAutomationGuardHostOps } from '../bots/pelago-org/pelago-automation-guard-host-ops'
import { inProcessPelagoOrg } from '../bots/pelago-org/pelago-org-ops'
import { evaluatePelagoGovernanceAccess } from '../bots/pelago-org/pelago-governance-gate'
import { admitPelagoPipelineRun } from '../bots/pelago-pipelines/pelago-pipeline-run-admission'
import { PelagoPipelinesStore } from '../bots/pelago-pipelines/pelago-pipelines-store'
import { ZtcEventEngine } from '../bots/ztc-events/ztc-event-engine'
import { ZtcEventsStore } from '../bots/ztc-events/ztc-events-store'
import { PelagoDesktopBriefingScheduler } from '../bots/pelago-org/pelago-desktop-briefing-scheduler'
import { ImBridgeBriefingScheduler } from '../im-bridge/im-bridge-briefing-scheduler'
import { BotLookAroundRunner } from '../bots/bot-look-around-runner'
import { BotTidyUpRunner } from '../bots/bot-memory-tidy-up-runner'
import { PelagoPrCiSupervisor } from '../bots/pelago-pr-ci/pelago-pr-ci-supervisor'
import { StructuredAgentSessionUsageLimitContinue } from '../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-continue'
import { continueStructuredAgentSessionsAtLaunch } from '../runtime/agent-session/lifecycle/structured-agent-session-launch-continuation'
import { reconcileModelSubrunsOnStartup } from '../bots/pelago-model-routing/pelago-model-subrun-wake'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { evaluateScheduledAutomationGuards } from './run-history/automation-run-limits-guard'
import { runForEvent, type AutomationTriggerRunContext } from './automation-trigger-runs'
import { runDueAutomations } from './automation-due-runs'
import { replayPendingDeferredEvents } from './automation-deferred-events'
import { cacheRuntimeEmergencyStopState } from './emergency-stop/automation-emergency-stop-gate'
import { executeAutomationEmergencyStop } from './emergency-stop/automation-emergency-stop-service'

let dir: string
let dbPath: string
let orgStore: PelagoOrgStore

const CHIEF_BOT = {
  id: 'bot-chief',
  name: 'Chief',
  org: { role: 'chief' }
} as unknown as Bot
const LEAD_BOT = {
  id: 'bot-lead',
  name: 'Lead',
  org: { role: 'lead', managerBotId: 'bot-chief' }
} as unknown as Bot
const MEMBER_BOT = {
  id: 'bot-member',
  name: 'Alice',
  org: { role: 'member', managerBotId: 'bot-lead' }
} as unknown as Bot

function makeAuto(overrides: Partial<Automation> & { id: string }): Automation {
  return {
    name: 'Morning Check',
    prompt: 'Check status',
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

function makePipelineDef(pipelineId: string, ownerBotId: string): PelagoPipelineDefinition {
  return {
    pipelineId,
    name: 'SOP',
    description: '',
    version: 1,
    enabled: true,
    rootNode: {
      nodeId: 'n1',
      kind: 'sequence',
      children: [{ nodeId: 's1', kind: 'step', name: 'S1', botId: ownerBotId, promptTemplate: 'go' }]
    },
    defaultState: {},
    defaultWorktreeId: null,
    requiresWorkspace: false,
    schedule: null,
    maxTotalCostUsd: 5,
    maxDurationMs: 600_000,
    maxConcurrentRuns: 1,
    cooldownMs: 0,
    ownerBotId,
    createdAt: 1_000,
    updatedAt: 1_000
  } as unknown as PelagoPipelineDefinition
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-emergency-stop-'))
  dbPath = join(dir, 'pelago-org.sqlite')
  orgStore = PelagoOrgStore.open(dbPath)
})

afterEach(() => {
  orgStore.dispose()
  rmSync(dir, { recursive: true, force: true })
})

describe('Global Automation Emergency Stop (Part II)', () => {
  it('persists stopped state across restart and fails closed (treats as stopped) when state is unreadable', async () => {
    const saved = orgStore.writeAutomationEmergencyStop({
      stopped: true,
      actorKind: 'owner',
      reason: 'Weekend freeze'
    })
    expect(saved.stopped).toBe(true)
    expect(saved.reason).toBe('Weekend freeze')
    expect(saved.stoppedAt).toBeGreaterThan(0)

    // Simulate app restart: close & reopen SQLite store.
    orgStore.dispose()
    orgStore = PelagoOrgStore.open(dbPath)
    const afterRestart = orgStore.readAutomationEmergencyStop()
    expect(afterRestart.stopped).toBe(true)
    expect(afterRestart.unreadable).toBe(false)
    expect(afterRestart.reason).toBe('Weekend freeze')

    // Fail-closed when storage throws on read.
    const brokenGuards = createPelagoAutomationGuardHostOps({
      hasActiveStore: async () => true,
      hasActiveStoreStrict: async () => {
        throw new Error('EACCES: pelago-org.sqlite permission denied')
      },
      store: () => inProcessPelagoOrg(() => orgStore),
      runtime: () => ({}) as unknown as OrcaRuntimeService,
      notify: () => {}
    })
    const unreadable = await brokenGuards.readEmergencyStop()
    expect(unreadable.stopped).toBe(true)
    expect(unreadable.unreadable).toBe(true)
    expect(unreadable.unreadableReason).toContain('EACCES')
  })

  it('blocks scheduled tasks, holds once reminders & Automation.on events, and fails closed on emergencyStopUnreadable', async () => {
    const guards = createPelagoAutomationGuardHostOps({
      hasActiveStore: async () => true,
      hasActiveStoreStrict: async () => true,
      store: () => inProcessPelagoOrg(() => orgStore),
      runtime: () => ({}) as unknown as OrcaRuntimeService,
      notify: () => {}
    })
    orgStore.writeAutomationEmergencyStop({ stopped: true, actorKind: 'owner', reason: 'Stop test' })

    const scheduledAuto = makeAuto({ id: 'auto-sched', name: 'Hourly Check' })
    const scheduledSkip = await evaluateScheduledAutomationGuards({
      store: { listAutomationRuns: () => [] },
      runs: { updateRun: vi.fn() },
      automation: scheduledAuto,
      ports: { pelagoOrg: { automationGuards: guards } } as never
    })
    expect(scheduledSkip?.errorCode).toBe('emergencyStop')

    // Overdue one-shot reminder is held in deferred queue without deleting the automation!
    const onceAuto = makeAuto({
      id: 'auto-once',
      name: 'One-shot Reminder',
      once: { by: 1_760_000_000_000 }
    })
    const deleteSpy = vi.fn()
    const enqueueOnceSpy = vi.fn(async () => true)
    const launchSpy = vi.fn()
    await runDueAutomations({
      ctx: {
        store: {
          listAutomations: () => [onceAuto],
          listAutomationRuns: () => [],
          getAutomationScheduleSpreadMs: () => 0,
          deleteAutomation: deleteSpy
        },
        runs: { createRun: vi.fn(), updateRun: vi.fn(), repeatSkip: vi.fn(), foldEvent: vi.fn() },
        inLane: (_id, op) => op(),
        resolveTarget: () => ({}),
        describeRefusal: async () => null,
        checkScheduledGuards: () =>
          evaluateScheduledAutomationGuards({
            store: { listAutomationRuns: () => [] },
            runs: { updateRun: vi.fn() },
            automation: onceAuto,
            trigger: 'once',
            ports: { pelagoOrg: { automationGuards: guards } } as never
          }),
        enqueueDeferredOnce: enqueueOnceSpy,
        launch: launchSpy,
        dispatch: launchSpy
      } as unknown as AutomationTriggerRunContext,
      now: 1_760_000_005_000,
      isActive: () => true,
      captureTarget: (a) => a
    })
    expect(enqueueOnceSpy).toHaveBeenCalledTimes(1)
    expect(deleteSpy).not.toHaveBeenCalled()
    expect(launchSpy).not.toHaveBeenCalled()

    // Event trigger: fail-closed even on emergencyStopUnreadable (NEVER falls through to run!).
    const eventAuto = makeAuto({
      id: 'auto-evt',
      name: 'PR Event',
      on: [{ id: 'tr-1', source: 'github', event: 'comment' }]
    })
    const eventPayload: AutomationRunEvent = {
      triggerId: 'tr-1',
      key: 'evt-key-1',
      source: 'github',
      event: 'comment',
      subject: 'repo#1',
      occurredAt: 1_760_000_001_000
    }
    const createdRun = { id: 'run-skip', status: 'pending', trigger: 'event' }
    const evtLaunch = vi.fn(async () => createdRun)
    const evtCtx = {
      store: { listAutomations: () => [eventAuto], listAutomationRuns: () => [] },
      runs: {
        foldEvent: async () => null,
        repeatSkip: async () => null,
        createRun: async () => createdRun,
        updateRun: async (patch: object) => ({ ...createdRun, ...patch })
      },
      inLane: (_id: string, op: () => Promise<unknown>) => op(),
      resolveTarget: () => ({}),
      describeRefusal: async () => null,
      checkScheduledGuards: async () => ({
        error: 'unreadable',
        errorCode: 'emergencyStopUnreadable'
      }),
      enqueueDeferredEvent: async () => false, // Even if enqueue fails, MUST NOT run!
      launch: evtLaunch,
      dispatch: evtLaunch
    } as unknown as AutomationTriggerRunContext
    const evtRun = await runForEvent(evtCtx, 'auto-evt', eventPayload)
    expect(evtRun?.status).toBe('skipped_unavailable')
    expect(evtLaunch).not.toHaveBeenCalled()

    // Background replay tick must NOT drain emergencyStop* deferred rows while waiting for owner's explicit resume choice.
    orgStore.enqueueDeferredAutomationEvent({
      automationId: 'auto-evt',
      eventKey: 'evt-held-1',
      eventJson: JSON.stringify(eventPayload),
      reason: EMERGENCY_STOP_EVENT_REASON
    })
    const tickRun = vi.fn(async () => null)
    const replayedByTick = await replayPendingDeferredEvents({
      store: { listAutomations: () => [eventAuto] },
      pelagoOrg: { automationGuards: guards } as never,
      checkEventGuards: async () => null,
      runForEvent: tickRun
    })
    expect(replayedByTick).toBe(0)
    expect(tickRun).not.toHaveBeenCalled()
  })

  it('blocks EVERY other automatic entry point (pipelines schedule/event/a2a, ztc-events, desktop & IM briefings, look-around, tidy-up, PR CI, usage-limit auto-continue, startup resume, subrun wake) while keeping owner runs working', async () => {
    const isStopped = async () => true

    // 1. Pipelines: schedule/event/a2a blocked; owner manual run allowed past emergency check!
    const pipeStore = PelagoPipelinesStore.open(join(dir, 'pipes.sqlite'))
    try {
      pipeStore.upsertDefinition(makePipelineDef('p1', MEMBER_BOT.id))
      for (const triggerKind of ['schedule', 'event', 'a2a'] as const) {
        await expect(
          admitPelagoPipelineRun({
            deps: {
              store: () => pipeStore as never,
              isEmergencyStopped: isStopped
            } as never,
            lastRunByPipeline: new Map(),
            now: () => 1_760_000_000_000,
            input: {
              pipelineId: 'p1',
              triggerKind,
              provenance: 'external',
              actsForOwner: false
            },
            trackExecution: vi.fn()
          })
        ).rejects.toThrow(/automatic runs are currently stopped/i)
      }
      // Owner manual run is NOT blocked by emergency stop!
      const tracked = vi.fn()
      const ownerRun = await admitPelagoPipelineRun({
        deps: {
          store: () => pipeStore as never,
          notifyChanged: () => {},
          isEmergencyStopped: isStopped
        } as never,
        lastRunByPipeline: new Map(),
        now: () => 1_760_000_000_000,
        input: {
          pipelineId: 'p1',
          triggerKind: 'owner',
          provenance: 'owner',
          actsForOwner: true
        },
        trackExecution: tracked
      })
      expect(ownerRun).not.toBeNull()
      expect(tracked).toHaveBeenCalledTimes(1)
    } finally {
      pipeStore.dispose()
    }

    // 2. ZtcEventEngine: matching routes are held (deferred), NOT dispatched while stopped.
    const evtStore = ZtcEventsStore.open(join(dir, 'events.sqlite'))
    try {
      evtStore.upsertRule({
        id: 'rule-1',
        name: 'Webhook Rule',
        enabled: true,
        eventTypes: ['webhook.ping'],
        routes: [
          {
            id: 'rt-1',
            name: 'Wake',
            action: { kind: 'wake_bot', botId: MEMBER_BOT.id, target: 'new_chat', prompt: 'Handle' }
          }
        ] as never
      })
      const wakeBot = vi.fn()
      const deferEvent = vi.fn(async () => {})
      const engine = new ZtcEventEngine({
        store: () => evtStore as never,
        notifyChanged: () => {},
        wakeBot,
        isEmergencyStopped: isStopped,
        deferEmergencyStopRuleEvent: deferEvent
      } as never)
      const emitted = await engine.emit({
        type: 'webhook.ping',
        source: 'webhook',
        payload: { ok: true }
      })
      expect(emitted.dispatches.every((d) => d.status === 'skipped')).toBe(true)
      expect(wakeBot).not.toHaveBeenCalled()
      expect(deferEvent).toHaveBeenCalledTimes(1)
    } finally {
      evtStore.dispose()
    }

    // 3. Desktop Briefing scheduler: skips tick while stopped.
    const onScheduledDigest = vi.fn()
    const desktopBriefing = new PelagoDesktopBriefingScheduler({
      runtime: () => ({ bots: { list: () => [CHIEF_BOT] } }) as unknown as OrcaRuntimeService,
      stateFilePath: join(dir, 'briefing-state.json'),
      now: () => Date.parse('2026-12-30T09:05:00'),
      onScheduledDigest,
      isEmergencyStopped: isStopped
    })
    await desktopBriefing.tick()
    expect(onScheduledDigest).not.toHaveBeenCalled()

    // 4. IM Bridge Briefing scheduler: skips shared briefing delivery while stopped.
    const deliverBriefing = vi.fn()
    const imBriefing = new ImBridgeBriefingScheduler({
      readConfig: async () => ({ channels: {} }) as never,
      deliverBriefing,
      stateFilePath: join(dir, 'im-briefing-state.json'),
      now: () => Date.parse('2026-12-30T09:05:00'),
      isEmergencyStopped: isStopped
    } as never)
    await imBriefing.deliverSharedScheduledBriefing({
      period: 'daily',
      dateKey: '2026-12-30',
      weekKey: '2026-W53',
      locale: 'en',
      imMarkdown: 'Daily summary'
    })
    expect(deliverBriefing).not.toHaveBeenCalled()

    // 5. Look-around runner: skips tick while stopped.
    const lookStartConversation = vi.fn()
    const lookPowerSettled = vi.fn(() => true)
    const emptyLookState = () => ({ runs: [], suggestions: [], dismissals: [] })
    const makeMockPower = (settled: () => boolean) => ({
      settled,
      checkFullWake: vi.fn(async () => true),
      suspends: () => 0,
      epoch: () => 0,
      awakeNow: () => 0,
      wallNow: () => 0,
      holdAwake: () => () => {}
    })
    const lookAround = new BotLookAroundRunner({
      bots: () => [MEMBER_BOT],
      store: { get: emptyLookState, update: vi.fn() },
      hadConversation: vi.fn(async () => true),
      sessions: {
        startConversation: lookStartConversation,
        sendToChat: vi.fn(),
        release: vi.fn(async () => {})
      },
      watchTurns: vi.fn(),
      stopTurn: vi.fn(async () => ({ outcome: 'accepted' as const })),
      turnRunning: () => false,
      usageLimitOf: vi.fn(async () => null),
      usageLimitContinues: vi.fn(async () => false),
      closeSupersededLooks: vi.fn(async () => {}),
      turnOff: vi.fn(async () => {}),
      power: makeMockPower(lookPowerSettled),
      now: () => Date.parse('2026-12-30T09:05:00'),
      isEmergencyStopped: isStopped
    })
    await lookAround.tick()
    expect(lookPowerSettled).not.toHaveBeenCalled()
    expect(lookStartConversation).not.toHaveBeenCalled()

    // 6. Memory Tidy-up runner: skips tick while stopped.
    const tidyStartConversation = vi.fn()
    const tidyNightlyTick = vi.fn()
    const tidyPowerSettled = vi.fn(() => true)
    const tidyUp = new BotTidyUpRunner({
      bots: () => [MEMBER_BOT],
      store: { get: emptyLookState, update: vi.fn() },
      newChats: vi.fn(async () => []),
      busy: () => false,
      memory: {
        change: vi.fn(),
        history: { list: vi.fn(() => []), get: vi.fn(() => null) } as never
      },
      fs: {} as never,
      memoryFiles: vi.fn(async () => []),
      homeFolder: () => dir,
      sessions: {
        startConversation: tidyStartConversation,
        release: vi.fn(async () => {})
      },
      watchTurns: vi.fn(),
      stopTurn: vi.fn(async () => ({ outcome: 'accepted' as const })),
      turnRunning: () => false,
      noteTidied: vi.fn(),
      turnOff: vi.fn(async () => {}),
      power: makeMockPower(tidyPowerSettled),
      now: () => Date.parse('2026-12-30T09:05:00'),
      onNightlyTick: tidyNightlyTick,
      isEmergencyStopped: isStopped
    })
    await tidyUp.tick()
    expect(tidyPowerSettled).not.toHaveBeenCalled()
    expect(tidyStartConversation).not.toHaveBeenCalled()
    expect(tidyNightlyTick).not.toHaveBeenCalled()

    // 7. PR CI supervisor: pollNow skips GitHub checks while stopped.
    const ghInspect = vi.fn()
    const prSupervisor = new PelagoPrCiSupervisor({
      ghClient: { inspectPullRequest: ghInspect } as never,
      isEmergencyStopped: isStopped
    })
    const trackedPr = prSupervisor.trackPullRequest({
      repoPath: '/repo',
      prNumber: 42,
      prUrl: 'https://github.com/acme/repo/pull/42',
      branch: 'feat/test',
      botId: MEMBER_BOT.id
    })
    await prSupervisor.pollNow(trackedPr.id)
    expect(ghInspect).not.toHaveBeenCalled()
    prSupervisor.dispose()

    // 8. Usage-limit auto-Continue: skips automatic-origin session while stopped.
    const continueSend = vi.fn()
    const usageContinue = new StructuredAgentSessionUsageLimitContinue({
      host: {
        logger: { info: () => {}, warn: () => {}, error: () => {} },
        store: { listVisibleSessionIds: () => [], listBackgroundSessionIds: () => [] }
      },
      sessions: new Map(),
      agentHasOpenWork: () => false,
      send: continueSend,
      publish: () => {},
      now: () => 1_000,
      isEmergencyStopped: isStopped,
      isAutomaticSession: async () => true
    } as never)
    await usageContinue.tick()
    expect(continueSend).not.toHaveBeenCalled()

    // 9. Startup auto-resume: suppresses automatic-origin session when emergency stop persisted across restart.
    const continueAfterRestart = vi.fn()
    const launchRes = await continueStructuredAgentSessionsAtLaunch({
      restartResume: {
        adoptCrashCuts: vi.fn(async () => 0),
        continueAfterRestart,
        passOverAutomatic: vi.fn(async () => {}),
        list: async () => [{ sessionId: 'sess-cut', recordedAt: 1_500 }] as never,
        listFailures: async () => []
      },
      store: { listHeldSessionIds: () => ['sess-cut'], replacedRuntime: () => undefined },
      startedAt: 2_000,
      previousRunStartedAt: async () => 1_000,
      resumeWorkOnRestart: () => true,
      isEmergencyStopped: isStopped,
      isAutomaticSession: async () => true
    })
    expect(launchRes.continued.size).toBe(0)
    expect(continueAfterRestart).not.toHaveBeenCalled()

    // 10. Startup model-subrun wake reconciliation: skips while stopped.
    const fakeRuntime = {} as OrcaRuntimeService
    cacheRuntimeEmergencyStopState(fakeRuntime, {
      stopped: true,
      unreadable: false,
      stoppedAt: 1_000,
      stoppedByKind: 'owner',
      stoppedByBotId: null,
      stoppedByName: null,
      reason: 'Stop',
      resumedAt: null,
      replayingHeld: false,
      updatedAt: 1_000
    })
    const woken = await reconcileModelSubrunsOnStartup(fakeRuntime)
    expect(woken).toEqual([])
  })

  it('preserves individual enabled/disabled flags, skips missed repeating runs on resume, and replays held items strictly one-by-one', async () => {
    const now = 1_760_000_100_000
    const automations: Automation[] = [
      makeAuto({ id: 'a-enabled', name: 'Enabled Repeat', enabled: true, nextRunAt: now - 60_000 }),
      makeAuto({ id: 'a-disabled', name: 'Disabled Repeat', enabled: false, nextRunAt: now - 60_000 }),
      makeAuto({
        id: 'a-once',
        name: 'Held Reminder',
        enabled: true,
        once: { by: now - 30_000 },
        nextRunAt: now - 30_000
      })
    ]
    const advancedIds: string[] = []
    const guards = createPelagoAutomationGuardHostOps({
      hasActiveStore: async () => true,
      hasActiveStoreStrict: async () => true,
      store: () => inProcessPelagoOrg(() => orgStore),
      runtime: () => runtime,
      notify: () => {}
    })

    let inFlight = 0
    let maxInFlight = 0
    const executionOrder: string[] = []
    const runtime = {
      listAutomations: () => automations,
      listAutomationRuns: () => [],
      requireStore: () => ({
        listAutomations: () => automations,
        advanceAutomationNextRuns: (ids: ReadonlySet<string>) => {
          for (const id of ids) {
            advancedIds.push(id)
          }
          return ids.size
        },
        deleteAutomation: vi.fn(),
        flushPendingOrThrowAsync: async () => {}
      }),
      pelagoOrg: {
        automationGuards: guards,
        recordAudit: vi.fn(async () => ({ auditId: 'A-1' }))
      },
      runAutomationForEvent: async (
        autoId: string,
        ev: AutomationRunEvent,
        opts?: { claimReplay?: () => Promise<boolean> }
      ) => {
        await opts?.claimReplay?.()
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        executionOrder.push(`event:${autoId}:${ev.key}`)
        await new Promise((r) => setTimeout(r, 15))
        inFlight -= 1
        return { id: `run-${ev.key}`, status: 'completed' }
      },
      runOnceAutomationNow: async (autoId: string) => {
        inFlight += 1
        maxInFlight = Math.max(maxInFlight, inFlight)
        executionOrder.push(`once:${autoId}`)
        await new Promise((r) => setTimeout(r, 15))
        inFlight -= 1
        return { id: `run-${autoId}`, status: 'completed' }
      },
      ztcEvents: {
        engine: {
          replayDeferredRuleEvent: async (ruleId: string) => {
            inFlight += 1
            maxInFlight = Math.max(maxInFlight, inFlight)
            executionOrder.push(`ztc:${ruleId}`)
            await new Promise((r) => setTimeout(r, 15))
            inFlight -= 1
            return []
          }
        }
      },
      notifyAutomationsChanged: vi.fn(),
      notifyBotsChanged: vi.fn()
    } as unknown as OrcaRuntimeService

    // 1. Stop all -> enabled/disabled flags stay untouched!
    const stopRes = await executeAutomationEmergencyStop(
      runtime,
      { actorKind: 'owner' },
      { stopped: true, stopRunning: true, reason: 'Maintenance' }
    )
    expect(stopRes.state.stopped).toBe(true)
    expect(automations.find((a) => a.id === 'a-enabled')?.enabled).toBe(true)
    expect(automations.find((a) => a.id === 'a-disabled')?.enabled).toBe(false)

    // 2. Enqueue 3 held items while stopped (Automation.on event, ztc-events rule, once reminder).
    orgStore.enqueueDeferredAutomationEvent({
      automationId: 'a-enabled',
      eventKey: 'ev-1',
      eventJson: JSON.stringify({
        triggerId: 't1',
        key: 'ev-1',
        source: 'github',
        event: 'comment',
        subject: 'r',
        occurredAt: now - 50_000
      }),
      reason: EMERGENCY_STOP_EVENT_REASON
    })
    orgStore.enqueueDeferredAutomationEvent({
      automationId: 'rule-99',
      eventKey: 'ztc-1',
      eventJson: JSON.stringify({
        ruleId: 'rule-99',
        envelope: {
          eventId: 'e99',
          type: 'hook',
          source: 'webhook',
          correlationId: 'c99',
          rootKey: 'rk-99',
          depth: 0,
          payload: {},
          result: {},
          occurredAt: now - 40_000
        }
      }),
      reason: EMERGENCY_STOP_ZTC_EVENT_REASON
    })
    orgStore.enqueueDeferredAutomationEvent({
      automationId: 'a-once',
      eventKey: 'once:a-once',
      eventJson: JSON.stringify({ automationId: 'a-once', name: 'Held Reminder' }),
      reason: EMERGENCY_STOP_ONCE_REASON
    })

    // 3. Resume with sequential catch-up -> repeating schedule advances (no catch-up), held items run strictly 1 by 1!
    const resumeRes = await executeAutomationEmergencyStop(
      runtime,
      { actorKind: 'owner' },
      { stopped: false, resumeHeldMode: 'sequential', awaitSequentialReplay: true }
    )
    expect(resumeRes.ok).toBe(true)
    expect(resumeRes.state.stopped).toBe(false)
    expect(advancedIds).toEqual(['a-enabled'])
    expect(automations.find((a) => a.id === 'a-disabled')?.enabled).toBe(false)
    if (resumeRes.ok) {
      expect(resumeRes.resumeSummary).toMatchObject({
        mode: 'sequential',
        heldCount: 3,
        queuedForSequentialReplay: 3
      })
    }
    expect(maxInFlight).toBe(1)
    expect(executionOrder).toEqual(['event:a-enabled:ev-1', 'ztc:rule-99', 'once:a-once'])

    // 4. Re-stop, enqueue held items + overdue once reminder, and test "discard" mode deletes overdue once & clears held items.
    await executeAutomationEmergencyStop(runtime, { actorKind: 'owner' }, { stopped: true })
    orgStore.enqueueDeferredAutomationEvent({
      automationId: 'a-enabled',
      eventKey: 'ev-discard-1',
      eventJson: JSON.stringify({
        triggerId: 't1',
        key: 'ev-discard-1',
        source: 'github',
        event: 'comment',
        subject: 'r',
        occurredAt: now
      }),
      reason: EMERGENCY_STOP_EVENT_REASON
    })
    const discardRes = await executeAutomationEmergencyStop(
      runtime,
      { actorKind: 'owner' },
      { stopped: false, resumeHeldMode: 'discard' }
    )
    expect(discardRes.ok).toBe(true)
    if (discardRes.ok) {
      expect(discardRes.resumeSummary).toMatchObject({
        mode: 'discard',
        discardedCount: 2,
        queuedForSequentialReplay: 0
      })
    }
    expect(orgStore.listPendingDeferredEventsByReasonPrefix('emergencyStop')).toHaveLength(0)
  })

  it('enforces governance roles: owner always; Chief stop & resume on owner chat; Chief ONLY stop (NEVER resume) on scheduled/delegated; others denied with Ask the Chief of Staff', () => {
    const evalAccess = (opts: {
      isOwnerCaller?: boolean
      callerBot: Bot | null
      policy?: 'approval' | 'balanced' | 'autonomous'
      ownerIsAsking?: boolean
      turnActsForOwner?: boolean
      turnReadExternalContent?: boolean
      action: 'automation.emergency_stop' | 'automation.emergency_resume'
    }) =>
      evaluatePelagoGovernanceAccess({
        isOwnerCaller: opts.isOwnerCaller ?? false,
        callerBot: opts.callerBot,
        policy: opts.policy ?? 'balanced',
        bots: [CHIEF_BOT, LEAD_BOT, MEMBER_BOT],
        activeDelegation: null,
        turnActsForOwner: opts.turnActsForOwner ?? true,
        ownerIsAsking: opts.ownerIsAsking,
        turnReadExternalContent: opts.turnReadExternalContent ?? false,
        request: { action: opts.action }
      })

    // Owner anytime.
    expect(evalAccess({ isOwnerCaller: true, callerBot: null, action: 'automation.emergency_stop' }).verdict).toBe('allow')
    expect(evalAccess({ isOwnerCaller: true, callerBot: null, action: 'automation.emergency_resume' }).verdict).toBe('allow')

    // Chief when owner is asking directly in chat (balanced) -> both stop & resume allowed directly.
    expect(
      evalAccess({ callerBot: CHIEF_BOT, ownerIsAsking: true, action: 'automation.emergency_stop' }).verdict
    ).toBe('allow')
    expect(
      evalAccess({ callerBot: CHIEF_BOT, ownerIsAsking: true, action: 'automation.emergency_resume' }).verdict
    ).toBe('allow')

    // Chief in scheduled or delegated task (ownerIsAsking: false) -> stop allowed, resume DENIED!
    expect(
      evalAccess({ callerBot: CHIEF_BOT, ownerIsAsking: false, action: 'automation.emergency_stop' }).verdict
    ).toBe('allow')
    expect(
      evalAccess({ callerBot: CHIEF_BOT, ownerIsAsking: false, action: 'automation.emergency_resume' }).verdict
    ).toBe('deny')

    // Strict approval mode or after reading external content -> Chief must stage proposal.
    expect(
      evalAccess({
        callerBot: CHIEF_BOT,
        policy: 'approval',
        ownerIsAsking: true,
        action: 'automation.emergency_stop'
      }).verdict
    ).toBe('propose')
    expect(
      evalAccess({
        callerBot: CHIEF_BOT,
        ownerIsAsking: true,
        turnReadExternalContent: true,
        action: 'automation.emergency_resume'
      }).verdict
    ).toBe('propose')

    // Non-owner external turn -> DENIED even for Chief.
    expect(
      evalAccess({
        callerBot: CHIEF_BOT,
        turnActsForOwner: false,
        ownerIsAsking: false,
        action: 'automation.emergency_stop'
      }).verdict
    ).toBe('deny')

    // Lead and Member -> DENIED with "Ask the Chief of Staff".
    for (const bot of [LEAD_BOT, MEMBER_BOT]) {
      const res = evalAccess({
        callerBot: bot,
        policy: 'autonomous',
        ownerIsAsking: true,
        action: 'automation.emergency_stop'
      })
      expect(res.verdict).toBe('deny')
      if (res.verdict === 'deny') {
        expect(res.message).toContain('Ask the Chief of Staff')
      }
    }
  })
})
