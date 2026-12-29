// Work an employee does while nobody is in the chat with them: a scheduled task in a chat of its own.
import {
  isFinalAutomationRunStatus,
  type AutomationRun
} from '../../../shared/automations/history/automation-run'

type Sources = {
  listAutomationRuns: () => readonly Pick<AutomationRun, 'automationId' | 'chatSessionId' | 'status'>[]
  requireStore: () => { listAutomations?: () => readonly { id: string; name: string }[] }
  bots: { list: () => readonly { id: string; chatSessionId?: string | null }[] }
}

/** Whether a scheduled task is what this chat is working on right now, the employee's main chat included. */
export function isRunningScheduledTask(
  sources: Pick<Sources, 'listAutomationRuns'>,
  sessionId: string
): boolean {
  return sources
    .listAutomationRuns()
    .some((run) => run.chatSessionId === sessionId && !isFinalAutomationRunStatus(run.status))
}

/** The scheduled task this chat is running now, by name. Null in an employee's main chat, where the owner
 *  may be the one talking, and once the run has ended, since whoever writes there next is a person. */
export function scheduledTaskOfChat(
  sources: Sources,
  sessionId: string,
  botId: string
): string | null {
  if (sources.bots.list().find((bot) => bot.id === botId)?.chatSessionId === sessionId) {
    return null
  }
  const run = sources
    .listAutomationRuns()
    .find((entry) => entry.chatSessionId === sessionId && !isFinalAutomationRunStatus(entry.status))
  const task = run && sources.requireStore().listAutomations?.().find(({ id }) => id === run.automationId)
  return task?.name ?? null
}

/** Whether the owner is asking for this themselves in this chat: no scheduled task and no task from a manager is
 *  what the chat is working on. Only for a turn already known to act for the owner. */
export function ownerIsAskingInChat(
  sources: Pick<Sources, 'listAutomationRuns'>,
  sessionId: string,
  activeDelegation: unknown
): boolean {
  return !activeDelegation && !isRunningScheduledTask(sources, sessionId)
}
