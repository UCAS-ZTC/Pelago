// Host & folding tests for Part III: folding clean finished routine scheduled & event-triggered run chats
// grouped by task/rule name, keeping running/failed/needs-you/owner-spoken/Home chats visible, fail-closed on read errors.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  agentSessionConversationView,
  type AgentSessionConversationView
} from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { testOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address-test-fixture'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import {
  partitionRoutineRunChats,
  shouldFoldRoutineRunChat
} from '../../shared/bots/bot-routine-run-chats'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { formatBotChats } from '../../cli/bots/bot-chats-format'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import '../runtime/orchestration/db/contract-constants'
import '../runtime/orchestration/db/messages/mailbox-routing-page'
import '../runtime/orchestration/db/dispatch-row-writer'
import '../runtime/orchestration/db/attempt-outcome-projection'
import { listBotChats } from '../runtime/rpc/methods/bots-chats'
import { makeTestBot } from './bot.test-fixture'
import { BotItemsStore } from './bot-items-store'
import { annotateBotChatRowsWithRoutineRuns } from './bot-routine-run-rows'
import {
  isOwnerSpokenJournalMessage,
  noteOwnerSpokeInSession
} from './bot-routine-run-state'
import { PelagoOrgStore } from './pelago-org/pelago-org-store'
import { ZtcEventsStore } from './ztc-events/ztc-events-store'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'

const NOW = 1_760_000_000_000
const NO_BG_RUNS = { botOfLook: () => null, botOfTidyUp: () => null }
let dir: string
let orgStore: PelagoOrgStore
let itemsStore: BotItemsStore
let evtStore: ZtcEventsStore
let orchDb: OrchestrationDb

function makeRecord(
  sessionId: string,
  workspaceId: string,
  title: string,
  updatedAt = NOW - 60_000
): AgentSessionConversationView {
  const base = agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId }))
  return agentSessionConversationView({
    ...base,
    conversationName: title,
    updatedAt,
    location: { ...base.location, workspaceId }
  })
}

function makeAuto(id: string, name: string, botId: string, runsIn: 'new' | 'chat' = 'new'): Automation {
  return {
    id,
    name,
    enabled: true,
    timezone: 'UTC',
    createdAt: NOW - 10_000_000,
    updatedAt: NOW - 10_000_000,
    bot: { botId, runsIn }
  } as unknown as Automation
}

function makeRun(
  overrides: Partial<AutomationRun> & { id: string; automationId: string; chatSessionId: string }
): AutomationRun {
  return {
    title: 'Run',
    scheduledFor: NOW - 120_000,
    status: 'completed',
    trigger: 'scheduled',
    workspaceId: 'ws-1',
    workspaceDisplayName: 'Home',
    sessionKind: 'chat',
    terminalSessionId: null,
    terminalPaneKey: null,
    terminalPtyId: null,
    outputSnapshot: { format: 'plain_text', content: 'done', capturedAt: NOW - 60_000, truncated: false },
    precheckResult: null,
    usage: null,
    error: null,
    startedAt: NOW - 120_000,
    dispatchedAt: NOW - 120_000,
    createdAt: NOW - 120_000,
    ...overrides
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-routine-folding-'))
  orgStore = PelagoOrgStore.open(join(dir, 'pelago-org.sqlite'))
  itemsStore = BotItemsStore.open(join(dir, 'bot-items.sqlite'))
  evtStore = ZtcEventsStore.open(join(dir, 'ztc-events.sqlite'))
  orchDb = new OrchestrationDb(join(dir, 'orchestration.db'))
})

