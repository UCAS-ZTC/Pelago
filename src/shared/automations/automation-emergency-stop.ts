// Shared contracts for the global automation emergency stop switch and held-work resume flow.
import type { MatterStopItem } from '../ztc-bots/pelago-matter-stop-contract'

/** Stands on everything the stop ended when nobody gave a reason; people read it in their language. */
export const EMERGENCY_STOP_REASON = 'Stopped because all automatic runs were stopped.'

export const EMERGENCY_STOP_DEFERRED_REASON_PREFIX = 'emergencyStop'
export const EMERGENCY_STOP_EVENT_REASON = 'emergencyStop'
export const EMERGENCY_STOP_ZTC_EVENT_REASON = 'emergencyStop:ztc_event'
export const EMERGENCY_STOP_ONCE_REASON = 'emergencyStop:once'

export const EMERGENCY_STOP_RESUME_MODES = ['sequential', 'discard'] as const
export type EmergencyStopResumeMode = (typeof EMERGENCY_STOP_RESUME_MODES)[number]

export type EmergencyStopActorKind = 'owner' | 'bot'

export type EmergencyStopHeldItemSummary = {
  id: string
  kind: 'event' | 'ztc_event' | 'once'
  /** The rule or the scheduled task that will run for it. */
  title: string
  /** When it happened, or when a reminder was due. */
  occurredAt: number
  /** What happened, from the event's own record. */
  about?: HeldEventFacts
}

export type HeldEventFacts = {
  /** One of Pelago's own events, which a rule waits for; without it, something from a connected service. */
  type?: string
  who?: string
  /** The task, scheduled task, workflow or message it is about. */
  what?: string
  error?: string
}

export type AutomationEmergencyStopState = {
  /** True when global automatic runs are stopped OR when persisted state could not be read (fail-closed). */
  stopped: boolean
  /** True only when the persisted stop state could not be read; callers must treat as stopped and explain why. */
  unreadable: boolean
  unreadableReason?: string | null
  stoppedAt: number | null
  stoppedByKind: EmergencyStopActorKind | null
  stoppedByBotId: string | null
  stoppedByName: string | null
  reason: string | null
  resumedAt: number | null
  /** Persisted flag indicating sequential catch-up replay after resume is still draining held items. */
  replayingHeld: boolean
  updatedAt: number
}

export type AutomationEmergencyStopStatusResponse = AutomationEmergencyStopState & {
  /** Count of events + one-shot reminders held while stopped (awaiting catch-up or discard on resume). */
  heldCount: number
  heldEventsCount: number
  heldOnceCount: number
  heldItems: EmergencyStopHeldItemSummary[]
  /** Something the owner started by hand is at work; stopping everything automatic leaves it alone. */
  ownRunsGoOn?: boolean
}

export type AutomationEmergencyStopSetResult =
  | {
      ok: true
      proposalCreated?: boolean
      proposalId?: string
      state: AutomationEmergencyStopStatusResponse
      stoppedRunningCounts?: {
        automations: number
        pipelines: number
        lookAround: number
        tidyUp: number
        /** Tasks that were handed on from them, at every depth. */
        tasks: number
      }
      /** What the stop could not end, by name. */
      stillRunning?: MatterStopItem[]
      resumeSummary?: {
        mode: EmergencyStopResumeMode
        heldCount: number
        discardedCount: number
        queuedForSequentialReplay: number
      }
    }
  | {
      ok: false
      needsHeldChoice: true
      state: AutomationEmergencyStopStatusResponse
      message: string
    }

export function isEmergencyStopDeferredReason(reason: string): boolean {
  return reason === EMERGENCY_STOP_DEFERRED_REASON_PREFIX || reason.startsWith(`${EMERGENCY_STOP_DEFERRED_REASON_PREFIX}:`)
}
