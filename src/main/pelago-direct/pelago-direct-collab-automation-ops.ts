// Runtime adapter for Pelago Direct's native `run_result` tool (verifies active scheduled/event run).
import type { Bot } from '../../shared/bot-types'
import {
  findActiveAutomationRunBySession,
  recordVerifiedAutomationRunResult
} from '../automations/run-history/automation-run-result-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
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

export function recordCollabAutomationRunResult(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  input: RecordCollabAutomationRunResultInput
): Record<string, unknown> {
  return recordVerifiedAutomationRunResult(runtime, {
    callerSessionId: sessionId,
    callerBotId: bot.id,
    result: input.result,
    summary: input.summary,
    needs: input.needs,
    deliverables: input.deliverables,
    runId: input.runId
  })
}
