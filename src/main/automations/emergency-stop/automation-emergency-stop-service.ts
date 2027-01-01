// Unified execution function for toggling the global automation emergency stop switch (RPC, native tool, CLI, approved proposal).
import {
  EMERGENCY_STOP_REASON,
  type AutomationEmergencyStopSetResult,
  type EmergencyStopActorKind,
  type EmergencyStopResumeMode
} from '../../../shared/automations/automation-emergency-stop'
import { englishTranslate } from '../../../shared/i18n/english-translate'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { getRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import { scrubAuditText } from '../../bots/pelago-org/pelago-shared-hub-governance'
import {
  advanceRepeatingSchedulesOnResume,
  deliverHeldAutomaticModelSubrunsOnResume,
  discardEmergencyStopHeldWork,
  persistOverdueOnceRemindersBeforeResume,
  replayEmergencyStopHeldWorkSequentially
} from './automation-emergency-stop-actions'
import { stopRunningAutomaticWork } from './automation-emergency-stop-running'
import {
  cacheRuntimeEmergencyStopState,
  collectEmergencyStopHeldWork,
  getRuntimeEmergencyStopStatus,
  readRuntimeEmergencyStopState,
  type CollectedHeldEmergencyWork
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

export function formatNeedsHeldChoiceMessage(held: CollectedHeldEmergencyWork): string {
  const translate = getRuntimeDesktopSurface().translateNotification ?? englishTranslate
  const preview = held.heldItems
    .slice(0, 5)
    .map((item) => item.title)
    .join(', ')
  const more =
    held.heldCount > 5
      ? translate('automations.emergencyStop.heldMoreCount', '+{{count}} more', {
          count: held.heldCount - 5
        })
      : ''
  const listText = [preview, more].filter(Boolean).join(' ')
  return translate(
    'automations.emergencyStop.resumeNeedsHeldChoice',
    '{{count}} held events or one-time reminders are waiting ({{events}} events, {{once}} one-time reminders): {{list}}. Nothing was resumed yet — choose sequential (catch up one by one) or discard (skip them).',
    {
      count: held.heldCount,
      events: held.heldEventsCount,
      once: held.heldOnceCount,
      list: listText
    }
  )
}

export async function executeAutomationEmergencyStop(
  runtime: OrcaRuntimeService,
  actor: EmergencyStopActor,
  input: ExecuteEmergencyStopInput
): Promise<AutomationEmergencyStopSetResult> {
  const before = await readRuntimeEmergencyStopState(runtime)
  const now = Date.now()

  // Item 1: NEVER silently discard held events or delete one-time reminders when resumeHeldMode is omitted.
  let heldBeforeResume: CollectedHeldEmergencyWork | null = null
  if (!input.stopped) {
    heldBeforeResume = await collectEmergencyStopHeldWork(runtime, now)
    if (heldBeforeResume.heldCount > 0 && !input.resumeHeldMode) {
      const status = await getRuntimeEmergencyStopStatus(runtime, now)
      return {
        ok: false,
        needsHeldChoice: true,
        state: status,
        message: formatNeedsHeldChoiceMessage(heldBeforeResume)
      }
    }
  }

  const cleanReason = input.reason?.trim() ? await scrubAuditText(input.reason.trim()) : null
  const wantsSequential =
    !input.stopped &&
    input.resumeHeldMode === 'sequential' &&
    (heldBeforeResume?.heldCount ?? 0) > 0

  if (wantsSequential && heldBeforeResume) {
    // Persist overdue one-shot reminders into deferred_events BEFORE unstopping so runOnceDue cannot race.
    await persistOverdueOnceRemindersBeforeResume(runtime, heldBeforeResume, now)
  }

  const saved = await runtime.pelagoOrg.automationGuards.writeEmergencyStop({
    stopped: input.stopped,
    actorKind: actor.actorKind,
    actorBotId: actor.actorBotId ?? null,
    actorName: actor.actorName ?? null,
    reason: cleanReason,
    replayingHeld: wantsSequential
  })
  cacheRuntimeEmergencyStopState(runtime, saved)

  let stoppedRunningCounts: Extract<AutomationEmergencyStopSetResult, { ok: true }>['stoppedRunningCounts']
  let stillRunning: Extract<AutomationEmergencyStopSetResult, { ok: true }>['stillRunning']
  let resumeSummary: Extract<AutomationEmergencyStopSetResult, { ok: true }>['resumeSummary']

  if (input.stopped) {
    if (input.stopRunning !== false) {
      const ended = await stopRunningAutomaticWork(runtime, cleanReason || EMERGENCY_STOP_REASON)
      stoppedRunningCounts = ended.counts
      stillRunning = ended.stillRunning
    }
  } else {
    // Resume: repeating schedules NEVER catch up; held events & one-shot reminders follow explicit choice.
    await advanceRepeatingSchedulesOnResume(runtime, now)
    const held = await collectEmergencyStopHeldWork(runtime, now)
    const mode: EmergencyStopResumeMode = input.resumeHeldMode ?? 'sequential'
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
    // Deliver any automatic-session model subrun results held back during the stop.
    await deliverHeldAutomaticModelSubrunsOnResume(runtime)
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
        ...(stillRunning?.length ? { stillRunning } : {}),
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
    ...(stillRunning?.length ? { stillRunning } : {}),
    ...(resumeSummary ? { resumeSummary } : {})
  }
}
