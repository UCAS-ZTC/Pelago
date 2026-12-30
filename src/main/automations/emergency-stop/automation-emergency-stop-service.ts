// Unified execution function for toggling the global automation emergency stop switch (RPC, native tool, CLI, approved proposal).
import type {
  AutomationEmergencyStopSetResult,
  EmergencyStopActorKind,
  EmergencyStopResumeMode
} from '../../../shared/automations/automation-emergency-stop'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { scrubAuditText } from '../../bots/pelago-org/pelago-shared-hub-governance'
import {
  advanceRepeatingSchedulesOnResume,
  discardEmergencyStopHeldWork,
  replayEmergencyStopHeldWorkSequentially,
  stopRunningAutomaticWork
} from './automation-emergency-stop-actions'
import {
  cacheRuntimeEmergencyStopState,
  collectEmergencyStopHeldWork,
  getRuntimeEmergencyStopStatus,
  readRuntimeEmergencyStopState
} from './automation-emergency-stop-gate'

export type EmergencyStopActor = {
  actorKind: EmergencyStopActorKind
  actorBotId?: string | null
  actorName?: string | null
  authorizedByBotId?: string | null
  delegationId?: string | null
}

export type ExecuteEmergencyStopInput = {
  stopped: boolean
  stopRunning?: boolean
  resumeHeldMode?: EmergencyStopResumeMode
  reason?: string
  /** When true (tests), awaits sequential replay before returning instead of detaching. */
  awaitSequentialReplay?: boolean
}

export async function executeAutomationEmergencyStop(
  runtime: OrcaRuntimeService,
  actor: EmergencyStopActor,
  input: ExecuteEmergencyStopInput
): Promise<AutomationEmergencyStopSetResult> {
  const before = await readRuntimeEmergencyStopState(runtime)
  const now = Date.now()
  const cleanReason = input.reason?.trim() ? await scrubAuditText(input.reason.trim()) : null
  const saved = await runtime.pelagoOrg.automationGuards.writeEmergencyStop({
    stopped: input.stopped,
    actorKind: actor.actorKind,
    actorBotId: actor.actorBotId ?? null,
    actorName: actor.actorName ?? null,
    reason: cleanReason
  })
  cacheRuntimeEmergencyStopState(runtime, saved)

  let stoppedRunningCounts: AutomationEmergencyStopSetResult['stoppedRunningCounts']
  let resumeSummary: AutomationEmergencyStopSetResult['resumeSummary']

  if (input.stopped) {
    if (input.stopRunning !== false) {
      stoppedRunningCounts = await stopRunningAutomaticWork(
        runtime,
        cleanReason || 'Stopped because all automatic runs were stopped.'
      )
    }
  } else {
    // Resume: repeating schedules NEVER catch up; held events & one-shot reminders follow owner choice.
    await advanceRepeatingSchedulesOnResume(runtime, now)
    const held = await collectEmergencyStopHeldWork(runtime, now)
    const mode: EmergencyStopResumeMode = input.resumeHeldMode ?? 'discard'
    if (held.heldCount > 0) {
      if (mode === 'discard') {
        const discardedCount = await discardEmergencyStopHeldWork(runtime, held, now)
        resumeSummary = {
          mode,
          heldCount: held.heldCount,
          discardedCount,
          queuedForSequentialReplay: 0
        }
      } else {
        resumeSummary = {
          mode,
          heldCount: held.heldCount,
          discardedCount: 0,
          queuedForSequentialReplay: held.heldCount
        }
        const replayPromise = replayEmergencyStopHeldWorkSequentially(runtime, { held, now }).catch(
          (error: unknown) => {
            console.warn('[automations] sequential held-work replay failed:', error)
            return 0
          }
        )
        if (input.awaitSequentialReplay) {
          await replayPromise
        }
      }
    } else {
      resumeSummary = {
        mode,
        heldCount: 0,
        discardedCount: 0,
        queuedForSequentialReplay: 0
      }
    }
  }

  const action = input.stopped ? 'automation.emergency_stop' : 'automation.emergency_resume'
  const summary = input.stopped
    ? `Stopped all automatic runs${input.stopRunning !== false ? ' (and running automatic tasks)' : ''}`
    : `Resumed automatic runs${resumeSummary && resumeSummary.heldCount > 0 ? ` (${resumeSummary.mode === 'sequential' ? 'catching up one by one' : 'skipped held items'}: ${resumeSummary.heldCount})` : ''}`

  await runtime.pelagoOrg
    .recordAudit({
      actorKind: actor.actorKind,
      actorBotId: actor.actorBotId ?? null,
      actorBotName: actor.actorName ?? null,
      authorizedByBotId: actor.authorizedByBotId ?? null,
      delegationId: actor.delegationId ?? null,
      action,
      targetId: 'global',
      summary,
      reason: cleanReason,
      beforeJson: JSON.stringify({ emergencyStop: before }),
      afterJson: JSON.stringify({
        emergencyStop: saved,
        ...(stoppedRunningCounts ? { stoppedRunningCounts } : {}),
        ...(resumeSummary ? { resumeSummary } : {})
      })
    })
    .catch((error: unknown) => {
      console.warn('[automations] failed to record emergency-stop governance audit:', error)
    })

  runtime.notifyAutomationsChanged?.({ reason: 'definition' })
  runtime.notifyBotsChanged?.({ kinds: ['org', 'automations'] })

  const status = await getRuntimeEmergencyStopStatus(runtime, Date.now())
  return {
    ok: true,
    state: status,
    ...(stoppedRunningCounts ? { stoppedRunningCounts } : {}),
    ...(resumeSummary ? { resumeSummary } : {})
  }
}
