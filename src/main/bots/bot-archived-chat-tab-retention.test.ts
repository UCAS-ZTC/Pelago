// Host tests for hourly archived chat tab retention, fail-closed safety guards, non-ending tab close
// (preserving closed: false + reopenability + content), and `archived: true` on bot chat rows.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  agentSessionConversationView,
  type AgentSessionConversationView
} from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { testOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address-test-fixture'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import '../runtime/orchestration/db/contract-constants'
import '../runtime/orchestration/db/messages/mailbox-routing-page'
import '../runtime/orchestration/db/dispatch-row-writer'
import '../runtime/orchestration/db/attempt-outcome-projection'
import { AgentSessionTabTable } from '../runtime/agent-session/records/agent-session-tab-table'
import { retireCapturedStructuredSessionSurface } from '../runtime/agent-session/lifecycle/structured-agent-session-close'
import { listBotChats } from '../runtime/rpc/methods/bots-chats'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { makeTestBot } from './bot.test-fixture'
import {
  ARCHIVED_CHAT_FIRST_SWEEP_DELAY_MS,
  ARCHIVED_CHAT_MAX_CLOSES_PER_SWEEP,
  ARCHIVED_CHAT_SWEEP_INTERVAL_MS,
  createBotArchivedChatTabRetention,
  type ArchivedChatTabCandidate
} from './bot-archived-chat-tab-retention'
import { buildBotChatBase } from './bot-chat-tree-base'
import { annotateBotChatRowsWithFinishedTasks } from './bot-finished-task-state'
import { annotateBotChatRowsWithRoutineRuns } from './bot-routine-run-rows'
import { BotItemsStore } from './bot-items-store'
import { PelagoOrgStore } from './pelago-org/pelago-org-store'

const HOUR = 60 * 60 * 1_000
const DAY = 24 * HOUR
const NOW = 1_765_000_000_000
const NO_BG_RUNS = { botOfLook: () => null, botOfTidyUp: () => null }

let tempDir: string | undefined
let orgStore: PelagoOrgStore | undefined
let itemsStore: BotItemsStore | undefined
let orchDb: OrchestrationDb | undefined

afterEach(() => {
  vi.useRealTimers()
  orgStore?.dispose()
  itemsStore?.dispose()
  orchDb?.close()
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true })
  }
  tempDir = undefined
  orgStore = undefined
  itemsStore = undefined
  orchDb = undefined
})

function makeRecord(
  sessionId: string,
  workspaceId: string,
  title: string,
  at: number,
  reply = 'All done.'
): AgentSessionConversationView {
  const base = agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId }))
  return agentSessionConversationView({
    ...base,
    conversationName: title,
    updatedAt: at,
    lastTurn: { state: 'settled', at, prompt: 'Handle task', reply },
    location: { ...base.location, workspaceId }
  })
}

function makeCandidate(
  bot: ReturnType<typeof makeTestBot>,
  chatId: string,
  overrides: {
    finishedAt?: number
    lastActiveAt?: number
    lastSpokenAt?: number
    closed?: boolean
    home?: boolean
    isPinned?: boolean
    live?: 'idle' | 'replying' | 'needs-you'
    runningTotal?: number
    hasPendingQuestionOrApproval?: boolean
    hasUnsentDraft?: boolean
    pinnedSessionIds?: ReadonlySet<string>
    activeSessionIds?: ReadonlySet<string>
    draftSessionIds?: ReadonlySet<string>
  } = {}
): ArchivedChatTabCandidate {
  const finishedAt = overrides.finishedAt ?? NOW - 9 * DAY
  return {
    bot,
    worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
    tabId: `agent-session:${chatId}`,
    tabSessionId: chatId,
    sessionIds: [chatId],
    chat: {
      chatId,
      origin: overrides.home ? 'home' : 'side',
      home: overrides.home ?? false,
      live: overrides.live ?? 'idle',
      runningTotal: overrides.runningTotal ?? 0,
      lastActiveAt: overrides.lastActiveAt ?? finishedAt,
      isPinned: overrides.isPinned,
      hasUnsentDraft: overrides.hasUnsentDraft,
      closed: overrides.closed ?? false,
      finishedTask: {
        delegationId: `D-${chatId}`,
        status: 'accepted',
        finishedAt,
        ...(overrides.lastSpokenAt !== undefined ? { lastSpokenAt: overrides.lastSpokenAt } : {}),
        ...(overrides.hasPendingQuestionOrApproval ? { hasPendingQuestionOrApproval: true } : {})
      }
    },
    ctx: {
      pinnedSessionIds: overrides.pinnedSessionIds,
      activeSessionIds: overrides.activeSessionIds,
      draftSessionIds: overrides.draftSessionIds
    }
  }
}

