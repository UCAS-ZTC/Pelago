// The regular look for due tasks, which waits while all automatic runs are stopped.
import type { Automation } from '../../../shared/automations/automation-definition'
import type { Store } from '../../persistence/loading-store/store'
import type { AutomationTriggerRunContext } from '../automation-trigger-runs'
import { runDueAutomations } from '../automation-due-runs'
import { settleRestartCatchUp, type RestartCatchUp } from '../dispatch/automation-restart-catch-up'
import { captureLegacyRunTarget } from '../ownership/run-target-resolution'

async function executeAutomationDuePass(input: {
  store: Store
  allowRemoteHostScheduling: boolean
  catchUp: RestartCatchUp | null
  ctx: AutomationTriggerRunContext
  now: number
  isActive: () => boolean
  alert: (automation: Automation) => void
}): Promise<void> {
  const pass = {
    ctx: input.ctx,
    now: input.now,
    isActive: input.isActive,
    captureTarget: (listed: Automation) =>
      captureLegacyRunTarget(input.store, listed, input.allowRemoteHostScheduling),
    alert: input.alert
  }
  await settleRestartCatchUp(input.catchUp, pass)
  await runDueAutomations(pass)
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
