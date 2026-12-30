// Runtime bridge helpers wiring delegation questions to structured sessions, pipelines, schedules, and owner notices.
import type { PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { isRunningScheduledTask } from './pelago-unattended-work'
import type { ActivePipelineStepContext } from './pelago-delegation-supervisor-types'
import { sendWorkMessageToBot } from './pelago-work-message'

export function hasPersistedOrOpenSession(sessionId: string): boolean {
  if (!sessionId.trim()) {
    return false
  }
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return false
  }
  return host.hasSession(sessionId) || Boolean(host.deps.store.getConversation(sessionId))
}

export async function findActivePipelineStepContextForSession(
  runtime: OrcaRuntimeService,
  sessionId: string
): Promise<ActivePipelineStepContext | null> {
  const step = await runtime.pelagoPipelines.findActiveStepBySession(sessionId).catch(() => null)
  if (!step) {
    return null
  }
  const run = await runtime.pelagoPipelines.getRun(step.runId).catch(() => null)
  if (!run) {
    return null
  }
  const draft = await runtime.pelagoPipelines.getDraft(run.pipelineId).catch(() => null)
  return {
    runId: run.runId,
    stepExecId: step.stepExecId,
    nodeTitle: step.nodeTitle,
    pipelineName: run.pipelineName,
    initiatedByBotId: run.initiatedByBotId,
    ownerSessionId: draft?.sessionId ?? null
  }
}

export async function isPipelineRunStillActive(
  runtime: OrcaRuntimeService,
  runId: string
): Promise<boolean> {
  const run = await runtime.pelagoPipelines.getRun(runId).catch(() => null)
  if (!run) {
    return false
  }
  return run.status === 'submitted' || run.status === 'working' || run.status === 'input-required'
}

export function buildQuestionRuntimeDeps(runtime: () => OrcaRuntimeService) {
  return {
    deliverWorkMessage: (
      bot: Parameters<typeof sendWorkMessageToBot>[1],
      sessionId: string | null,
      prompt: string,
      routing?: Parameters<typeof sendWorkMessageToBot>[4]
    ) => sendWorkMessageToBot(runtime(), bot, sessionId, prompt, routing),
    hasSession: (sessionId: string) => hasPersistedOrOpenSession(sessionId),
    findActivePipelineStepBySession: (sessionId: string) =>
      findActivePipelineStepContextForSession(runtime(), sessionId),
    isPipelineRunActive: (runId: string) => isPipelineRunStillActive(runtime(), runId),
    isScheduledAutomationSession: (sessionId: string) =>
      isRunningScheduledTask(runtime(), sessionId),
    notifyOwnerQuestion: async (question: PelagoDelegationQuestionRecord) => {
      const rt = runtime()
      const askerName =
        (question.askerBotId
          ? rt.bots.list().find((b) => b.id === question.askerBotId)?.name
          : null) ?? 'Employee'
      const settings = rt.requireStore?.().getSettings?.().notifications
      rt.dispatchOwnerNotice?.(
        {
          id: `pelago-question:${question.questionId}`,
          title: `${askerName} has a question`,
          body: question.taskTitle || 'Needs your answer to continue',
          revealOnClick: true
        },
        settings
      )
    }
  }
}
