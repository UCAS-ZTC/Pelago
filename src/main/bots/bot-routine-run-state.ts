// Host projection of finished routine scheduled/event run state onto bot chats (fail-closed, batched).
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { chatPaneKey } from '../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentStatusIpcPayload } from '../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { Automation } from '../../shared/automations/automation-definition'
import {
  isFinalAutomationRunStatus,
  type AutomationRun
} from '../../shared/automations/history/automation-run'
import type { BotChatRoutineRun } from '../../shared/bots/bot-routine-run-chats'
import { BoundedMap } from '../../shared/collections/bounded-map'
import { agentHookServer } from '../agent-hooks/server/agent-hook-server'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { AgentSessionRecordReader } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readBotItemsNeedsYouChatIds } from './bot-items-needs-you-chats'
import { hasPendingExecutionApprovalForSession } from './pelago-org/pelago-exec-approval-registry'
import { readPelagoOrgDelegationChatStates } from './pelago-org/pelago-delegation-chat-states-host'
import type { ZtcWakeBotSessionDispatch } from './ztc-events/ztc-events-dispatch-keyset'

const ownerSpokeCache = new BoundedMap<string, { lastTurnAt: number; ownerSpoke: boolean }>({
  maxEntries: 1_024
})
const liveOwnerSpokeSessions = new Set<string>()

/** Records immediately when the owner sends a message in `sessionId` so folded routine runs unfold live. */
export function noteOwnerSpokeInSession(sessionId: string): void {
  if (!sessionId) {
    return
  }
  liveOwnerSpokeSessions.add(sessionId)
  ownerSpokeCache.delete(sessionId)
}

/** Pure test for whether a journal item is a genuine owner-typed message (never an automation prompt or system note). */
export function isOwnerSpokenJournalMessage(item: Pick<AgentJournalRenderItem, 'body'>): boolean {
  const body = item.body
  if (body.kind !== 'message' || body.role !== 'user') {
    return false
  }
  if (
    body.from ||
    body.origin !== undefined ||
    body.asker ||
    body.memorySource ||
    body.automationRun ||
    body.triggeredBy
  ) {
    return false
  }
  if (body.typedBy?.by === 'agent') {
    return false
  }
  if (body.typedBy?.by === 'device' && body.typedBy.own !== true) {
    return false
  }
  return true
}

export type BotRoutineRunInputs = {
  needsOwnerSessionIds: ReadonlySet<string>
  needsOwnerRunIds: ReadonlySet<string>
  needsYouChatIds: ReadonlySet<string>
  pendingSessionIds: ReadonlySet<string>
  externalPendingSessionIds: ReadonlySet<string>
  wakeBotDispatches: readonly ZtcWakeBotSessionDispatch[]
  /** Checks whether the owner has spoken in `sessionId`; MUST fail closed (`true`) on read errors. */
  hasOwnerSpoken: (sessionId: string, lastTurnAt: number) => Promise<boolean>
}

async function defaultHasOwnerSpoken(sessionId: string, lastTurnAt: number): Promise<boolean> {
  if (liveOwnerSpokeSessions.has(sessionId)) {
    return true
  }
  const cached = ownerSpokeCache.get(sessionId)
  if (cached && cached.lastTurnAt === lastTurnAt) {
    return cached.ownerSpoke
  }
  const host = getStructuredAgentSessionHost()
  if (!host) {
    // Fail closed when journal host is unavailable so chats with owner messages never hide.
    return true
  }
  try {
    const reads = await host.journalReads(sessionId)
    const { snapshot } = await reads.operationWindow({ latestTurns: 30, withoutToolOutput: true })
    const spoke = snapshot.items.some((item) => isOwnerSpokenJournalMessage(item))
    ownerSpokeCache.set(sessionId, { lastTurnAt, ownerSpoke: spoke })
    return spoke
  } catch {
    return true
  }
}

