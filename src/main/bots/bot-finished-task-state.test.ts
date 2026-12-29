// End-to-end host tests for finished-task chat folding across PelagoOrgStore, BotItemsStore, chatTree, search, and bots.chats.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentHookServer } from '../agent-hooks/server/agent-hook-server'
import {
  agentSessionConversationView,
  type AgentSessionConversationView
} from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import { testOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address-test-fixture'
import { chatPaneKey } from '../../shared/agent-session/view/structured-agent-session-projection'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import {
  FINISHED_TASK_SPEECH_GRACE_MS,
  shouldFoldFinishedTaskChat
} from '../../shared/bots/bot-finished-task-chats'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import '../runtime/orchestration/db/contract-constants'
import '../runtime/orchestration/db/messages/mailbox-routing-page'
import '../runtime/orchestration/db/dispatch-row-writer'
import '../runtime/orchestration/db/attempt-outcome-projection'
import { makeTestBot } from './bot.test-fixture'
import { BotItemsStore } from './bot-items-store'
import { readBotItemsNeedsYouChatIds } from './bot-items-needs-you-chats'
import { searchBotChats } from './bot-chat-search-host'
import { readBotChatTreeParts, type BotChatTreeHost } from './bot-chat-tree-host'
import {
  annotateBotChatRowsWithFinishedTasks,
  readRuntimeBotFinishedTaskInputs,
  type RuntimeFinishedTaskSources
} from './bot-finished-task-state'
import { PelagoOrgStore } from './pelago-org/pelago-org-store'
import { EMPTY_BOT_DELEGATION_CHAT_STATES } from './pelago-org/pelago-delegation-chat-states'
import { readPelagoOrgDelegationChatStates } from './pelago-org/pelago-delegation-chat-states-host'
import { inProcessPelagoOrg } from './pelago-org/pelago-org-ops'
import { actOnPelagoDelegation } from './pelago-org/pelago-delegation-actions'
import {
  clearExecutionApprovalWaitersForTests,
  registerExecutionApprovalWaiter
} from './pelago-org/pelago-exec-approval-registry'
import { listBotChats } from '../runtime/rpc/methods/bots-chats'

const HOUR = 60 * 60 * 1000
const NOW = 1_760_000_000_000

let dir: string | undefined
let orgStore: PelagoOrgStore | undefined
let itemsStore: BotItemsStore | undefined
let orchDb: OrchestrationDb | undefined

afterEach(() => {
  clearExecutionApprovalWaitersForTests()
  orgStore?.dispose()
  itemsStore?.dispose()
  orchDb?.close()
  if (dir) {
    rmSync(dir, { recursive: true, force: true })
  }
  dir = undefined
  orgStore = undefined
  itemsStore = undefined
  orchDb = undefined
})

function setupStores() {
  dir = mkdtempSync(join(tmpdir(), 'pelago-finished-task-chats-'))
  orgStore = PelagoOrgStore.open(join(dir, 'pelago-org.sqlite'))
  itemsStore = BotItemsStore.open(join(dir, 'bot-items.sqlite'))
  orchDb = new OrchestrationDb(join(dir, 'orchestration.db'))
  return { orgStore, itemsStore, orchDb }
}

function makeSessionRecord(
  sessionId: string,
  workspaceId: string,
  title: string,
  opts: {
    lastTurn?: AgentSessionConversationView['lastTurn']
    updatedAt?: number
  } = {}
): AgentSessionConversationView {
  const base = agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId }))
  return agentSessionConversationView({
    ...base,
    conversationName: title,
    ...(opts.lastTurn ? { lastTurn: opts.lastTurn } : {}),
    updatedAt: opts.updatedAt ?? opts.lastTurn?.at ?? NOW - 48 * HOUR,
    location: { ...base.location, workspaceId }
  })
}

