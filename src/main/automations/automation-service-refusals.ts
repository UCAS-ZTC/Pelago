// Refusal helpers extracted from automation-service-limits-adapter.ts to keep files within line budgets.
import type { Store } from '../persistence/loading-store/store'
import { canDispatchTo, describeScheduledTickRefusal, recordRefusedAutomationRun } from './dispatch/dispatch-refusal'
import type { AutomationRunTargetResult } from './ownership/run-target-resolution'
import type { AutomationRunWriter } from './run-history/run-writer'

export async function recordRefusedAutomationById(input: {
  store: Store
  runs: AutomationRunWriter
  automationId: string
  allowRemoteHostScheduling: boolean
}): Promise<void> {
  const automation = input.store.listAutomations().find((entry) => entry.id === input.automationId)
  if (automation) {
    await recordRefusedAutomationRun({
      store: input.store,
      runs: input.runs,
      automation,
      allowRemoteHostScheduling: input.allowRemoteHostScheduling
    })
  }
}

export function describeServiceScheduledRefusal(input: {
  store: Store
  hasRepoLauncher: boolean
  hasBotDispatcher: boolean
  target: AutomationRunTargetResult
}) {
  const canDispatch = canDispatchTo(
    { repo: input.hasRepoLauncher, bot: input.hasBotDispatcher },
    input.target
  )
  return describeScheduledTickRefusal(input.store, { target: input.target, canDispatch })
}