/** Batch-loads attention & wake-bot metadata for one bot; returns `null` (fail-closed) on critical store errors. */
export async function readRuntimeBotRoutineRunInputs(
  runtime: Partial<
    Pick<OrcaRuntimeService, 'pelagoOrg' | 'botItems' | 'ztcEvents'>
  > & {
    listPendingExternalCliAsks?: () => readonly { sessionId?: string }[]
    hasOwnerSpoken?: (sessionId: string, lastTurnAt: number) => Promise<boolean>
  },
  botId: string
): Promise<BotRoutineRunInputs | null> {
  try {
    const [activeNeedsOwner, delegationStates, needsYouIds, wakeBotDispatches] = await Promise.all([
      runtime.pelagoOrg?.automationGuards?.listActiveNeedsOwner?.() ?? Promise.resolve([]),
      runtime.pelagoOrg ? readPelagoOrgDelegationChatStates(runtime.pelagoOrg, botId) : Promise.resolve(null),
      runtime.botItems ? readBotItemsNeedsYouChatIds(runtime.botItems, botId) : Promise.resolve([]),
      runtime.ztcEvents?.listWakeBotNewChatDispatches?.(botId).catch(() => []) ?? Promise.resolve([])
    ])
    if (needsYouIds === null || (runtime.pelagoOrg && delegationStates === null)) {
      return null
    }
    const externalPendingSessionIds = new Set<string>()
    const asks = runtime.listPendingExternalCliAsks
      ? runtime.listPendingExternalCliAsks()
      : agentHookServer.externalPreToolUseGate.listPendingAsks()
    for (const ask of asks) {
      if (ask.sessionId) {
        externalPendingSessionIds.add(ask.sessionId)
      }
    }
    const needsOwnerSessionIds = new Set<string>()
    const needsOwnerRunIds = new Set<string>()
    for (const rec of activeNeedsOwner) {
      if (rec.sessionId) {
        needsOwnerSessionIds.add(rec.sessionId)
      }
      if (rec.runId) {
        needsOwnerRunIds.add(rec.runId)
      }
    }
    return {
      needsOwnerSessionIds,
      needsOwnerRunIds,
      needsYouChatIds: new Set(needsYouIds),
      pendingSessionIds: new Set(delegationStates?.pendingSessionIds ?? []),
      externalPendingSessionIds,
      wakeBotDispatches,
      hasOwnerSpoken: runtime.hasOwnerSpoken ?? defaultHasOwnerSpoken
    }
  } catch {
    return null
  }
}

function runFinishedAt(run: AutomationRun): number {
  return (
    run.outputSnapshot?.capturedAt ??
    run.usage?.collectedAt ??
    run.precheckResult?.completedAt ??
    run.startedAt ??
    run.dispatchedAt ??
    run.createdAt
  )
}

