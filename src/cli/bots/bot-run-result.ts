// CLI handler for `pelago bot run-result`: reports the structured outcome of an active scheduled/event run.
import {
  AUTOMATION_RUN_RESULT_INPUTS,
  type AutomationRunResultInput
} from '../../shared/automations/history/automation-run-outcome'
import { getOptionalStringFlag, getRepeatedStringFlag, getRequiredStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callerChat } from '../automations/automation-caller-chat'

function parseRunResultFlag(raw: string): AutomationRunResultInput {
  const trimmed = raw.trim()
  if ((AUTOMATION_RUN_RESULT_INPUTS as readonly string[]).includes(trimmed)) {
    return trimmed as AutomationRunResultInput
  }
  throw new RuntimeClientError(
    'invalid_argument',
    `--result must be one of: ${AUTOMATION_RUN_RESULT_INPUTS.join(', ')}`
  )
}

export const BOT_RUN_RESULT_HANDLERS: Record<string, CommandHandler> = {
  'bot run-result': async ({ flags, client, json }) => {
    const result = parseRunResultFlag(getRequiredStringFlag(flags, 'result'))
    const summary = getRequiredStringFlag(flags, 'summary').trim()
    const needs = getOptionalStringFlag(flags, 'needs')?.trim()
    const runId = getOptionalStringFlag(flags, 'run-id')?.trim()
    const deliverables = getRepeatedStringFlag(flags, 'deliverable')
    const response = await client.call<Record<string, unknown>>('automation.runResult.set', {
      result,
      summary,
      ...(needs ? { needs } : {}),
      ...(runId ? { runId } : {}),
      ...(deliverables.length > 0 ? { deliverables } : {}),
      ...callerChat()
    })
    printResult(response, json, (value) => {
      const outcome = typeof value.outcome === 'string' ? value.outcome : result
      const line = typeof value.summary === 'string' ? value.summary : summary
      return `Recorded scheduled run outcome (${outcome}): ${line}`
    })
  }
}
