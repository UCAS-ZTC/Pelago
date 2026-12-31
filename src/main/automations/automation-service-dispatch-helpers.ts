// Dispatch, failure-recording, and commit helpers shared by AutomationService and its limits adapter.
import type { Automation } from '../../shared/automations/automation-definition'
import {
  isFinalAutomationRunStatus,
  type AutomationDispatchResult,
  type AutomationPrecheckResult,
  type AutomationRun
} from '../../shared/automations/history/automation-run'
import type { AutomationUsageClient } from '../../shared/backend/backend-service-contract'
import type { Store } from '../persistence/loading-store/store'
import type * as Launch from './launch/automation-launch'
import type { AutomationRunCompletionWatcher } from './observation/run-completion-watcher'
import { clearAutomationDispatchTokens } from './ownership/dispatch-tokens'
import type { AutomationRunTargetResult } from './ownership/run-target-resolution'
import { clearAutomationRunContinuationMessages } from './run-history/automation-run-watch-state'
import { writeAutomationRunUsage } from './run-history/run-usage-collection'
import type { AutomationRunWriter } from './run-history/run-writer'
import type { AutomationServiceLimitsAdapter } from './automation-service-limits-adapter'

export async function recordFailedAutomationLaunch(input: {
  store: Store
  run: AutomationRun
  active: boolean
  error: unknown
  isCancelledError: (error: unknown) => boolean
  markDispatchResult: (result: {
    runId: string
    status: 'dispatch_failed'
    error: string
  }) => Promise<unknown>
}): Promise<void> {
  const current = input.store
    .listAutomationRuns(input.run.automationId)
    .find((r) => r.id === input.run.id)
  const unlaunched = current?.status === 'pending' || current?.status === 'dispatching'
  if (unlaunched && input.active && !input.isCancelledError(input.error)) {
    const message = input.error instanceof Error ? input.error.message : String(input.error)
    await input.markDispatchResult({
      runId: input.run.id,
      status: 'dispatch_failed',
      error: message
    })
  }
}

export async function dispatchAutomationRequest(input: {
  store: Store
  runs: AutomationRunWriter
  isActive: () => boolean
  launcher: () => Launch.AutomationLauncher | null
  botDispatcher: Launch.AutomationBotLauncher | null
  chatDispatcher: Launch.AutomationLauncher | null
  resolveTarget: (current: Automation) => AutomationRunTargetResult
  onRunRefused: ((automation: Automation, error: string) => void) | null
  onLaunchTimedOut: () => void
  runPrecheck: () => Promise<AutomationPrecheckResult | null>
  markDispatchResult: (result: AutomationDispatchResult) => Promise<AutomationRun>
  watchRun: (dispatched: AutomationRun) => void
  onRunDispatched: (dispatched: AutomationRun) => void
  automation: Automation
  run: AutomationRun
  target: AutomationRunTargetResult
}): Promise<AutomationRun> {
  const { requestAutomationDispatch } = await import('./dispatch/automation-dispatch-request')
  return requestAutomationDispatch(
    {
      store: input.store,
      runs: input.runs,
      isActive: input.isActive,
      launcher: input.launcher,
      botDispatcher: input.botDispatcher,
      chatDispatcher: input.chatDispatcher,
      resolveTarget: input.resolveTarget,
      ...(input.onRunRefused ? { onRunRefused: input.onRunRefused } : {}),
      onLaunchTimedOut: input.onLaunchTimedOut,
      runPrecheck: input.runPrecheck,
      markDispatchResult: input.markDispatchResult,
      watchRun: input.watchRun,
      onRunDispatched: input.onRunDispatched
    },
    input.automation,
    input.run,
    input.target
  )
}

export async function commitAutomationDispatchResult(input: {
  store: Store
  runs: AutomationRunWriter
  limits: AutomationServiceLimitsAdapter
  completionWatcher: AutomationRunCompletionWatcher | null
  claudeUsage: AutomationUsageClient | null
  codexUsage: AutomationUsageClient | null
  result: AutomationDispatchResult
  onDefinitionChanged?: () => void
}): Promise<AutomationRun> {
  const { run, committed } = await input.runs.commitRun(input.result)
  if (!committed) {
    return run
  }
  clearAutomationDispatchTokens(run.automationId, run.id)
  if (!isFinalAutomationRunStatus(run.status)) {
    if (run.status === 'dispatched') {
      input.completionWatcher?.watch(run)
      input.limits.onRunDispatched(run)
    }
    return run
  }
  input.completionWatcher?.forget(run.id)
  input.limits.onRunFinal(run.id)
  // Duplicate completion effects must not recalculate usage with a later attribution window.
  if (run.usage) {
    clearAutomationRunContinuationMessages(run.id)
    return run
  }
  try {
    return await writeAutomationRunUsage({
      store: input.store,
      runs: input.runs,
      run,
      claudeUsage: input.claudeUsage,
      codexUsage: input.codexUsage
    })
  } finally {
    clearAutomationRunContinuationMessages(run.id)
  }
}