/** Resolves `BotChatRoutineRun` metadata for dedicated scheduled/event run chats of one bot. */
export async function resolveBotRoutineRuns(input: {
  homeRoot: string | null
  automationById: ReadonlyMap<string, Automation>
  runs: readonly AutomationRun[]
  store: AgentSessionRecordReader | null
  rootOf: (sessionId: string) => string
  sessionOfChat: ReadonlyMap<string, string>
  rowByPaneKey: ReadonlyMap<string, AgentStatusIpcPayload>
  inputs: BotRoutineRunInputs
  hasPendingExecApproval?: (sessionIds: readonly string[]) => boolean
}): Promise<Map<string, BotChatRoutineRun>> {
  const result = new Map<string, BotChatRoutineRun>()
  const { inputs } = input
  const pendingRoots = new Set<string>()
  for (const sid of [
    ...inputs.pendingSessionIds,
    ...inputs.externalPendingSessionIds,
    ...inputs.needsOwnerSessionIds
  ]) {
    pendingRoots.add(sid)
    pendingRoots.add(input.rootOf(sid))
  }
  const checkExecApproval =
    input.hasPendingExecApproval ?? ((ids: readonly string[]) => hasPendingExecutionApprovalForSession(ids))

  // 1. Group scheduled & event AutomationRuns that ran in dedicated per-run chats (`runsIn !== 'chat'`).
  const runsByChat = new Map<string, { automation: Automation; runs: AutomationRun[] }>()
  for (const run of input.runs) {
    if (
      (run.trigger !== 'scheduled' && run.trigger !== 'event') ||
      run.sessionKind !== 'chat' ||
      !run.chatSessionId
    ) {
      continue
    }
    const automation = input.automationById.get(run.automationId)
    if (!automation || automation.bot?.runsIn === 'chat') {
      continue
    }
    const chatId = input.rootOf(run.chatSessionId)
    if (input.homeRoot !== null && chatId === input.homeRoot) {
      continue
    }
    const bucket = runsByChat.get(chatId)
    if (bucket) {
      bucket.runs.push(run)
    } else {
      runsByChat.set(chatId, { automation, runs: [run] })
    }
  }

  for (const [chatId, { automation, runs }] of runsByChat) {
    // Still running: keep active and visible.
    if (runs.some((r) => !isFinalAutomationRunStatus(r.status))) {
      continue
    }
    const latest = runs.reduce((best, cur) => (runFinishedAt(cur) >= runFinishedAt(best) ? cur : best), runs[0]!)
    const liveSessionId = input.sessionOfChat.get(chatId) ?? chatId
    const sessionIds = liveSessionId !== chatId ? [chatId, liveSessionId] : [chatId]
    const record = input.store?.getRecord(liveSessionId) ?? input.store?.getRecord(chatId) ?? null
    const statusRow =
      input.rowByPaneKey.get(chatPaneKey(liveSessionId)) ?? input.rowByPaneKey.get(chatPaneKey(chatId))
    const liveNeedsYou = statusRow?.state === 'blocked' || statusRow?.state === 'waiting'
    const failed = runs.some((r) => r.status === 'dispatch_failed')
    const needsOwner =
      runs.some(
        (r) =>
          r.outcome === 'needs_owner' ||
          r.status === 'skipped_needs_interactive_auth' ||
          inputs.needsOwnerRunIds.has(r.id)
      ) ||
      liveNeedsYou ||
      inputs.needsYouChatIds.has(chatId) ||
      sessionIds.some((id) => pendingRoots.has(id)) ||
      checkExecApproval(sessionIds)
    const lastTurnAt = record?.lastTurn?.at ?? latest.createdAt
    const ownerSpoke = await inputs.hasOwnerSpoken(liveSessionId, lastTurnAt)
    result.set(chatId, {
      taskKey: `auto:${automation.id}`,
      taskName: automation.name,
      source: latest.trigger === 'event' ? 'event' : 'scheduled',
      runId: latest.id,
      finishedAt: runFinishedAt(latest),
      ...(ownerSpoke ? { ownerSpoke: true } : {}),
      ...(failed || needsOwner ? { needsAttention: true } : {})
    })
  }

  // 2. Also fold clean finished `ztc-events` `wake_bot` (`target: 'new_chat'`) chats under their event rule name.
  for (const dsp of inputs.wakeBotDispatches) {
    const chatId = input.rootOf(dsp.sessionId)
    if ((input.homeRoot !== null && chatId === input.homeRoot) || result.has(chatId)) {
      continue
    }
    const liveSessionId = input.sessionOfChat.get(chatId) ?? chatId
    const sessionIds = liveSessionId !== chatId ? [chatId, liveSessionId] : [chatId]
    const statusRow =
      input.rowByPaneKey.get(chatPaneKey(liveSessionId)) ?? input.rowByPaneKey.get(chatPaneKey(chatId))
    if (statusRow?.state === 'working') {
      continue
    }
    const record = input.store?.getRecord(liveSessionId) ?? input.store?.getRecord(chatId) ?? null
    const liveNeedsYou = statusRow?.state === 'blocked' || statusRow?.state === 'waiting'
    const failed = dsp.status === 'failed' || record?.lastTurn?.outcome === 'failure'
    const needsAttention =
      failed ||
      liveNeedsYou ||
      inputs.needsYouChatIds.has(chatId) ||
      sessionIds.some((id) => pendingRoots.has(id)) ||
      checkExecApproval(sessionIds)
    const lastTurnAt = record?.lastTurn?.at ?? dsp.finishedAt
    const ownerSpoke = await inputs.hasOwnerSpoken(liveSessionId, lastTurnAt)
    result.set(chatId, {
      taskKey: `event-rule:${dsp.ruleId}`,
      taskName: dsp.ruleName,
      source: 'event',
      runId: dsp.dispatchId,
      finishedAt: dsp.finishedAt,
      ...(ownerSpoke ? { ownerSpoke: true } : {}),
      ...(needsAttention ? { needsAttention: true } : {})
    })
  }

  return result
}