describe('finished-task delegation chat folding (host & SQLite)', () => {
  it('computes folding live from PelagoOrgStore for every terminal state, awaiting acceptance, closed-after-failure, and pre-existing legacy rows', async () => {
    const { orgStore: org, itemsStore: items, orchDb: db } = setupStores()
    const bot = makeTestBot({ id: 'eng-1', chatSessionId: testOrcaSessionId('eng-home') })
    const home = folderWorkspaceKey(bot.folderWorkspaceId)
    const sAccepted = testOrcaSessionId('del-accepted')
    const sRejectedSettled = testOrcaSessionId('del-rejected-settled')
    const sCanceled = testOrcaSessionId('del-canceled')
    const sFailedOpen = testOrcaSessionId('del-failed-open')
    const sFailedClosed = testOrcaSessionId('del-failed-closed')
    const sSubmitted = testOrcaSessionId('del-submitted')
    const sLegacyNoLastTurn = testOrcaSessionId('del-legacy-old')

    const makeDel = (
      sessionId: string,
      title: string,
      status: 'accepted' | 'rejected' | 'canceled' | 'failed' | 'submitted',
      settledAt: number | null
    ) => {
      const created = org.createDelegation(
        { assigneeBotId: bot.id, assigneeSessionId: sessionId, title, body: 'Do work' },
        NOW - 10 * HOUR
      )
      return org.updateDelegation(
        created.delegationId,
        { status, settledAt, lastActivityAt: settledAt ?? NOW - 5 * HOUR },
        settledAt ?? NOW - 5 * HOUR
      )!
    }

    makeDel(sAccepted, 'Accepted task', 'accepted', NOW - 5 * HOUR)
    makeDel(sRejectedSettled, 'Rejected task', 'rejected', NOW - 4 * HOUR)
    makeDel(sCanceled, 'Canceled task', 'canceled', NOW - 3 * HOUR)
    makeDel(sFailedOpen, 'Failed unclosed task', 'failed', NOW - 2 * HOUR)
    const failedToClose = makeDel(sFailedClosed, 'Failed then closed task', 'failed', NOW - 2 * HOUR)
    makeDel(sSubmitted, 'Awaiting acceptance task', 'submitted', NOW - 1 * HOUR)
    makeDel(sLegacyNoLastTurn, 'Historical upgraded task', 'accepted', NOW - 72 * HOUR)

    // Closing a failed task in Pelago runs actOnPelagoDelegation(..., action: 'cancel').
    await actOnPelagoDelegation(
      {
        store: () => inProcessPelagoOrg(() => org),
        listBots: () => [bot],
        readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 30 }),
        startSubordinateSession: async () => '',
        sendToBotSession: async () => '',
        hasActiveWorkersForSession: () => false,
        emitEvent: async () => undefined,
        notifyChanged: () => {}
      },
      NOW - 90 * 60_000,
      { callerBot: null, delegationId: failedToClose.delegationId, action: 'cancel' }
    )

    const records = new Map<string, AgentSessionConversationView>(
      [
        makeSessionRecord(bot.chatSessionId!, home, 'Home Chat', {
          lastTurn: { state: 'settled', at: NOW - 10 * 60_000, prompt: 'Hi', reply: 'Hello' }
        }),
        makeSessionRecord(sAccepted, home, 'Accepted task', {
          lastTurn: { state: 'settled', at: NOW - 6 * HOUR, prompt: 'Do', reply: 'Done' }
        }),
        makeSessionRecord(sRejectedSettled, home, 'Rejected task', {
          lastTurn: { state: 'settled', at: NOW - 5 * HOUR, prompt: 'Do', reply: 'No' }
        }),
        // Simulate cancellation immediately stopping an in-progress turn 50ms after cancel.
        makeSessionRecord(sCanceled, home, 'Canceled task', {
          lastTurn: {
            state: 'settled',
            outcome: 'cancellation',
            at: NOW - 3 * HOUR + 50,
            prompt: 'Do'
          }
        }),
        makeSessionRecord(sFailedOpen, home, 'Failed unclosed task', {
          lastTurn: { state: 'settled', outcome: 'failure', at: NOW - 2 * HOUR, prompt: 'Do' }
        }),
        makeSessionRecord(sFailedClosed, home, 'Failed then closed task', {
          lastTurn: { state: 'settled', outcome: 'failure', at: NOW - 2 * HOUR, prompt: 'Do' }
        }),
        makeSessionRecord(sSubmitted, home, 'Awaiting acceptance task', {
          lastTurn: { state: 'settled', at: NOW - 1 * HOUR, prompt: 'Do', reply: 'Ready' }
        }),
        // Pre-lastTurn historical chat whose lease renewal bumped updatedAt to NOW.
        makeSessionRecord(sLegacyNoLastTurn, home, 'Historical upgraded task', {
          updatedAt: NOW
        })
      ].map((rec) => [rec.sessionId, rec])
    )
    const reader = {
      getRecord: (id: string) => records.get(id) ?? null,
      listRecords: () => [...records.values()]
    }
    const runtimeSources = {
      pelagoOrg: { readBotDelegationChatStates: async (id: string) => org.readBotDelegationChatStates(id) },
      botItems: { needsYouChatIds: async (id: string) => items.needsYouChatIds(id) }
    }
    const host: BotChatTreeHost = {
      bots: () => [bot],
      externalConversations: () => [],
      chatTabs: async () => [...records.keys()].map((sessionId) => ({ sessionId, title: '' })),
      statusRows: () => [],
      automations: () => [],
      automationRuns: () => new Map(),
      recordedWorkers: async () => [],
      sessionRecords: async () => reader,
      db: () => db,
      dispatchWorkers: async () => [],
      backgroundRuns: { botOfLook: () => null, botOfTidyUp: () => null },
      finishedTaskInputs: (botId) => readRuntimeBotFinishedTaskInputs(runtimeSources, botId)
    }

    const parts = await readBotChatTreeParts(host, { botId: bot.id })
    const byId = new Map(parts.tree.chats.map((chat) => [chat.chatId, chat]))

    expect(shouldFoldFinishedTaskChat(byId.get(sAccepted)!, { now: NOW })).toBe(true)
    expect(shouldFoldFinishedTaskChat(byId.get(sRejectedSettled)!, { now: NOW })).toBe(true)
    expect(shouldFoldFinishedTaskChat(byId.get(sCanceled)!, { now: NOW })).toBe(true)
    expect(shouldFoldFinishedTaskChat(byId.get(sFailedClosed)!, { now: NOW })).toBe(true)
    expect(shouldFoldFinishedTaskChat(byId.get(sLegacyNoLastTurn)!, { now: NOW })).toBe(true)

    // Non-terminal & awaiting acceptance MUST NOT fold.
    expect(shouldFoldFinishedTaskChat(byId.get(sSubmitted)!, { now: NOW })).toBe(false)
    expect(shouldFoldFinishedTaskChat(byId.get(sFailedOpen)!, { now: NOW })).toBe(false)
    expect(shouldFoldFinishedTaskChat(byId.get(bot.chatSessionId!)!, { now: NOW })).toBe(false)

    // Search still finds folded finished-task chats with zero data loss.
    const found = await searchBotChats(
      {
        bots: host.bots,
        treeParts: async () => parts,
        contentMatches: async () => [],
        dispatchWorkers: host.dispatchWorkers
      },
      { botId: bot.id, query: 'Historical upgraded' }
    )
    expect(found.matches).toEqual([{ chatId: sLegacyNoLastTurn, workerKeys: null }])
  })

  it('holds finished-task chats open for post-completion speech (<24h), pending governance proposal, exec approval waiter, and open needs-you item', async () => {
    const { orgStore: org, itemsStore: items, orchDb: db } = setupStores()
    const bot = makeTestBot({ id: 'eng-2', chatSessionId: testOrcaSessionId('eng2-home') })
    const home = folderWorkspaceKey(bot.folderWorkspaceId)
    const sSpokenRecent = testOrcaSessionId('spoken-recent')
    const sSpokenOld = testOrcaSessionId('spoken-old')
    const sPendingProposal = testOrcaSessionId('pending-proposal')
    const sPendingExec = testOrcaSessionId('pending-exec')
    const sNeedsYouItem = testOrcaSessionId('needs-you-item')
    const sLiveWaiting = testOrcaSessionId('live-waiting')

    const accept = (sessionId: string, finishedAt: number) => {
      const del = org.createDelegation(
        { assigneeBotId: bot.id, assigneeSessionId: sessionId, title: sessionId, body: 'Work' },
        finishedAt - HOUR
      )
      return org.updateDelegation(
        del.delegationId,
        { status: 'accepted', settledAt: finishedAt, lastActivityAt: finishedAt },
        finishedAt
      )!
    }

    accept(sSpokenRecent, NOW - 30 * HOUR)
    accept(sSpokenOld, NOW - 40 * HOUR)
    const delProposal = accept(sPendingProposal, NOW - 10 * HOUR)
    const delExec = accept(sPendingExec, NOW - 10 * HOUR)
    accept(sNeedsYouItem, NOW - 10 * HOUR)
    accept(sLiveWaiting, NOW - 10 * HOUR)

    org.createProposal(
      {
        actorBotId: bot.id,
        actorBotName: bot.name,
        delegationId: delProposal.delegationId,
        action: 'exec.shell',
        targetId: 'shell',
        summary: 'Run migration',
        payloadJson: JSON.stringify({ command: 'echo ok' })
      },
      NOW - 5 * HOUR
    )
    registerExecutionApprovalWaiter({
      proposalId: 'P-waiter-1',
      sessionId: sPendingExec,
      botId: bot.id,
      delegationId: delExec.delegationId,
      action: 'exec.shell',
      fingerprint: 'fp-1'
    })
    const itemActor = { kind: 'bot' as const, botId: bot.id, chatId: sNeedsYouItem }
    const { uid: itemUid } = items.add(
      {
        ownerBotId: bot.id,
        chatId: sNeedsYouItem,
        source: { kind: 'chat', title: 'Question chat' },
        title: 'Need confirmation',
        status: 'working',
        links: []
      },
      itemActor,
      NOW - 5 * HOUR
    )
    items.set(
      itemUid,
      {
        status: 'needs_you',
        ask: { questions: [{ prompt: 'Which region?', options: [{ label: 'US' }, { label: 'EU' }] }] }
      },
      itemActor,
      NOW - 4 * HOUR
    )

    const records = new Map<string, AgentSessionConversationView>(
      [
        makeSessionRecord(sSpokenRecent, home, 'Spoken 2h ago', {
          lastTurn: { state: 'settled', at: NOW - 2 * HOUR, prompt: 'Follow up', reply: 'Sure' }
        }),
        makeSessionRecord(sSpokenOld, home, 'Spoken 25h ago', {
          lastTurn: {
            state: 'settled',
            at: NOW - FINISHED_TASK_SPEECH_GRACE_MS - HOUR,
            prompt: 'Old follow up',
            reply: 'Done'
          }
        }),
        makeSessionRecord(sPendingProposal, home, 'Pending proposal', {
          lastTurn: { state: 'settled', at: NOW - 11 * HOUR, prompt: 'Work', reply: 'Done' }
        }),
        makeSessionRecord(sPendingExec, home, 'Pending exec approval', {
          lastTurn: { state: 'settled', at: NOW - 11 * HOUR, prompt: 'Work', reply: 'Done' }
        }),
        makeSessionRecord(sNeedsYouItem, home, 'Open item question', {
          lastTurn: { state: 'settled', at: NOW - 11 * HOUR, prompt: 'Work', reply: 'Done' }
        }),
        makeSessionRecord(sLiveWaiting, home, 'Live waiting question', {
          lastTurn: { state: 'settled', at: NOW - 11 * HOUR, prompt: 'Work', reply: 'Done' }
        })
      ].map((rec) => [rec.sessionId, rec])
    )
    const reader = {
      getRecord: (id: string) => records.get(id) ?? null,
      listRecords: () => [...records.values()]
    }
    const runtimeSources = {
      pelagoOrg: { readBotDelegationChatStates: async (id: string) => org.readBotDelegationChatStates(id) },
      botItems: { needsYouChatIds: async (id: string) => items.needsYouChatIds(id) },
      getAgentStatusSnapshotFn: () => [
        {
          paneKey: chatPaneKey(sLiveWaiting),
          connectionId: null,
          state: 'waiting' as const,
          prompt: 'Confirm?',
          stateStartedAt: NOW - 5 * 60_000,
          receivedAt: NOW - 5 * 60_000
        }
      ]
    }

    const baseRows = listBotChats(reader, db, bot, null, {
      botOfLook: () => null,
      botOfTidyUp: () => null
    })
    const annotated = await annotateBotChatRowsWithFinishedTasks(
      runtimeSources,
      bot,
      reader,
      baseRows,
      NOW
    )
    const rowById = new Map(annotated.map((row) => [row.id, row]))

    expect(rowById.get(sSpokenRecent)?.finishedTask?.folded).toBe(false)
    expect(rowById.get(sSpokenOld)?.finishedTask?.folded).toBe(true)
    expect(rowById.get(sPendingProposal)?.finishedTask?.folded).toBe(false)
    expect(rowById.get(sPendingExec)?.finishedTask?.folded).toBe(false)
    expect(rowById.get(sNeedsYouItem)?.finishedTask?.folded).toBe(false)
    expect(rowById.get(sLiveWaiting)?.finishedTask?.folded).toBe(false)
  })

  it('batches 300 finished tasks into a single store call without per-chat queries', async () => {
    const { orgStore: org, itemsStore: items, orchDb: db } = setupStores()
    const bot = makeTestBot({ id: 'eng-scale', chatSessionId: testOrcaSessionId('scale-home') })
    const home = folderWorkspaceKey(bot.folderWorkspaceId)
    const records = new Map<string, AgentSessionConversationView>()
    records.set(
      bot.chatSessionId!,
      makeSessionRecord(bot.chatSessionId!, home, 'Home Chat', {
        lastTurn: { state: 'settled', at: NOW - 1000, prompt: 'Hi', reply: 'Hi' }
      })
    )
    const COUNT = 300
    for (let i = 0; i < COUNT; i += 1) {
      const sid = testOrcaSessionId(`scale-task-${i}`)
      const finishedAt = NOW - (COUNT - i) * 60_000
      const created = org.createDelegation(
        { assigneeBotId: bot.id, assigneeSessionId: sid, title: `Drill ${i}`, body: 'Run drill' },
        finishedAt - 30_000
      )
      org.updateDelegation(
        created.delegationId,
        { status: i % 2 === 0 ? 'accepted' : 'canceled', settledAt: finishedAt, lastActivityAt: finishedAt },
        finishedAt
      )
      records.set(
        sid,
        makeSessionRecord(sid, home, `Drill ${i}`, {
          lastTurn: { state: 'settled', at: finishedAt - 5_000, prompt: 'Run', reply: 'Done' }
        })
      )
    }

    const readOrgSpy = vi.fn(async (id: string) => org.readBotDelegationChatStates(id))
    const readItemsSpy = vi.fn(async (id: string) => items.needsYouChatIds(id))
    const runtimeSources = {
      pelagoOrg: { readBotDelegationChatStates: readOrgSpy },
      botItems: { needsYouChatIds: readItemsSpy }
    }
    const reader = {
      getRecord: (id: string) => records.get(id) ?? null,
      listRecords: () => [...records.values()]
    }
    const host: BotChatTreeHost = {
      bots: () => [bot],
      externalConversations: () => [],
      chatTabs: async () => [],
      statusRows: () => [],
      automations: () => [],
      automationRuns: () => new Map(),
      recordedWorkers: async () => [],
      sessionRecords: async () => reader,
      db: () => db,
      dispatchWorkers: async () => [],
      backgroundRuns: { botOfLook: () => null, botOfTidyUp: () => null },
      finishedTaskInputs: (botId) => readRuntimeBotFinishedTaskInputs(runtimeSources, botId)
    }

    const started = performance.now()
    const parts = await readBotChatTreeParts(host, { botId: bot.id })
    const elapsedMs = performance.now() - started

    // Exactly ONE batch query to PelagoOrgStore and ONE to BotItemsStore for all 300 tasks.
    expect(readOrgSpy).toHaveBeenCalledTimes(1)
    expect(readItemsSpy).toHaveBeenCalledTimes(1)
    const foldedCount = parts.tree.chats.filter((chat) =>
      shouldFoldFinishedTaskChat(chat, { now: NOW })
    ).length
    expect(foldedCount).toBe(COUNT)
    expect(elapsedMs).toBeLessThan(2000)
  })

  it('treats missing DB files as empty, but fails closed (folds nothing) when needsYouChatIds, listPendingAsks, or org reads fail', async () => {
    const { orgStore: org, orchDb: db } = setupStores()
    const bot = makeTestBot({ id: 'eng-fail-closed', chatSessionId: testOrcaSessionId('fc-home-1') })
    const home = folderWorkspaceKey(bot.folderWorkspaceId)
    const sAccepted = testOrcaSessionId('fc-accepted-1')
    const del = org.createDelegation(
      { assigneeBotId: bot.id, assigneeSessionId: sAccepted, title: 'Finished drill', body: 'Work' },
      NOW - 10 * HOUR
    )
    org.updateDelegation(
      del.delegationId,
      { status: 'accepted', settledAt: NOW - 8 * HOUR, lastActivityAt: NOW - 8 * HOUR },
      NOW - 8 * HOUR
    )
    const records = new Map<string, AgentSessionConversationView>([
      [
        bot.chatSessionId!,
        makeSessionRecord(bot.chatSessionId!, home, 'Home Chat', {
          lastTurn: { state: 'settled', at: NOW - 1000, prompt: 'Hi', reply: 'Hi' }
        })
      ],
      [
        sAccepted,
        makeSessionRecord(sAccepted, home, 'Finished drill', {
          lastTurn: { state: 'settled', at: NOW - 9 * HOUR, prompt: 'Run', reply: 'Done' }
        })
      ]
    ])
    const reader = {
      getRecord: (id: string) => records.get(id) ?? null,
      listRecords: () => [...records.values()]
    }

    // Helper: runs both chatTree and bots.chats against `sources` and returns how many chats fold.
    const countFolded = async (sources: RuntimeFinishedTaskSources) => {
      const host: BotChatTreeHost = {
        bots: () => [bot],
        externalConversations: () => [],
        chatTabs: async () => [],
        statusRows: () => [],
        automations: () => [],
        automationRuns: () => new Map(),
        recordedWorkers: async () => [],
        sessionRecords: async () => reader,
        db: () => db,
        dispatchWorkers: async () => [],
        backgroundRuns: { botOfLook: () => null, botOfTidyUp: () => null },
        finishedTaskInputs: (botId) => readRuntimeBotFinishedTaskInputs(sources, botId)
      }
      const parts = await readBotChatTreeParts(host, { botId: bot.id })
      const treeFolded = parts.tree.chats.filter((chat) =>
        shouldFoldFinishedTaskChat(chat, { now: NOW })
      ).length
      const rows = listBotChats(reader, db, bot, null, {
        botOfLook: () => null,
        botOfTidyUp: () => null
      })
      const annotated = await annotateBotChatRowsWithFinishedTasks(sources, bot, reader, rows, NOW)
      const cliFolded = annotated.filter((row) => row.finishedTask?.folded === true).length
      return { treeFolded, cliFolded }
    }

    // 1. Missing items/org files (ENOENT) are genuinely empty without creating a store.
    const freshDir = mkdtempSync(join(tmpdir(), 'pelago-missing-db-'))
    try {
      const openItemsSpy = vi.fn(() => ({ needsYouChatIds: async () => ['should-not-run'] }))
      expect(
        await readBotItemsNeedsYouChatIds(
          { openedStore: () => null, store: openItemsSpy },
          bot.id,
          { storePath: join(freshDir, 'bot-items.sqlite'), isCurrentPath: () => true }
        )
      ).toEqual([])
      expect(openItemsSpy).not.toHaveBeenCalled()

      const openOrgSpy = vi.fn(() => ({
        readBotDelegationChatStates: async () => EMPTY_BOT_DELEGATION_CHAT_STATES
      }))
      expect(
        await readPelagoOrgDelegationChatStates(
          { store: openOrgSpy },
          bot.id,
          { storePath: join(freshDir, 'pelago-org.sqlite'), isCurrentPath: () => true }
        )
      ).toEqual(EMPTY_BOT_DELEGATION_CHAT_STATES)
      expect(openOrgSpy).not.toHaveBeenCalled()

      // Non-ENOENT filesystem error (EACCES) and store query error on existing file both return null (fail closed).
      const eacces = Object.assign(new Error('permission denied'), { code: 'EACCES' })
      expect(
        await readBotItemsNeedsYouChatIds(
          { openedStore: () => null, store: openItemsSpy },
          bot.id,
          {
            storePath: join(freshDir, 'bot-items.sqlite'),
            isCurrentPath: () => true,
            accessFn: async () => {
              throw eacces
            }
          }
        )
      ).toBeNull()
      expect(
        await readPelagoOrgDelegationChatStates(
          { store: openOrgSpy },
          bot.id,
          {
            storePath: join(freshDir, 'pelago-org.sqlite'),
            isCurrentPath: () => true,
            accessFn: async () => {
              throw eacces
            }
          }
        )
      ).toBeNull()

      const existingItemsPath = join(freshDir, 'bot-items.sqlite')
      writeFileSync(existingItemsPath, '')
      expect(
        await readBotItemsNeedsYouChatIds(
          {
            openedStore: () => null,
            store: () => ({
              needsYouChatIds: async () => {
                throw new Error('sqlite busy')
              }
            })
          },
          bot.id,
          { storePath: existingItemsPath, isCurrentPath: () => true }
        )
      ).toBeNull()
    } finally {
      rmSync(freshDir, { recursive: true, force: true })
    }

    // Sanity check: healthy reads fold the accepted delegation chat.
    const healthy: RuntimeFinishedTaskSources = {
      pelagoOrg: { readBotDelegationChatStates: async (id) => org.readBotDelegationChatStates(id) },
      botItems: { needsYouChatIds: async () => [] }
    }
    expect(await countFolded(healthy)).toEqual({ treeFolded: 1, cliFolded: 1 })

    // Failure mode A: needsYouChatIds rejects or returns null -> fold NOTHING.
    expect(
      await countFolded({
        ...healthy,
        botItems: {
          needsYouChatIds: async () => {
            throw new Error('items db unreadable')
          }
        }
      })
    ).toEqual({ treeFolded: 0, cliFolded: 0 })
    expect(
      await countFolded({
        ...healthy,
        botItems: { needsYouChatIds: async () => null }
      })
    ).toEqual({ treeFolded: 0, cliFolded: 0 })

    // Failure mode B: listPendingAsks throws -> fold NOTHING.
    const pendingAsksSpy = vi
      .spyOn(agentHookServer.externalPreToolUseGate, 'listPendingAsks')
      .mockImplementation(() => {
        throw new Error('pre-tool-use gate unavailable')
      })
    try {
      expect(await countFolded(healthy)).toEqual({ treeFolded: 0, cliFolded: 0 })
    } finally {
      pendingAsksSpy.mockRestore()
    }

    // Failure mode C: pelagoOrg delegation states read fails -> fold NOTHING.
    expect(
      await countFolded({
        ...healthy,
        pelagoOrg: {
          readBotDelegationChatStates: async () => {
            throw new Error('org db corrupted')
          }
        }
      })
    ).toEqual({ treeFolded: 0, cliFolded: 0 })
  })
})
