// Ends the work of a task's chat for good: its turn, what it left running in the background, its sub-agents and
// workers, and every call that still waits. Says what really happened, never what was only asked for.
import { stopStructuredSessionAsHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host-stop'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { stopToolRequestsOfSession } from '../../pelago-tools/entrance/tool-entrance-runtime'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botGroupRoomOfSession } from '../bot-group-runtime'
import {
  listSubrunRecords,
  stopSubrunForCaller
} from '../pelago-model-routing/pelago-model-subrun-registry'
import { descendantSessionsOf } from '../pelago-model-routing/pelago-model-subrun-slots'
import {
  cancelExecutionApprovalsForDelegation,
  cancelExecutionApprovalsForSession
} from './pelago-exec-approval-registry'
import { expandSessionLineageIds } from './pelago-session-lineage-ids'
import { markTaskChatStopped } from './pelago-stopped-task-chats'

const CALLER = 'pelago-delegation:stop'
/** How long a program may take to end before the owner is told that it still runs. */
const ENDS_WITHIN_MS = 15_000

/** `shared`: the employee's main chat or a room, where other work goes on; never ended for one task. */
export type ChatStopOutcome = 'stopped' | 'shared' | 'running'

export function isSharedEmployeeChat(runtime: OrcaRuntimeService, sessionId: string): boolean {
  const ids = expandSessionLineageIds(sessionId)
  return (
    Boolean(botGroupRoomOfSession(runtime, sessionId)) ||
    runtime.bots.list().some((bot) => Boolean(bot.chatSessionId) && ids.includes(bot.chatSessionId!))
  )
}

/** The chat with every worker and sub-agent started from it, at every depth. */
export function chatsBelongingTo(runtime: OrcaRuntimeService, sessionId: string): string[] {
  const db = runtime.getExistingOrchestrationDb?.()
  const found = new Set<string>(descendantSessionsOf(sessionId))
  for (const id of found) {
    const links = db?.listDispatchLinksCreatedByAny({
      orcaSessionIds: expandSessionLineageIds(id),
      paneKeys: []
    })
    for (const link of links ?? []) {
      if ((link.status === 'pending' || link.status === 'dispatched') && link.assigneeOrcaSessionId) {
        // A set that grows is walked to its end.
        descendantSessionsOf(link.assigneeOrcaSessionId).forEach((child) => found.add(child))
      }
    }
  }
  return [...found]
}

async function within<T>(work: Promise<T>, ms: number): Promise<T | 'late'> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), ms)
  })
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

/** True once its program has ended, with everything that ran in it. */
async function endChat(host: StructuredAgentSessionHost, sessionId: string): Promise<boolean> {
  if (!host.deps.store.getConversation(sessionId)) {
    return true
  }
  // The stop withdraws what waits in the queue and ends the turn; the close then ends the program, and with it the
  // commands that outlive a turn, which a stop of a resting chat leaves alone.
  await stopStructuredSessionAsHost(host, sessionId, CALLER)
  await host.close(sessionId, 'user-close').catch((error: unknown) =>
    console.warn(`[pelago-org] the chat ${sessionId} of a stopped task did not close:`, error)
  )
  return !host.agentRunning(sessionId)
}

async function stopSubrunsOf(runtime: OrcaRuntimeService, sessionId: string): Promise<void> {
  const running = await listSubrunRecords({ callerSessionId: sessionId, status: 'running', limit: 200 })
  await Promise.all(
    running.map((run) => stopSubrunForCaller(runtime, { isOwner: true, id: run.runId }).catch(() => undefined))
  )
}

export async function stopTaskChat(
  runtime: OrcaRuntimeService,
  sessionId: string,
  delegationId?: string | null
): Promise<ChatStopOutcome> {
  if (delegationId) {
    // Also when the database already says `canceled`.
    cancelExecutionApprovalsForDelegation(delegationId)
  }
  if (isSharedEmployeeChat(runtime, sessionId)) {
    return 'shared'
  }
  const chats = chatsBelongingTo(runtime, sessionId)
  chats.forEach((id) => markTaskChatStopped(id))
  const host = getStructuredAgentSessionHost()
  const ended = await Promise.all(
    chats.map(async (id) => {
      stopToolRequestsOfSession(id)
      cancelExecutionApprovalsForSession(id, 'Its task was stopped.')
      runtime.pelagoPrCi?.untrackForSession(id)
      await stopSubrunsOf(runtime, id).catch(() => undefined)
      const isEnded = host ? (await within(endChat(host, id), ENDS_WITHIN_MS)) === true : true
      markTaskChatStopped(id)
      return isEnded
    })
  )
  return ended.every(Boolean) ? 'stopped' : 'running'
}
