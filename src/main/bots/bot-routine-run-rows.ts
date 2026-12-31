// Attaches `routineRun` folding markers onto `bots.chats` rows (for `pelago bot chats`).
import { isOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { chatPaneKey } from '../../shared/agent-session/view/structured-agent-session-projection'
import { latestLiveAgentStatusRowsByPaneKey } from '../../shared/agent-status/live-agent-status-rows'
import type { Bot } from '../../shared/bot-types'
import type { BotChatRow } from '../../shared/bots/bot-chat-row'
import { shouldFoldRoutineRunChat } from '../../shared/bots/bot-routine-run-chats'
import { isArchivedChat } from '../../shared/bots/bot-archived-chats'
import { createCanonicalOrcaSessionResolver } from '../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import type { AgentSessionRecordReader } from '../runtime/orchestration/addressing/session-lineage/structured-session-lineage'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import {
  readRuntimeBotRoutineRunInputs,
  resolveBotRoutineRuns
} from './bot-routine-run-state'

export async function annotateBotChatRowsWithRoutineRuns(
  runtime: Partial<
    Pick<
      OrcaRuntimeService,
      'pelagoOrg' | 'botItems' | 'ztcEvents' | 'listAutomations' | 'listAutomationRuns' | 'getAgentStatusSnapshotFn'
    >
  >,
  bot: Pick<Bot, 'chatSessionId' | 'folderWorkspaceId'> & { id?: string },
  store: AgentSessionRecordReader | null,
  rows: readonly BotChatRow[],
  now = Date.now()
): Promise<BotChatRow[]> {
  if (!bot.id || rows.length === 0) {
    return [...rows]
  }
  const inputs = await readRuntimeBotRoutineRunInputs(runtime, bot.id)
  if (!inputs) {
    return [...rows]
  }
  const automations = (() => {
    try {
      return runtime.listAutomations?.().filter((a) => a.bot?.botId === bot.id) ?? []
    } catch {
      return []
    }
  })()
  const automationById = new Map(automations.map((a) => [a.id, a]))
  const runs = automations.flatMap((a) => {
    try {
      return [...(runtime.listAutomationRuns?.(a.id) ?? [])]
    } catch {
      return []
    }
  })
  if (runs.length === 0 && inputs.wakeBotDispatches.length === 0) {
    return [...rows]
  }
  const canonical = store ? createCanonicalOrcaSessionResolver(store) : (id: string) => id
  const rootOf = (id: string) => (isOrcaSessionId(id) ? canonical(id) : id)
  const homeRoot =
    bot.chatSessionId && isOrcaSessionId(bot.chatSessionId) ? rootOf(bot.chatSessionId) : null
  const sessionOfChat = new Map<string, string>()
  for (const record of store?.listRecords() ?? []) {
    if (isOrcaSessionId(record.sessionId)) {
      sessionOfChat.set(rootOf(record.sessionId), record.sessionId)
    }
  }
  const rowByPaneKey = latestLiveAgentStatusRowsByPaneKey(runtime.getAgentStatusSnapshotFn?.() ?? [])
  const routineByChat = await resolveBotRoutineRuns({
    homeRoot,
    automationById,
    runs,
    store,
    rootOf,
    sessionOfChat,
    rowByPaneKey,
    inputs
  })
  if (routineByChat.size === 0) {
    return [...rows]
  }
  return rows.map((row) => {
    const rr = routineByChat.get(row.id)
    if (!rr) {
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
      routineRun: rr
    }
    const folded = !row.closed && shouldFoldRoutineRunChat(candidate, { now })
    const archived = !row.closed && isArchivedChat(candidate, { now })
    return {
      ...row,
      routineRun: {
        taskKey: rr.taskKey,
        taskName: rr.taskName,
        source: rr.source,
        runId: rr.runId,
        finishedAt: rr.finishedAt,
        folded
      },
      ...(archived ? { archived: true as const } : {})
    }
  })
}
