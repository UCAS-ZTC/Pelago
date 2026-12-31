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

const WORKFLOW_CREATE_REQUEST_RE =
  /(?:\u521b\u5efa|\u5275\u5efa|\u65b0\u5efa|\u5efa\u7acb|\u5efa\u4e00?[\u4e2a\u500b]|\u5efa|\u642d\u5efa|\u8bbe\u7f6e|\u8a2d\u7f6e|\u505a\u4e00?[\u4e2a\u500b])[^\n]{0,24}(?:\u5de5\u4f5c\u6d41(?:\u7a0b)?|\u6d41\u7a0b|workflow|pipeline)|\b(?:create|build|set\s+up|make|design)\b[^\n]{0,40}\b(?:workflow|pipeline)\b/i

const WORKFLOW_CREATE_NEGATION_RE =
  /(?:\u4e0d\u8981|\u4e0d\u7528|\u522b|\u5225|\u4e0d\u5efa|\u4e0d\u521b\u5efa|\u4e0d\u5275\u5efa|\u65e0\u9700|\u7121\u9700|\u4e0d\u5fc5)[^\n]{0,12}(?:\u5de5\u4f5c\u6d41(?:\u7a0b)?|\u6d41\u7a0b|workflow|pipeline)|\b(?:don'?t|do\s+not|never|no|not)\b[^\n]{0,24}\b(?:workflow|pipeline)\b/i

function isOwnerDirectWorkflowDelegation(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') {
    return false
  }
  const rec = raw as {
    issuerBotId?: string | null
    parentDelegationId?: string | null
    title?: string
    body?: string
    acceptanceCriteria?: string | null
  }
  if (rec.issuerBotId !== null || Boolean(rec.parentDelegationId)) {
    return false
  }
  const text = [rec.title ?? '', rec.body ?? '', rec.acceptanceCriteria ?? ''].join('\n').trim()
  if (!text) {
    return false
  }
  return WORKFLOW_CREATE_REQUEST_RE.test(text) && !WORKFLOW_CREATE_NEGATION_RE.test(text)
}

/** Whether the owner is asking for this themselves in this chat: no scheduled task and no task from a manager is
 *  what the chat is working on. An owner-direct delegation (no manager relay) that explicitly asks to create a
 *  workflow also counts for self-only workflow creation when this turn has not read external content. */
export function ownerIsAskingInChat(
  sources: Pick<Sources, 'listAutomationRuns'>,
  sessionId: string,
  activeDelegation: unknown,
  options?: {
    forSelfWorkflowCreate?: boolean
    turnReadExternalContent?: boolean
  }
): boolean {
  if (isRunningScheduledTask(sources, sessionId)) {
    return false
  }
  if (!activeDelegation) {
    return true
  }
  return (
    options?.forSelfWorkflowCreate === true &&
    options?.turnReadExternalContent !== true &&
    isOwnerDirectWorkflowDelegation(activeDelegation)
  )
}
