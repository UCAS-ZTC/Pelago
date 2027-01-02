// Bot lifecycle hooks (turn completion, request failure, unavailability) delegated by PelagoOrgHost.
import { botTurnFailureText } from '../../../shared/bots/bot-group'
import { stopToolRequestsOfEmployee } from '../../pelago-tools/entrance/tool-entrance-runtime'
import type { StructuredAgentSessionRequestFailure } from '../../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { lookAtOwnWork } from '../pelago-claims/claims-own-work-host'
import { botOfSessionOrPersona } from '../bot-session-tabs'
import type { PelagoApprovalDesk } from './pelago-approval-desk'
import type { PelagoAutomationGuardHostOps } from './pelago-automation-guard-host-ops'
import type { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import { cancelExecutionApprovalsForBot } from './pelago-exec-approval-registry'

export type PelagoOrgBotHookDeps = {
  hasActiveStore: () => Promise<boolean>
  runtime: () => OrcaRuntimeService
  supervisor: PelagoDelegationSupervisor
  approvals: PelagoApprovalDesk
  automationGuards: PelagoAutomationGuardHostOps
}

export async function handleOrgBotTurnFinished(
  deps: PelagoOrgBotHookDeps,
  input: {
    botId: string
    sessionId: string
    turnId?: string
    outcome: string
    assistantText?: string
    structuredResult?: Record<string, unknown> | null
  }
): Promise<void> {
  const { botId, sessionId, turnId } = input
  // Behind everything else, which may open the next turn; the owner needs no company for it.
  const lookAtWork = async (): Promise<void> => {
    if (turnId && input.outcome === 'success') {
      await lookAtOwnWork(deps.runtime, { botId, sessionId, turnId, lastWords: input.assistantText ?? '' })
    }
  }
  if (!(await deps.hasActiveStore())) {
    return lookAtWork()
  }
  // After a failure the same request is sent again by whoever takes over, and a turn the owner stopped stays stopped.
  if (turnId && input.outcome === 'success') {
    await deps.approvals.managerTurnFinished({ botId, sessionId, turnId }).catch((error: unknown) => {
      console.warn('[pelago-org] could not look for requests a turn left unanswered', error)
    })
  }
  await deps.supervisor.onSubordinateTurnFinished(input).catch((error: unknown) => {
    console.warn('[pelago-org] subordinate turn supervision failed', error)
  })
  if (input.outcome !== 'superseded') {
    await deps.supervisor.onIssuerTurnFinished(input).catch(() => 0)
    await deps.supervisor.remindOfOwnerWords(input).catch((error: unknown) => {
      console.warn('[pelago-org] could not look whether the owner\u2019s words were passed on', error)
    })
    await deps.supervisor.flushPendingBatchInterimReviews({ botId: input.botId }).catch(() => 0)
  }
  await lookAtWork()
}

/** The manager decides by it: told only "Agent antigravity failure", one took a used-up quota for a broken program. */
export async function whyItFailed(
  failure: Pick<StructuredAgentSessionRequestFailure, 'agent' | 'outcome' | 'death' | 'read'>
): Promise<string> {
  if (failure.death?.reason) {
    return failure.death.reason
  }
  const snapshot = await failure.read().catch(() => null)
  return (
    (snapshot ? botTurnFailureText(snapshot.items)?.trim() : null) ||
    `Agent ${failure.agent} ${failure.outcome}.`
  )
}

export async function handleOrgBotRequestFailed(
  deps: PelagoOrgBotHookDeps,
  failure: StructuredAgentSessionRequestFailure,
  why?: string
): Promise<void> {
  if (!(await deps.hasActiveStore())) {
    return
  }
  const bot = botOfSessionOrPersona(deps.runtime().bots, failure.sessionId)
  if (!bot) {
    return
  }
  await handleOrgBotTurnFinished(deps, {
    botId: bot.id,
    sessionId: failure.sessionId,
    outcome: failure.outcome,
    assistantText: why ?? (await whyItFailed(failure))
  })
}

export async function handleOrgBotUnavailable(
  deps: PelagoOrgBotHookDeps,
  botId: string,
  reason: string
): Promise<void> {
  cancelExecutionApprovalsForBot(botId, `Employee unavailable (${reason}) before approval.`)
  stopToolRequestsOfEmployee(botId)
  deps.runtime().pelagoPrCi?.untrackForBot(botId)
  await deps.automationGuards.releaseUnavailableBotRuns(botId, reason)
  if (!(await deps.hasActiveStore())) {
    return
  }
  await deps.approvals.managerUnavailable(botId).catch(() => undefined)
  await deps.supervisor.onSubordinateUnavailable(botId, reason).catch((error: unknown) => {
    console.warn('[pelago-org] subordinate unavailable hook failed', error)
  })
}
