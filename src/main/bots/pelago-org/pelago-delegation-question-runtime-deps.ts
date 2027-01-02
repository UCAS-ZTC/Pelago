// Runtime bridge helpers wiring delegation questions to structured sessions, pipelines, schedules, approval verification, and localized owner notices.
import type { Bot } from '../../../shared/bot-types'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import type { PelagoDelegationQuestionRecord } from '../../../shared/ztc-bots/pelago-delegation-question-contract'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { notesForAnswer, notesInsteadOfAsking } from './pelago-ask-after-notes'
import { readChatTurn } from './pelago-delegation-chat-turn'
import { checkBlockedApprovalForQuestion } from './pelago-delegation-question-approval-match'
import type { ActivePipelineStepContext } from './pelago-delegation-supervisor-types'
import { readOwnerTurn } from './pelago-owner-turn-record'
import { isRunningScheduledTask } from './pelago-unattended-work'
import { sendWorkMessageToBot } from './pelago-work-message'

function sayOwnerNotice(
  key: string,
  english: string,
  values?: Record<string, string | number>
): string {
  const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
  return translate(key, english, values)
}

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

/** Who there is and which departments, as the search in the company's notes needs it. */
export const companyOf = async (runtime: OrcaRuntimeService) => ({
  bots: runtime.bots.list(),
  departments: await runtime.pelagoOrg.listDepartments().catch(() => [])
})

export function buildQuestionRuntimeDeps(runtime: () => OrcaRuntimeService) {
  return {
    deliverWorkMessage: (
      bot: Parameters<typeof sendWorkMessageToBot>[1],
      sessionId: string | null,
      prompt: string,
      routing?: Parameters<typeof sendWorkMessageToBot>[4]
    ) => sendWorkMessageToBot(runtime(), bot, sessionId, prompt, routing),
    ownerWordsOfTurn: async (sessionId: string) =>
      (await import('./pelago-owner-words-of-turn')).ownerWordsOfTurn(runtime(), sessionId),
    hasSession: (sessionId: string) => hasPersistedOrOpenSession(sessionId),
    // Whether it works on a turn now. An agent whose program is merely open (`agentRunning`) is waiting for the answer.
    isTurnRunning: (sessionId: string) =>
      getStructuredAgentSessionHost()?.publishedWork(sessionId)?.working ?? false,
    isTurnWaiting: (sessionId: string) =>
      (getStructuredAgentSessionHost()?.publishedWork(sessionId)?.actionablePrompts.length ?? 0) > 0,
    readChatTurn,
    readOwnerTurn,
    findActivePipelineStepBySession: (sessionId: string) =>
      findActivePipelineStepContextForSession(runtime(), sessionId),
    isPipelineRunActive: (runId: string) => isPipelineRunStillActive(runtime(), runId),
    isScheduledAutomationSession: (sessionId: string) =>
      isRunningScheduledTask(runtime(), sessionId),
    checkBlockedApprovalForQuestion: (input: Parameters<typeof checkBlockedApprovalForQuestion>[1]) =>
      checkBlockedApprovalForQuestion(runtime(), input),
    notesInsteadOfAsking: async (input: { bot: Bot; sessionId: string; question: string }) =>
      notesInsteadOfAsking({ ...input, ...(await companyOf(runtime())) }),
    notesForAnswer: async (input: { bot: Bot; sessionId: string | null; question: string }) =>
      notesForAnswer({ ...input, ...(await companyOf(runtime())) }),
    notifyOwnerQuestion: async (question: PelagoDelegationQuestionRecord) => {
      const rt = runtime()
      const fallbackName = sayOwnerNotice(
        'pelago.org.delegation.question.employeeFallback',
        'Employee'
      )
      const askerName =
        (question.askerBotId
          ? rt.bots.list().find((b) => b.id === question.askerBotId)?.name
          : null) ?? fallbackName
      const settings = rt.requireStore?.().getSettings?.().notifications
      rt.dispatchOwnerNotice?.(
        {
          id: `pelago-question:${question.questionId}`,
          title: sayOwnerNotice(
            'pelago.org.delegation.question.noticeTitle',
            '{{name}} has a question',
            { name: askerName }
          ),
          body:
            question.taskTitle ||
            sayOwnerNotice(
              'pelago.org.delegation.question.noticeBodyFallback',
              'Needs your answer to continue'
            ),
          revealOnClick: true
        },
        settings
      )
    }
  }
}