describe('createBotArchivedChatTabRetention', () => {
  it('runs its first sweep 5 minutes after start and repeats every hour until disposed', async () => {
    vi.useFakeTimers()
    const readBotCandidates = vi.fn(async () => [])
    const bot = makeTestBot({ id: 'bot-timer' })
    const retention = createBotArchivedChatTabRetention({
      listBots: () => [bot],
      readBotCandidates,
      isSessionRunning: () => false,
      closeTab: vi.fn(async () => true),
      now: () => NOW
    })

    retention.start()
    await vi.advanceTimersByTimeAsync(ARCHIVED_CHAT_FIRST_SWEEP_DELAY_MS - 1_000)
    expect(readBotCandidates).toHaveBeenCalledTimes(0)

    await vi.advanceTimersByTimeAsync(1_000)
    expect(readBotCandidates).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(ARCHIVED_CHAT_SWEEP_INTERVAL_MS - 1_000)
    expect(readBotCandidates).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(1_000)
    expect(readBotCandidates).toHaveBeenCalledTimes(2)

    retention.dispose()
    await vi.advanceTimersByTimeAsync(ARCHIVED_CHAT_SWEEP_INTERVAL_MS * 3)
    expect(readBotCandidates).toHaveBeenCalledTimes(2)
  })

  it('closes zero tabs on any read failure (listBots throws, readBotCandidates returns null or throws)', async () => {
    const bot = makeTestBot({ id: 'bot-fail' })
    const closeTab = vi.fn(async () => true)

    const r1 = createBotArchivedChatTabRetention({
      listBots: () => {
        throw new Error('store unavailable')
      },
      readBotCandidates: async () => [makeCandidate(bot, 's1')],
      isSessionRunning: () => false,
      closeTab,
      now: () => NOW
    })
    expect(await r1.sweep()).toEqual({ closed: 0, skippedBots: 1, capped: false })

    const r2 = createBotArchivedChatTabRetention({
      listBots: () => [bot],
      readBotCandidates: async () => null,
      isSessionRunning: () => false,
      closeTab,
      now: () => NOW
    })
    expect(await r2.sweep()).toEqual({ closed: 0, skippedBots: 1, capped: false })

    const r3 = createBotArchivedChatTabRetention({
      listBots: () => [bot],
      readBotCandidates: async () => {
        throw new Error('sqlite busy')
      },
      isSessionRunning: () => false,
      closeTab,
      now: () => NOW
    })
    expect(await r3.sweep()).toEqual({ closed: 0, skippedBots: 1, capped: false })
    expect(closeTab).not.toHaveBeenCalled()
  })

  it('skips pinned, viewed, running, awaiting question/approval, draft, Home, and <7d chats, closing only safe archived tabs', async () => {
    const bot = makeTestBot({ id: 'bot-guard' })
    const closedIds: string[] = []
    const candidates: ArchivedChatTabCandidate[] = [
      makeCandidate(bot, 'safe-archived', { finishedAt: NOW - 9 * DAY }),
      makeCandidate(bot, 'pinned-tab', { isPinned: true }),
      makeCandidate(bot, 'pinned-ctx', { pinnedSessionIds: new Set(['pinned-ctx']) }),
      makeCandidate(bot, 'active-viewed', { activeSessionIds: new Set(['active-viewed']) }),
      makeCandidate(bot, 'draft-chat', { draftSessionIds: new Set(['draft-chat']) }),
      makeCandidate(bot, 'needs-answer', { hasPendingQuestionOrApproval: true }),
      makeCandidate(bot, 'live-needs-you', { live: 'needs-you' }),
      makeCandidate(bot, 'live-replying', { live: 'replying' }),
      makeCandidate(bot, 'running-worker', { runningTotal: 1 }),
      makeCandidate(bot, 'running-agent', {}),
      makeCandidate(bot, 'home-chat', { home: true }),
      makeCandidate(bot, 'just-under-7d', { finishedAt: NOW - 7 * DAY + 1_000 })
    ]

    const retention = createBotArchivedChatTabRetention({
      listBots: () => [bot],
      readBotCandidates: async () => candidates,
      isSessionRunning: (ids) => ids.includes('running-agent'),
      closeTab: async (candidate) => {
        closedIds.push(candidate.chat.chatId)
        return true
      },
      now: () => NOW
    })

    const result = await retention.sweep()
    expect(result).toEqual({ closed: 1, skippedBots: 0, capped: false })
    expect(closedIds).toEqual(['safe-archived'])
  })

  it('caps a single sweep at 50 closed tabs, prioritizing oldest archived chats first', async () => {
    const bot = makeTestBot({ id: 'bot-cap' })
    const closedIds: string[] = []
    const candidates = Array.from({ length: 65 }, (_, i) =>
      makeCandidate(bot, `arch-${String(i).padStart(2, '0')}`, {
        // Higher index = older archived timestamp.
        finishedAt: NOW - (10 + i) * DAY,
        lastActiveAt: NOW - (10 + i) * DAY
      })
    )

    const retention = createBotArchivedChatTabRetention({
      listBots: () => [bot],
      readBotCandidates: async () => candidates,
      isSessionRunning: () => false,
      closeTab: async (candidate) => {
        closedIds.push(candidate.chat.chatId)
        return true
      },
      now: () => NOW
    })

    const result = await retention.sweep()
    expect(result.closed).toBe(ARCHIVED_CHAT_MAX_CLOSES_PER_SWEEP)
    expect(result.capped).toBe(true)
    expect(closedIds).toHaveLength(50)
    // Oldest (`arch-64`) closes first.
    expect(closedIds[0]).toBe('arch-64')
    expect(closedIds[49]).toBe('arch-15')
  })

  it('closes archived chat tabs into background (not closed/ended) so chats reopen with all content intact', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'pelago-archive-reopen-'))
    orchDb = new OrchestrationDb(join(tempDir, 'orchestration.db'))
    const bot = makeTestBot({ id: 'bot-reopen', chatSessionId: testOrcaSessionId('reopen-home') })
    const homeWs = folderWorkspaceKey(bot.folderWorkspaceId)
    const archivedSession = testOrcaSessionId('reopen-archived-1')
    const wrongCloseSession = testOrcaSessionId('reopen-ended-1')

    const tabTable = new AgentSessionTabTable()
    tabTable.show(bot.chatSessionId!)
    tabTable.show(archivedSession)
    tabTable.show(wrongCloseSession)

    const records = new Map<string, AgentSessionConversationView>([
      [bot.chatSessionId!, makeRecord(bot.chatSessionId!, homeWs, 'Home Chat', NOW - HOUR)],
      [
        archivedSession,
        makeRecord(archivedSession, homeWs, 'Q3 Audit Report', NOW - 10 * DAY, 'Audit complete: 0 issues.')
      ],
      [
        wrongCloseSession,
        makeRecord(wrongCloseSession, homeWs, 'Ended by non-background hide', NOW - 10 * DAY)
      ]
    ])
    const reader = {
      getRecord: (id: string) => records.get(id) ?? null,
      listRecords: () => [...records.values()],
      isSessionTabRetired: (id: string) => tabTable.tabIdFor(id) === undefined,
      isSessionInBackground: (id: string) => tabTable.isInBackground(id)
    }
    const fakeHost = {
      getSessionTabId: (id: string) => tabTable.tabIdFor(id) ?? null,
      setSessionTabVisibility: async (
        id: string,
        visible: boolean,
        tabId?: string,
        opts?: { background?: boolean; check?: () => void }
      ) => {
        opts?.check?.()
        if (visible) {
          tabTable.show(id, tabId)
        } else if (opts?.background) {
          tabTable.holdInBackground(id)
        } else {
          tabTable.hide(id)
        }
      },
      notifySessionTabHidden: vi.fn(),
      deps: { logger: { warn: vi.fn() } }
    }

    // 1. Our non-ending close path (`background = true`): hides tab, keeps chat open & reachable.
    const surface = { tableId: tabTable.tabIdFor(archivedSession) ?? null }
    const retired = await retireCapturedStructuredSessionSurface(
      fakeHost as never,
      archivedSession,
      surface,
      undefined,
      true
    )
    expect(retired.committed).toBe(true)
    expect(tabTable.tabIdFor(archivedSession)).toBeUndefined()
    expect(tabTable.isInBackground(archivedSession)).toBe(true)

    // 2. Contrast: hiding WITHOUT `background = true` marks the chat closed/ended (why we avoid that path).
    await fakeHost.setSessionTabVisibility(wrongCloseSession, false)

    const baseBuild = buildBotChatBase(
      { db: orchDb, backgroundRuns: NO_BG_RUNS },
      reader,
      { bot, workspaceId: homeWs, links: [], automationById: new Map(), runs: [] },
      reader.listRecords()
    )
    expect(baseBuild.chats.get(archivedSession)?.closed).toBe(false)
    expect(baseBuild.chats.get(archivedSession)?.preview).toBe('Audit complete: 0 issues.')
    expect(baseBuild.chats.get(wrongCloseSession)?.closed).toBe(true)

    const rowsAfterClose = listBotChats(reader, orchDb, bot, null, NO_BG_RUNS)
    const archivedRow = rowsAfterClose.find((r) => r.id === archivedSession)
    expect(archivedRow?.closed).toBe(false)
    expect(archivedRow?.lastSaid).toBe('Audit complete: 0 issues.')

    // 3. Reopening the tab restores visibility with full conversation record untouched.
    await fakeHost.setSessionTabVisibility(archivedSession, true)
    expect(tabTable.tabIdFor(archivedSession)).toBeDefined()
    expect(tabTable.isInBackground(archivedSession)).toBe(false)
    const reopenedBase = buildBotChatBase(
      { db: orchDb, backgroundRuns: NO_BG_RUNS },
      reader,
      { bot, workspaceId: homeWs, links: [], automationById: new Map(), runs: [] },
      reader.listRecords()
    )
    expect(reopenedBase.chats.get(archivedSession)?.closed).toBe(false)
    expect(reopenedBase.chats.get(archivedSession)?.title).toBe('Q3 Audit Report')
    expect(reopenedBase.chats.get(archivedSession)?.preview).toBe('Audit complete: 0 issues.')
  })

  it('stamps archived: true on archived finished-task and routine-run rows in bots.chats without altering non-archived rows', async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'pelago-archive-rows-'))
    orgStore = PelagoOrgStore.open(join(tempDir, 'pelago-org.sqlite'))
    itemsStore = BotItemsStore.open(join(tempDir, 'bot-items.sqlite'))
    orchDb = new OrchestrationDb(join(tempDir, 'orchestration.db'))
    const bot = makeTestBot({ id: 'bot-rows', chatSessionId: testOrcaSessionId('rows-home') })
    const homeWs = folderWorkspaceKey(bot.folderWorkspaceId)

    const sOldFinished = testOrcaSessionId('rows-old-fin')
    const sRecentFinished = testOrcaSessionId('rows-recent-fin')
    const sOldRoutine = testOrcaSessionId('rows-old-routine')
    const sRecentRoutine = testOrcaSessionId('rows-recent-routine')
    const sSideOld = testOrcaSessionId('rows-side-old')

    const makeDel = (sessionId: string, title: string, finishedAt: number) => {
      const created = orgStore!.createDelegation(
        { assigneeBotId: bot.id, assigneeSessionId: sessionId, title, body: 'Work' },
        finishedAt - HOUR
      )
      orgStore!.updateDelegation(
        created.delegationId,
        { status: 'accepted', settledAt: finishedAt, lastActivityAt: finishedAt },
        finishedAt
      )
    }
    makeDel(sOldFinished, 'Archived finished task', NOW - 8 * DAY)
    makeDel(sRecentFinished, 'Recent finished task', NOW - 2 * DAY)

    const records = [
      makeRecord(bot.chatSessionId!, homeWs, 'Home Chat', NOW - HOUR),
      makeRecord(sOldFinished, homeWs, 'Archived finished task', NOW - 8 * DAY),
      makeRecord(sRecentFinished, homeWs, 'Recent finished task', NOW - 2 * DAY),
      makeRecord(sOldRoutine, homeWs, 'Old daily check', NOW - 9 * DAY),
      makeRecord(sRecentRoutine, homeWs, 'Recent daily check', NOW - 2 * DAY),
      makeRecord(sSideOld, homeWs, 'User old side chat', NOW - 20 * DAY)
    ]
    const recordById = new Map(records.map((r) => [r.sessionId, r]))
    const store = {
      listRecords: () => records,
      getRecord: (id: string) => recordById.get(id) ?? null
    }
    const auto = {
      id: 'auto-daily',
      name: 'Daily Check',
      enabled: true,
      timezone: 'UTC',
      createdAt: NOW - 30 * DAY,
      updatedAt: NOW - 30 * DAY,
      bot: { botId: bot.id, runsIn: 'new' }
    } as unknown as Automation
    const makeRun = (id: string, chatSessionId: string, at: number): AutomationRun => ({
      id,
      automationId: auto.id,
      title: 'Run',
      scheduledFor: at - 60_000,
      status: 'completed',
      outcome: 'achieved',
      trigger: 'scheduled',
      workspaceId: homeWs,
      workspaceDisplayName: 'Home',
      sessionKind: 'chat',
      chatSessionId,
      terminalSessionId: null,
      terminalPaneKey: null,
      terminalPtyId: null,
      outputSnapshot: { format: 'plain_text', content: 'ok', capturedAt: at, truncated: false },
      precheckResult: null,
      usage: null,
      error: null,
      startedAt: at - 60_000,
      dispatchedAt: at - 60_000,
      createdAt: at - 60_000
    })

    const runtimeSources = {
      pelagoOrg: {
        readBotDelegationChatStates: async (id: string) => orgStore!.readBotDelegationChatStates(id),
        automationGuards: { listActiveNeedsOwner: async () => [] }
      },
      botItems: { needsYouChatIds: async (id: string) => itemsStore!.needsYouChatIds(id) },
      listAutomations: () => [auto],
      listAutomationRuns: () => [
        makeRun('r-old', sOldRoutine, NOW - 9 * DAY),
        makeRun('r-recent', sRecentRoutine, NOW - 2 * DAY)
      ],
      getAgentStatusSnapshotFn: () => [],
      hasOwnerSpoken: async () => false
    }

    const baseRows = listBotChats(store, orchDb, bot, null, NO_BG_RUNS)
    const withFinished = await annotateBotChatRowsWithFinishedTasks(
      runtimeSources,
      bot,
      store,
      baseRows,
      NOW
    )
    const withRoutine = await annotateBotChatRowsWithRoutineRuns(
      runtimeSources as unknown as Partial<OrcaRuntimeService>,
      bot,
      store,
      withFinished,
      NOW
    )
    const byId = new Map(withRoutine.map((r) => [r.id, r]))

    expect(byId.get(sOldFinished)?.archived).toBe(true)
    expect(byId.get(sOldFinished)?.finishedTask?.folded).toBe(true)
    expect(byId.get(sRecentFinished)?.archived).toBeUndefined()
    expect(byId.get(sRecentFinished)?.finishedTask?.folded).toBe(true)
    expect(byId.get(sOldRoutine)?.archived).toBe(true)
    expect(byId.get(sOldRoutine)?.routineRun?.folded).toBe(true)
    expect(byId.get(sRecentRoutine)?.archived).toBeUndefined()
    expect(byId.get(sRecentRoutine)?.routineRun?.folded).toBe(true)
    expect(byId.get(sSideOld)?.archived).toBeUndefined()
    expect(byId.get(bot.chatSessionId!)?.archived).toBeUndefined()
  })
})
