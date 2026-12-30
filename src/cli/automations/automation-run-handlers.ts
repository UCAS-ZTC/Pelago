// CLI handlers for removing automations, running them manually, and reading run history.
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationRun } from '../../shared/automations/history/automation-run'
import type { CommandHandler } from '../dispatch/dispatch'
import { callerChat } from './automation-caller-chat'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { readPelagoEnvironmentEnv } from '../runtime/pelago-cli-env'
import {
  formatAutomationRemoved,
  formatAutomationRun,
  formatAutomationRuns,
  formatAutomationRunsPage,
  formatAutomationShow,
  printAutomationResult,
  type AutomationShowPayload
} from './automation-format'
import {
  AUTOMATION_RUNS_PAGE_SIZE,
  automationRunsRpc,
  readAllAutomationRuns,
  readAutomationRunsPage
} from './automation-runs-paging'

// Read the authoritative owner for fencing; older hosts omit it and impose no precondition.
export async function resolveAutomationMutationState(
  client: Parameters<CommandHandler>[0]['client'],
  id: string
): Promise<AutomationShowPayload> {
  const result = await client.call<AutomationShowPayload>('automation.show', { id })
  return result.result
}

export const AUTOMATION_RUN_HANDLERS: Record<string, CommandHandler> = {
  'automations remove': async ({ flags, client, json }) => {
    const id = getRequiredStringFlag(flags, 'id')
    const { owner: expectedOwner } = await resolveAutomationMutationState(client, id)
    const result = await client.call<{ removed: boolean; id: string }>('automation.delete', {
      id,
      ...(expectedOwner ? { expectedOwner } : {})
    })
    printResult(result, json, formatAutomationRemoved)
  },
  'automations run': async ({ flags, client, json }) => {
    const id = getRequiredStringFlag(flags, 'id')
    const allowOverlap = flags.get('allow-overlap') === true
    const { owner: expectedOwner } = await resolveAutomationMutationState(client, id)
    const result = await client.call<{ run: AutomationRun }>('automation.runNow', {
      id,
      ...(expectedOwner ? { expectedOwner } : {}),
      ...(allowOverlap ? { allowOverlap: true } : {})
    })
    const environment =
      getOptionalStringFlag(flags, 'environment') ??
      readPelagoEnvironmentEnv(process.env) ??
      undefined
    const preserveConnectionSettings = Boolean(
      (client.isRemote && !environment) || process.env.ORCA_USER_DATA_PATH
    )
    printResult(
      { ...result, result: { ...result.result, runId: result.result.run.id } },
      json,
      (value) => formatAutomationRun(value, { environment, preserveConnectionSettings })
    )
  },
  'automations runs': async ({ flags, client, json }) => {
    const automationId = getOptionalStringFlag(flags, 'id')
    const limit = getOptionalPositiveIntegerFlag(flags, 'limit')
    const cursor = getOptionalStringFlag(flags, 'cursor')
    if (limit === undefined && cursor === undefined) {
      printResult(
        await readAllAutomationRuns(automationRunsRpc(client), automationId),
        json,
        formatAutomationRuns
      )
      return
    }
    const page = await readAutomationRunsPage(automationRunsRpc(client), {
      automationId,
      limit: limit ?? AUTOMATION_RUNS_PAGE_SIZE,
      cursor
    })
    printResult(
      { ...page, result: { runs: page.result.runs, nextCursor: page.result.nextCursor ?? null } },
      json,
      formatAutomationRunsPage
    )
  },
  'automations trial-accept': async ({ flags, client, json }) => {
    const id = getRequiredStringFlag(flags, 'id')
    const { owner: expectedOwner } = await resolveAutomationMutationState(client, id)
    const result = await client.call<{ automation: Automation }>('automation.trial.accept', {
      id,
      ...(expectedOwner ? { expectedOwner } : {}),
      ...callerChat()
    })
    printAutomationResult(result, json, formatAutomationShow)
  }
}
