// Batch host projection of finished-task delegation state onto bot chats (O(1) store queries per bot).
import type { AgentSessionConversationView } from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import { isOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { chatPaneKey } from '../../shared/agent-session/view/structured-agent-session-projection'
import type { AgentStatusIpcPayload } from '../../shared/agent-status/contracts/agent-status-ipc-payload'
import type { Bot } from '../../shared/bot-types'
import type { BotChatRow } from '../../shared/bots/bot-chat-row'
import {
  isTerminalDelegationForFold,
  shouldFoldFinishedTaskChat,
  type BotChatFinishedTask
} from '../../shared/bots/bot-finished-task-chats'
import { isArchivedChat } from '../../shared/bots/bot-archived-chats'
import { latestLiveAgentStatusRowsByPaneKey } from '../../shared/agent-status/live-agent-status-rows'
import type { PelagoDelegationStatus } from '../../shared/ztc-bots/pelago-delegation-contract'
import { agentHookServer } from '../agent-hooks/server/agent-hook-server'
import { createCanonicalOrcaSessionResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import type { AgentSessionRecordReader } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import {
  readBotItemsNeedsYouChatIds,
  type BotItemsNeedsYouSource
} from './bot-items-needs-you-chats'
import type {
  BotDelegationChatStates,
  BotDelegationSessionRow
} from './pelago-org/pelago-delegation-chat-states'
import {
  readPelagoOrgDelegationChatStates,
  type PelagoOrgDelegationStatesSource
} from './pelago-org/pelago-delegation-chat-states-host'
import {
  hasPendingExecutionApprovalForDelegation,
  hasPendingExecutionApprovalForSession
} from './pelago-org/pelago-exec-approval-registry'

const CANCEL_STOP_GRACE_MS = 10_000

export type BotFinishedTaskInputs = {
  delegationStates: BotDelegationChatStates
  needsYouChatIds: ReadonlySet<string>
  externalPendingSessionIds: ReadonlySet<string>
}

export type RuntimeFinishedTaskSources = {
  pelagoOrg?: PelagoOrgDelegationStatesSource
  botItems?: BotItemsNeedsYouSource
  getAgentStatusSnapshotFn?: (() => readonly AgentStatusIpcPayload[]) | null
  listPendingExternalCliAsks?: () => readonly { sessionId?: string }[]
}

function delegationFinishedAt(row: Pick<BotDelegationSessionRow, 'settledAt' | 'updatedAt'>): number {
  return row.settledAt ?? row.updatedAt
}

function spokenAtForFinishedTask(
  record: AgentSessionConversationView | null,
  status: PelagoDelegationStatus,
  finishedAt: number
): number {
  const turn = record?.lastTurn
  if (!turn) {
    return 0
  }
  // Canceling an in-progress delegation immediately cancels its running turn; that stop edge is not new speech.
  if (
    status === 'canceled' &&
    turn.state === 'settled' &&
    turn.outcome === 'cancellation' &&
    turn.at <= finishedAt + CANCEL_STOP_GRACE_MS
  ) {
    return 0
  }
  return turn.at
}

/**
 * Reads all delegation and open-question inputs for one bot in a single batch (zero per-chat queries).
 * Fails closed (`null`) if any required store or pending-ask read fails so chats with unread questions never fold.
 */
export async function readRuntimeBotFinishedTaskInputs(
  runtime: RuntimeFinishedTaskSources,
  botId: string
): Promise<BotFinishedTaskInputs | null> {
  if (!runtime.pelagoOrg) {
    return null
  }
  const [delegationStates, needsYouIds] = await Promise.all([
    readPelagoOrgDelegationChatStates(runtime.pelagoOrg, botId),
    runtime.botItems ? readBotItemsNeedsYouChatIds(runtime.botItems, botId) : Promise.resolve([])
  ])
  if (delegationStates === null || needsYouIds === null) {
    return null
  }
  const externalPendingSessionIds = new Set<string>()
  try {
    const asks = runtime.listPendingExternalCliAsks
      ? runtime.listPendingExternalCliAsks()
      : agentHookServer.externalPreToolUseGate.listPendingAsks()
    for (const ask of asks) {
      if (ask.sessionId) {
        externalPendingSessionIds.add(ask.sessionId)
      }
    }
  } catch (error) {
    console.warn('[bots] failed to read pending external CLI asks for finished-task fold', error)
    return null
  }
  return {
    delegationStates,
    needsYouChatIds: new Set(needsYouIds),
    externalPendingSessionIds
  }
}

/** Maps each canonical chat root that belongs solely to terminal delegations to its finished-task metadata. */
export function resolveBotFinishedTasks(input: {
  homeRoot: string | null
  store: AgentSessionRecordReader | null
  rootOf: (sessionId: string) => string
  sessionOfChat: ReadonlyMap<string, string>
  rowByPaneKey: ReadonlyMap<string, AgentStatusIpcPayload>
  inputs: BotFinishedTaskInputs
  hasPendingExecApproval?: (
    sessionIds: readonly string[],
    delegationIds: readonly string[]
  ) => boolean
}): Map<string, BotChatFinishedTask> {
  const { delegationStates, needsYouChatIds, externalPendingSessionIds } = input.inputs
  const result = new Map<string, BotChatFinishedTask>()
  if (delegationStates.delegations.length === 0) {
    return result
  }
  const byChat = new Map<string, BotDelegationSessionRow[]>()
  for (const row of delegationStates.delegations) {
    const chatId = input.rootOf(row.assigneeSessionId)
    if (input.homeRoot !== null && chatId === input.homeRoot) {
      continue
    }
    const group = byChat.get(chatId)
    if (group) {
      group.push(row)
    } else {
      byChat.set(chatId, [row])
    }
  }
  const pendingDelegationIds = new Set(delegationStates.pendingDelegationIds)
  const pendingSessionRoots = new Set<string>()
  for (const sid of [...delegationStates.pendingSessionIds, ...externalPendingSessionIds]) {
    pendingSessionRoots.add(sid)
    pendingSessionRoots.add(input.rootOf(sid))
  }
  const checkExecApproval =
    input.hasPendingExecApproval ??
    ((sessionIds: readonly string[], delegationIds: readonly string[]) =>
      hasPendingExecutionApprovalForSession(sessionIds) ||
      delegationIds.some((id) => hasPendingExecutionApprovalForDelegation(id)))

  for (const [chatId, rows] of byChat) {
    // If any delegation linked to this chat is still active, awaiting acceptance, or unclosed-failed, never fold.
    if (rows.some((row) => !isTerminalDelegationForFold(row))) {
      continue
    }
    let latest = rows[0]!
    let latestAt = delegationFinishedAt(latest)
    for (let i = 1; i < rows.length; i += 1) {
      const candidate = rows[i]!
      const candidateAt = delegationFinishedAt(candidate)
      if (
        candidateAt > latestAt ||
        (candidateAt === latestAt && candidate.updatedAt > latest.updatedAt)
      ) {
        latest = candidate
        latestAt = candidateAt
      }
    }
    const liveSessionId = input.sessionOfChat.get(chatId) ?? chatId
    const record = input.store?.getRecord(liveSessionId) ?? input.store?.getRecord(chatId) ?? null
    const sessionIds = liveSessionId !== chatId ? [chatId, liveSessionId] : [chatId]
    const delegationIds = rows.map((row) => row.delegationId)
    const statusRow =
      input.rowByPaneKey.get(chatPaneKey(liveSessionId)) ??
      input.rowByPaneKey.get(chatPaneKey(chatId))
    const liveNeedsYou = statusRow?.state === 'blocked' || statusRow?.state === 'waiting'
    const hasPendingQuestionOrApproval =
      liveNeedsYou ||
      needsYouChatIds.has(chatId) ||
      sessionIds.some((id) => pendingSessionRoots.has(id)) ||
      delegationIds.some((id) => pendingDelegationIds.has(id)) ||
      checkExecApproval(sessionIds, delegationIds)
    const lastSpokenAt = spokenAtForFinishedTask(record, latest.status, latestAt)
    result.set(chatId, {
      delegationId: latest.delegationId,
      status: latest.status,
      finishedAt: latestAt,
      lastSpokenAt,
      ...(hasPendingQuestionOrApproval ? { hasPendingQuestionOrApproval: true } : {})
    })
  }
  return result
}

/** Loads and resolves finished-task chat metadata for a full chat-tree read; skipped on page reads. */
export async function readBotFinishedTasksForTree(input: {
  enabled: boolean
  botId: string
  readInputs?: (botId: string) => Promise<BotFinishedTaskInputs | null>
  homeRoot: string | null
  store: AgentSessionRecordReader | null
  rootOf: (sessionId: string) => string
  sessionOfChat: ReadonlyMap<string, string>
  rowByPaneKey: ReadonlyMap<string, AgentStatusIpcPayload>
}): Promise<Map<string, BotChatFinishedTask> | undefined> {
  if (!input.enabled || !input.readInputs) {
    return undefined
  }
  const inputs = await input.readInputs(input.botId).catch(() => null)
  return inputs ? resolveBotFinishedTasks({ ...input, inputs }) : undefined
}

/** Attaches `finishedTask` markers (including live `folded` verdict) onto `bots.chats` rows in one batch. */
export async function annotateBotChatRowsWithFinishedTasks(
  runtime: RuntimeFinishedTaskSources,
  bot: Pick<Bot, 'chatSessionId'> & { id?: string },
  store: AgentSessionRecordReader | null,
  rows: readonly BotChatRow[],
  now = Date.now(),
  rootOfOverride?: (id: string) => string
): Promise<BotChatRow[]> {
  if (!bot.id || rows.length === 0 || !runtime.pelagoOrg) {
    return [...rows]
  }
  const inputs = await readRuntimeBotFinishedTaskInputs(runtime, bot.id)
  if (!inputs || inputs.delegationStates.delegations.length === 0) {
    return [...rows]
  }
  const canonical = store ? createCanonicalOrcaSessionResolver(store) : (id: string) => id
  const rootOf = rootOfOverride ?? ((id: string) => (isOrcaSessionId(id) ? canonical(id) : id))
  const homeRoot =
    bot.chatSessionId && isOrcaSessionId(bot.chatSessionId) ? rootOf(bot.chatSessionId) : null
  const sessionOfChat = new Map<string, string>()
  for (const record of store?.listRecords() ?? []) {
    if (isOrcaSessionId(record.sessionId)) {
      sessionOfChat.set(rootOf(record.sessionId), record.sessionId)
    }
  }
  const rowByPaneKey = latestLiveAgentStatusRowsByPaneKey(runtime.getAgentStatusSnapshotFn?.() ?? [])
  const finishedByChat = resolveBotFinishedTasks({
    homeRoot,
    store,
    rootOf,
    sessionOfChat,
    rowByPaneKey,
    inputs
  })
  if (finishedByChat.size === 0) {
    return [...rows]
  }
  return rows.map((row) => {
    const finished = finishedByChat.get(row.id)
    if (!finished) {
      return row
    }
    const liveSessionId = sessionOfChat.get(row.id)
    const statusRow =
      (liveSessionId ? rowByPaneKey.get(chatPaneKey(liveSessionId)) : undefined) ??
      rowByPaneKey.get(chatPaneKey(row.id))
    const live =
      statusRow?.state === 'blocked' || statusRow?.state === 'waiting'
        ? ('needs-you' as const)
        : statusRow?.state === 'working'
          ? ('replying' as const)
          : ('idle' as const)
    const candidate = {
      chatId: row.id,
      ...(liveSessionId && liveSessionId !== row.id ? { liveSessionId } : {}),
      home: row.home,
      self: row.self,
      live,
      lastActiveAt: row.lastActivityAt,
      finishedTask: finished
    }
    const folded = !row.closed && shouldFoldFinishedTaskChat(candidate, { now })
    const archived = !row.closed && isArchivedChat(candidate, { now })
    return {
      ...row,
      finishedTask: {
        delegationId: finished.delegationId,
        status: finished.status,
        finishedAt: finished.finishedAt,
        folded
      },
      ...(archived ? { archived: true as const } : {})
    }
  })
}
