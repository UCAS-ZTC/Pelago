// Runtime adapters for Pelago Direct's native automation tools (`run_result`, `automation_create`,
// `automation_edit`, `automation_trial_accept`), sharing host execution logic with CLI/RPC.
import type { Bot } from '../../shared/bot-types'
import { botOfSession } from '../bots/bot-session-tabs'
import { botTurnFor } from '../bots/bot-turn-for'
import {
  runEmployeeAutomationCreate,
  runEmployeeAutomationEdit,
  runEmployeeAutomationTrialAccept,
  type EmployeeAutomationCreateInput,
  type EmployeeAutomationEditInput
} from '../automations/automation-employee-ops'
import {
  findActiveAutomationRunBySession,
  recordVerifiedAutomationRunResult
} from '../automations/run-history/automation-run-result-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { PelagoDirectCollabCaller } from './pelago-direct-collab-types'
import type { RecordCollabAutomationRunResultInput } from './pelago-direct-collab-tool-defs-automation'

export function isCollabAutomationRunSession(
  runtime: OrcaRuntimeService,
  sessionId: string
): boolean {
  const runs = (() => {
    try {
      return runtime.listAutomationRuns()
    } catch {
      return undefined
    }
  })()
  const automations = (() => {
    try {
      return runtime.listAutomations()
    } catch {
      return undefined
    }
  })()
  return findActiveAutomationRunBySession(sessionId, runs, automations) !== null
}

export async function recordCollabAutomationRunResult(
  runtime: OrcaRuntimeService,
  caller: PelagoDirectCollabCaller,
  input: RecordCollabAutomationRunResultInput
): Promise<Record<string, unknown>> {
  runtime.bots.assertEnabled()
  if (
    runtime.lookAround.botOfLook(caller.sessionId) !== null ||
    runtime.lookAround.botOfTidyUp(caller.sessionId) !== null
  ) {
    throw new Error('run_result is disabled in background look-around/tidy-up runs.')
  }
  const bot = runtime.bots.list().find((entry) => entry.id === caller.initialBotId) ?? null
  if (!bot) {
    throw new Error('Active company employee no longer exists.')
  }
  if (bot.paused) {
    throw new Error('Paused company employees cannot report scheduled run outcomes.')
  }
  const sessionBot = botOfSession(runtime.bots, caller.sessionId)
  if (!sessionBot || sessionBot.id !== bot.id) {
    throw new Error('run_result can only run from the employee home session.')
  }
  const turnFor = await botTurnFor(runtime, caller.sessionId, {
    verifiedSessionId: caller.sessionId
  })
  return recordVerifiedAutomationRunResult(runtime, {
    callerSessionId: caller.sessionId,
    callerBotId: bot.id,
    result: input.result,
    summary: input.summary,
    needs: input.needs,
    deliverables: input.deliverables,
    runId: input.runId,
    fromExternalTrigger: turnFor !== 'owner'
  })
}

export function createCollabAutomation(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  input: EmployeeAutomationCreateInput
): Promise<Record<string, unknown>> {
  return runEmployeeAutomationCreate(runtime, bot, sessionId, input)
}

export function editCollabAutomation(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  input: EmployeeAutomationEditInput
): Promise<Record<string, unknown>> {
  return runEmployeeAutomationEdit(runtime, bot, sessionId, input)
}

export function acceptCollabAutomationTrial(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  id: string
): Promise<Record<string, unknown>> {
  return runEmployeeAutomationTrialAccept(runtime, bot, sessionId, id)
}
