// Runtime wiring for hourly archived bot-chat tab retention on desktop and headless orcad hosts.
import { placeBotChatDispatches } from '../../shared/bots/bot-chat-tree-model'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  captureStructuredSessionSurface,
  retireCapturedStructuredSessionSurface
} from '../runtime/agent-session/lifecycle/structured-agent-session-close'
import { readAgentSessionRecordStore } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { botStatusRowsByPaneKey, runtimeBotActivityHost } from './bot-activity-host'
import {
  createBotArchivedChatTabRetention,
  type ArchivedChatTabCandidate,
  type ArchivedChatTabSweepResult,
  type BotArchivedChatTabRetention
} from './bot-archived-chat-tab-retention'
import { buildBotChatBase, orderedBaseChats, readBotChatInputs } from './bot-chat-tree-base'
import { overlayBotChats } from './bot-chat-tree-overlay'
import {
  readRuntimeBotFinishedTaskInputs,
  resolveBotFinishedTasks
} from './bot-finished-task-state'
import {
  readRuntimeBotRoutineRunInputs,
  resolveBotRoutineRuns
} from './bot-routine-run-state'
import { runsForBot } from './bot-session-tabs'

const retentionByRuntime = new WeakMap<OrcaRuntimeService, BotArchivedChatTabRetention>()

export type RuntimeArchivedChatTabRetentionOptions = {
  /** Desktop windows hold unsent composer drafts in IndexedDB; require a live window check before closing. */
  requireWindowDraftCheck: boolean
  now?: () => number
  firstDelayMs?: number
  intervalMs?: number
  maxClosesPerSweep?: number
}

function addWithRoot(target: Set<string>, ids: readonly string[], rootOf: (id: string) => string): void {
  for (const id of ids) {
    target.add(id)
    target.add(rootOf(id))
  }
}