afterEach(() => {
  orgStore.dispose()
  itemsStore.dispose()
  evtStore.dispose()
  orchDb.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('Part III: routine scheduled & event run chat folding', () => {
  it('distinguishes real owner messages from automation opening prompts in the journal', () => {
    expect(
      isOwnerSpokenJournalMessage({ body: { kind: 'message', role: 'user', text: 'Hey' } as never })
    ).toBe(true)
    expect(
      isOwnerSpokenJournalMessage({
        body: { kind: 'message', role: 'user', origin: 'automation', text: 'Scheduled prompt' } as never
      })
    ).toBe(false)
    expect(
      isOwnerSpokenJournalMessage({
        body: { kind: 'message', role: 'user', automationRun: { id: 'run-1' }, text: 'Scheduled' } as never
      })
    ).toBe(false)
    expect(
      isOwnerSpokenJournalMessage({
        body: { kind: 'message', role: 'user', typedBy: { by: 'agent', name: 'Chief' }, text: 'Del' } as never
      })
    ).toBe(false)
    expect(
      isOwnerSpokenJournalMessage({
        body: { kind: 'message', role: 'user', typedBy: { by: 'device', own: false, name: 'Other' }, text: 'Ext' } as never
      })
    ).toBe(false)
  })

  it('folds clean finished scheduled & event chats grouped by task/rule name while keeping failed, needs-owner, running, runsIn=chat, Home, and owner-spoken chats visible', async () => {
    const bot = makeTestBot({ id: 'bot-ops', chatSessionId: testOrcaSessionId('ops-home-1') })
    const homeWs = folderWorkspaceKey(bot.folderWorkspaceId)

    const sClean1 = testOrcaSessionId('auto-clean-1')
    const sClean2 = testOrcaSessionId('auto-clean-2')
    const sEventClean = testOrcaSessionId('evt-clean-1')
    const sNeedsOwner = testOrcaSessionId('auto-needs-owner')
    const sFailed = testOrcaSessionId('auto-failed')
    const sRunning = testOrcaSessionId('auto-running')
    const sOwnerSpoke = testOrcaSessionId('auto-owner-spoke')
    const sFixedChat = testOrcaSessionId('auto-fixed-chat')

    // Mark sOwnerSpoke as having an owner message.
    noteOwnerSpokeInSession(sOwnerSpoke)

    const records = [
      makeRecord(bot.chatSessionId!, homeWs, 'Home Chat'),
      makeRecord(sClean1, homeWs, 'Morning Check #1', NOW - 50_000),
      makeRecord(sClean2, homeWs, 'Morning Check #2', NOW - 30_000),
      makeRecord(sEventClean, homeWs, 'PR Alert #1', NOW - 40_000),
      makeRecord(sNeedsOwner, homeWs, 'Morning Check #3 (needs you)', NOW - 20_000),
      makeRecord(sFailed, homeWs, 'Morning Check #4 (failed)', NOW - 15_000),
      makeRecord(sRunning, homeWs, 'Morning Check #5 (running)', NOW - 10_000),
      makeRecord(sOwnerSpoke, homeWs, 'Morning Check #6 (owner replied)', NOW - 25_000),
      makeRecord(sFixedChat, homeWs, 'Dedicated Chat Automation', NOW - 35_000)
    ]
    const recordById = new Map(records.map((r) => [r.sessionId, r]))
    const store = {
      listRecords: () => records,
      getRecord: (id: string) => recordById.get(id) ?? null
    }

    const autoRoutine = makeAuto('auto-morning', 'Morning Check', bot.id, 'new')
    const autoFixed = makeAuto('auto-fixed', 'Fixed Thread', bot.id, 'chat')
    const runs: Record<string, AutomationRun[]> = {
      'auto-morning': [
        makeRun({ id: 'r1', automationId: 'auto-morning', chatSessionId: sClean1, outcome: 'achieved', startedAt: NOW - 50_000 }),
        makeRun({ id: 'r2', automationId: 'auto-morning', chatSessionId: sClean2, outcome: 'nothing_to_do', startedAt: NOW - 30_000 }),
        makeRun({ id: 'r3', automationId: 'auto-morning', chatSessionId: sNeedsOwner, outcome: 'needs_owner', outcomeNeeds: 'Confirm', startedAt: NOW - 20_000 }),
        makeRun({ id: 'r4', automationId: 'auto-morning', chatSessionId: sFailed, status: 'dispatch_failed', error: 'Boom', startedAt: NOW - 15_000 }),
        makeRun({ id: 'r5', automationId: 'auto-morning', chatSessionId: sRunning, status: 'dispatched', outputSnapshot: null }),
        makeRun({ id: 'r6', automationId: 'auto-morning', chatSessionId: sOwnerSpoke, outcome: 'achieved', startedAt: NOW - 25_000 })
      ],
      'auto-fixed': [
        makeRun({ id: 'r7', automationId: 'auto-fixed', chatSessionId: sFixedChat, outcome: 'achieved', startedAt: NOW - 35_000 })
      ]
    }

    // Event rule wake_bot (target: new_chat)
    evtStore.upsertRule({
      id: 'rule-pr',
      name: 'PR Alert',
      enabled: true,
      eventTypes: ['github.pr'],
      routes: []
    })
    evtStore.appendEvent({
      eventId: 'ev-1',
      type: 'github.pr',
      source: 'github',
      correlationId: 'corr-1',
      rootKey: 'rk-1',
      depth: 0,
      payload: {},
      result: {},
      occurredAt: NOW - 45_000
    })
    evtStore.appendDispatch({
      dispatchId: 'disp-1',
      eventId: 'ev-1',
      ruleId: 'rule-pr',
      ruleName: 'PR Alert',
      routeId: 'rt-1',
      routeName: 'Wake',
      correlationId: 'corr-1',
      actionKind: 'wake_bot',
      status: 'ok',
      metadata: { botId: bot.id, sessionId: sEventClean, target: 'new_chat' },
      startedAt: NOW - 41_000,
      finishedAt: NOW - 40_000
    })

    const runtime = {
      listAutomations: () => [autoRoutine, autoFixed],
      listAutomationRuns: (id: string) => runs[id] ?? [],
      pelagoOrg: {
        hasActiveStoreStrict: async () => true,
        automationGuards: {
          listActiveNeedsOwner: async () => []
        }
      },
      botItems: {
        hasActiveStore: async () => true,
        list: async () => ({ items: [] })
      },
      ztcEvents: {
        hasActiveStoreStrict: async () => true,
        listWakeBotNewChatDispatches: async (botId: string, limit?: number) =>
          evtStore.listWakeBotNewChatDispatches(botId, limit)
      },
      getAgentStatusSnapshotFn: () => [],
      hasOwnerSpoken: async (sessionId: string) => sessionId === sOwnerSpoke
    } as unknown as Partial<OrcaRuntimeService>

    const rawRows = listBotChats(store, orchDb, bot, null, NO_BG_RUNS)
    const annotated = await annotateBotChatRowsWithRoutineRuns(runtime, bot, store, rawRows, NOW)

    // Folded chats are still present (NOT deleted!) and tagged with routineRun.folded = true.
    const byId = new Map(annotated.map((r) => [r.id, r]))
    expect(byId.get(sClean1)?.routineRun?.folded).toBe(true)
    expect(byId.get(sClean2)?.routineRun?.folded).toBe(true)
    expect(byId.get(sEventClean)?.routineRun?.folded).toBe(true)
    expect(byId.get(sClean1)?.routineRun?.taskName).toBe('Morning Check')
    expect(byId.get(sEventClean)?.routineRun?.taskName).toBe('PR Alert')

    // All exception chats remain visible (not folded).
    expect(byId.get(bot.chatSessionId!)?.routineRun).toBeUndefined()
    expect(byId.get(sNeedsOwner)?.routineRun?.folded).not.toBe(true)
    expect(byId.get(sFailed)?.routineRun?.folded).not.toBe(true)
    expect(byId.get(sRunning)?.routineRun?.folded).not.toBe(true)
    expect(byId.get(sOwnerSpoke)?.routineRun?.folded).not.toBe(true)
    expect(byId.get(sFixedChat)?.routineRun).toBeUndefined()

    // Partition groups clean runs under their task/rule name.
    const partitioned = partitionRoutineRunChats(
      annotated,
      (row) => ({
        chatId: row.id,
        home: row.home,
        self: row.self,
        live: 'idle',
        lastActiveAt: row.lastActivityAt,
        routineRun: row.routineRun?.folded
          ? {
              taskKey: row.routineRun.taskKey,
              taskName: row.routineRun.taskName,
              source: row.routineRun.source,
              runId: row.routineRun.runId,
              finishedAt: row.routineRun.finishedAt,
              cleanOutcome: true,
              needsAttention: false,
              ownerSpoke: false
            }
          : undefined
      }),
      { now: NOW }
    )
    expect(partitioned.routineGroups.map((g) => `${g.taskName}:${g.items.length}`).sort()).toEqual([
      'Morning Check:2',
      'PR Alert:1'
    ])
    expect(partitioned.active.map((r) => r.id)).toContain(sNeedsOwner)
    expect(partitioned.active.map((r) => r.id)).toContain(sFailed)
    expect(partitioned.active.map((r) => r.id)).toContain(sRunning)
    expect(partitioned.active.map((r) => r.id)).toContain(sOwnerSpoke)

    // CLI `pelago bot chats` formats folded routine runs in a collapsed footer, and `--all` reveals them.
    const cliText = formatBotChats({ bot: bot.name, chats: annotated }, NOW, { showAll: false })
    expect(cliText).toContain('3 routine run chats folded; add --all to see them.')
    expect(cliText).not.toContain(sClean1)
    const cliAll = formatBotChats({ bot: bot.name, chats: annotated }, NOW, { showAll: true })
    expect(cliAll).toContain(sClean1)
    expect(cliAll).toContain(sEventClean)
  })

  it('fails closed (does not fold) when needs-you / guard store cannot be read', async () => {
    const bot = makeTestBot({ id: 'bot-fc', chatSessionId: testOrcaSessionId('fc-home-1') })
    const homeWs = folderWorkspaceKey(bot.folderWorkspaceId)
    const sClean = testOrcaSessionId('fc-clean-1')
    const records = [
      makeRecord(bot.chatSessionId!, homeWs, 'Home'),
      makeRecord(sClean, homeWs, 'Clean Run')
    ]
    const store = {
      listRecords: () => records,
      getRecord: (id: string) => records.find((r) => r.sessionId === id) ?? null
    }
    const runtime = {
      listAutomations: () => [makeAuto('auto-fc', 'Hourly', bot.id)],
      listAutomationRuns: () => [
        makeRun({ id: 'r-fc', automationId: 'auto-fc', chatSessionId: sClean, outcome: 'achieved' })
      ],
      pelagoOrg: {
        hasActiveStoreStrict: async () => true,
        automationGuards: {
          listActiveNeedsOwner: async () => {
            throw new Error('DB unreadable')
          }
        }
      },
      botItems: { hasActiveStore: async () => true, list: async () => ({ items: [] }) }
    } as unknown as Partial<OrcaRuntimeService>

    const rawRows = listBotChats(store, orchDb, bot, null, NO_BG_RUNS)
    const annotated = await annotateBotChatRowsWithRoutineRuns(runtime, bot, store, rawRows, NOW)
    expect(annotated.find((r) => r.id === sClean)?.routineRun?.folded).not.toBe(true)
  })

  it('unfolds a routine chat immediately if it is active, pinned, replying, or owner spoke', () => {
    const base = {
      chatId: 'c1',
      home: false,
      live: 'idle' as const,
      lastActiveAt: NOW,
      routineRun: {
        taskKey: 'auto:t1',
        taskName: 'Daily',
        source: 'scheduled' as const,
        runId: 'r1',
        finishedAt: NOW - 1_000,
        cleanOutcome: true,
        needsAttention: false,
        ownerSpoke: false
      }
    }
    expect(shouldFoldRoutineRunChat(base, { now: NOW })).toBe(true)
    expect(shouldFoldRoutineRunChat(base, { now: NOW, activeSessionIds: new Set(['c1']) })).toBe(false)
    expect(shouldFoldRoutineRunChat({ ...base, isPinned: true }, { now: NOW })).toBe(false)
    expect(shouldFoldRoutineRunChat({ ...base, live: 'replying' }, { now: NOW })).toBe(false)
    expect(
      shouldFoldRoutineRunChat(
        { ...base, routineRun: { ...base.routineRun, ownerSpoke: true } },
        { now: NOW }
      )
    ).toBe(false)
  })
})
