// Refusal and one-shot replay helpers extracted from automation-service.ts to keep files within line budgets.
import type { Automation } from '../../shared/automations/automation-definition'
import type { AutomationDispatchResult, AutomationRun } from '../../shared/automations/history/automation-run'
import { onceClaimed } from '../../shared/automation-once'
import type { Store } from '../persistence/loading-store/store'
import { AutomationRunCompletionWatcher } from './observation/run-completion-watcher'
import type { AutomationServiceOptions } from './automation-service-options'
import { canDispatchTo, describeScheduledTickRefusal, recordRefusedAutomationRun } from './dispatch/dispatch-refusal'
import {
  captureLegacyRunTarget,
  type AutomationRunTargetResult
} from './ownership/run-target-resolution'
import type { AutomationRunWriter } from './run-history/run-writer'
import { latestAutomationEvent, type AutomationTriggerRunContext } from './automation-trigger-runs'
import type { RestartCatchUp } from './dispatch/automation-restart-catch-up'
import { executeAutomationDuePass } from './automation-service-limits-adapter'

export async function runOnceAutomationNowInLane(input: {
  store: Store
  runs: AutomationRunWriter
  automationId: string
  allowRemoteHostScheduling: boolean
  inLane: <T>(automationId: string, op: () => Promise<T>) => Promise<T>
  resolveTarget: (automation: Automation) => AutomationRunTargetResult
  launch: (automation: Automation, run: AutomationRun, target: AutomationRunTargetResult) => void
}): Promise<AutomationRun | null> {
  return input.inLane(input.automationId, async () => {
    const listed = input.store.listAutomations().find((entry) => entry.id === input.automationId)
    if (!listed?.enabled || onceClaimed(input.store.listAutomationRuns(input.automationId))) {
      return null
    }
    const automation = captureLegacyRunTarget(
      input.store,
      listed,
      input.allowRemoteHostScheduling
    )
    const target = input.resolveTarget(automation)
    const run = await input.runs.createRun(automation, Date.now(), 'scheduled')
    input.launch(automation, run, target)
    return run
  })
}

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

/** Runs one due pass while honoring global emergency stop (preserving restart catch-up until resumed). */
export async function runGuardedAutomationDuePass(input: {
  store: Store
  allowRemoteHostScheduling: boolean
  isEmergencyStopped: () => Promise<boolean>
  takeRestartCatchUp: () => RestartCatchUp | null
  ctx: AutomationTriggerRunContext
  now: number
  isActive: () => boolean
  alert: (automation: Automation) => void
  replayDeferredEvents: () => Promise<number>
}): Promise<void> {
  const emergencyStopped = await input.isEmergencyStopped()
  const catchUp = emergencyStopped ? null : input.takeRestartCatchUp()
  await executeAutomationDuePass({
    store: input.store,
    allowRemoteHostScheduling: input.allowRemoteHostScheduling,
    catchUp,
    ctx: input.ctx,
    now: input.now,
    isActive: input.isActive,
    alert: input.alert
  })
  if (!emergencyStopped && input.isActive()) {
    await input.replayDeferredEvents().catch(() => 0)
  }
}

/** Runs a manual automation trigger with overlap check and deferred lane dispatch. */
export async function runManualAutomationNow(input: {
  store: Store
  runs: AutomationRunWriter
  automationId: string
  allowRemoteHostScheduling: boolean
  allowOverlap?: boolean
  assertManualOverlapAllowed: (automation: Automation, allowOverlap?: boolean) => Promise<void>
  resolveTarget: (automation: Automation) => AutomationRunTargetResult
  launch: (automation: Automation, run: AutomationRun, target: AutomationRunTargetResult) => void
}): Promise<AutomationRun> {
  const listed = input.store.listAutomations().find((entry) => entry.id === input.automationId)
  if (!listed) {
    throw new Error('Automation not found.')
  }
  const automation = captureLegacyRunTarget(
    input.store,
    listed,
    input.allowRemoteHostScheduling
  )
  await input.assertManualOverlapAllowed(automation, input.allowOverlap)
  const target = input.resolveTarget(automation)
  const event = latestAutomationEvent(input.store, automation)
  const run = await input.runs.createRun(automation, Date.now(), 'manual', event)
  // The saved pending row is the acknowledgement; the lane owns execution behind earlier launches.
  input.launch(automation, run, target)
  return run
}

/** Creates the optional terminal run completion watcher when a terminal observer is configured. */
export function createServiceCompletionWatcher(
  store: Store,
  opts: Pick<AutomationServiceOptions, 'terminalObserver' | 'isHostQuitting'>,
  markDispatchResult: (result: AutomationDispatchResult) => Promise<AutomationRun>
): AutomationRunCompletionWatcher | null {
  if (!opts.terminalObserver) {
    return null
  }
  return new AutomationRunCompletionWatcher({
    observer: opts.terminalObserver,
    readRun: (automationId, runId) =>
      store.listAutomationRuns(automationId).find((entry) => entry.id === runId) ?? null,
    markDispatchResult,
    isHostQuitting: opts.isHostQuitting
  })
}