export function createRuntimeArchivedChatTabRetention(
  runtime: OrcaRuntimeService,
  options: RuntimeArchivedChatTabRetentionOptions
): BotArchivedChatTabRetention {
  const activityHost = runtimeBotActivityHost(runtime)

  return createBotArchivedChatTabRetention({
    now: options.now,
    firstDelayMs: options.firstDelayMs,
    intervalMs: options.intervalMs,
    maxClosesPerSweep: options.maxClosesPerSweep,
    listBots: () => (runtime.bots.enabled() ? runtime.bots.list() : []),
    isSessionRunning: (sessionIds) => {
      const host = getStructuredAgentSessionHost()
      if (!host) {
        return false
      }
      return sessionIds.some((id) => host.reads.agentRunning(id) || host.reads.agentStarting(id))
    },
    readBotCandidates: async (bot): Promise<readonly ArchivedChatTabCandidate[] | null> => {
      const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
      const tabStates = await runtime.listBotHomeChatTabStates(workspaceId)
      if (tabStates.tabs.length === 0) {
        return []
      }
      await runtime.ensureStructuredAgentSessionHost()
      const store = readAgentSessionRecordStore()
      if (!store) {
        return null
      }
      // Fail closed if either delegation or routine-run attention inputs cannot be read.
      const [finishedInputs, routineInputs] = await Promise.all([
        readRuntimeBotFinishedTaskInputs(runtime, bot.id),
        readRuntimeBotRoutineRunInputs(runtime, bot.id)
      ])
      if (finishedInputs === null || routineInputs === null) {
        return null
      }
      const statusRows = activityHost.statusRows()
      const rowByPaneKey = botStatusRowsByPaneKey(activityHost, statusRows, new Set())
      const inputs = readBotChatInputs(activityHost, bot)
      const build = buildBotChatBase(
        { db: runtime.getOrchestrationDb(), backgroundRuns: runtime.lookAround },
        store,
        inputs,
        store.listRecords()
      )
      const { rootOf } = build
      const [finishedTasks, routineRuns] = await Promise.all([
        Promise.resolve(
          resolveBotFinishedTasks({
            homeRoot: build.homeRoot,
            store,
            rootOf,
            sessionOfChat: build.sessionOfChat,
            rowByPaneKey,
            inputs: finishedInputs
          })
        ),
        resolveBotRoutineRuns({
          homeRoot: build.homeRoot,
          automationById: inputs.automationById,
          runs: inputs.runs,
          store,
          rootOf,
          sessionOfChat: build.sessionOfChat,
          rowByPaneKey,
          inputs: routineInputs
        })
      ])
      const overlaid = overlayBotChats(orderedBaseChats(build.chats.values()), inputs, {
        rowByPaneKey,
        readVerdicts: undefined,
        tabTitles: new Map(),
        tabbed: new Set(tabStates.tabs.map((tab) => rootOf(tab.sessionId))),
        unseen: new Set(),
        finishedTasks,
        routineRuns
      })
      const placed = placeBotChatDispatches(overlaid, build.placement.dispatches())
      const activeDispatchCountByChat = new Map<string, number>()
      for (const entry of placed) {
        if (!entry.dispatch.settled) {
          activeDispatchCountByChat.set(
            entry.chatId,
            (activeDispatchCountByChat.get(entry.chatId) ?? 0) + 1
          )
        }
      }
      const chatById = new Map(overlaid.map((chat) => [chat.chatId, chat]))
      const pinnedSessionIds = new Set<string>()
      const activeSessionIds = new Set<string>()
      addWithRoot(pinnedSessionIds, tabStates.pinnedSessionIds, rootOf)
      addWithRoot(activeSessionIds, tabStates.activeSessionIds, rootOf)

      const candidates: ArchivedChatTabCandidate[] = []
      const seenChats = new Set<string>()
      for (const tab of tabStates.tabs) {
        const chatId = rootOf(tab.sessionId)
        if (
          seenChats.has(chatId) ||
          chatId === build.homeRoot ||
          tab.sessionId === bot.chatSessionId
        ) {
          continue
        }
        seenChats.add(chatId)
        const fact = chatById.get(chatId)
        if (!fact) {
          continue
        }
        const sessionIds =
          tab.sessionId === chatId ? [chatId] : [chatId, tab.sessionId]
        candidates.push({
          bot,
          worktreeId: workspaceId,
          tabId: tab.tabId,
          tabSessionId: tab.sessionId,
          sessionIds,
          chat: {
            chatId: fact.chatId,
            ...(fact.liveSessionId ? { liveSessionId: fact.liveSessionId } : {}),
            origin: fact.origin,
            home: fact.origin === 'home',
            live: fact.live,
            runningTotal: activeDispatchCountByChat.get(chatId) ?? 0,
            lastActiveAt: fact.lastActiveAt,
            ...(fact.finishedTask ? { finishedTask: fact.finishedTask } : {}),
            ...(fact.routineRun ? { routineRun: fact.routineRun } : {}),
            isPinned: tab.isPinned,
            closed: fact.closed
          },
          ctx: { activeSessionIds, pinnedSessionIds }
        })
      }
      return candidates
    },
    closeTab: async (candidate) => {
      const host = getStructuredAgentSessionHost()
      if (!host) {
        return false
      }
      // Never close anything outside a bot's home; only bot chats keep open in background when tab-hidden.
      if (!runsForBot(runtime.bots, candidate.tabSessionId, host)) {
        return false
      }
      if (!host.isSessionTabVisible(candidate.tabSessionId)) {
        return false
      }
      const surface = captureStructuredSessionSurface(host, candidate.tabSessionId, runtime)
      if (!surface) {
        return false
      }
      if (options.requireWindowDraftCheck) {
        const pending = runtime.closeArchivedChatTabInHostWindow({
          worktreeId: candidate.worktreeId,
          tabId: candidate.tabId,
          sessionIds: candidate.sessionIds
        })
        if (!pending) {
          return false
        }
        const reply = await pending
        if (!reply.closed) {
          return false
        }
        // Idempotent background retirement guarantees `isSessionInBackground` stays true (`closed === false`).
        await retireCapturedStructuredSessionSurface(
          host,
          candidate.tabSessionId,
          surface,
          runtime,
          true
        )
        runtime.notifyBotsChanged({ botIds: [candidate.bot.id], kinds: ['chats'] })
        return true
      }
      const retired = await retireCapturedStructuredSessionSurface(
        host,
        candidate.tabSessionId,
        surface,
        runtime,
        true
      )
      if (!retired.committed) {
        return false
      }
      runtime.notifyBotsChanged({ botIds: [candidate.bot.id], kinds: ['chats'] })
      return true
    }
  })
}

export function startArchivedChatTabRetention(
  runtime: OrcaRuntimeService,
  options: RuntimeArchivedChatTabRetentionOptions
): BotArchivedChatTabRetention {
  let service = retentionByRuntime.get(runtime)
  if (!service) {
    service = createRuntimeArchivedChatTabRetention(runtime, options)
    retentionByRuntime.set(runtime, service)
  }
  service.start()
  return service
}

export function disposeArchivedChatTabRetention(runtime: OrcaRuntimeService): void {
  const service = retentionByRuntime.get(runtime)
  if (!service) {
    return
  }
  service.dispose()
  retentionByRuntime.delete(runtime)
}

export function runArchivedChatTabRetentionSweep(
  runtime: OrcaRuntimeService,
  options: RuntimeArchivedChatTabRetentionOptions
): Promise<ArchivedChatTabSweepResult> {
  return createRuntimeArchivedChatTabRetention(runtime, options).sweep()
}
