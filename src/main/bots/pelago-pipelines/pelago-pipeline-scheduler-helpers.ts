// Pure cron slot & catch-up calculation helpers for PelagoPipelineScheduler.
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  computeLatestPipelineCronRunInWindow,
  computeNextPipelineCronRun
} from '../../../shared/ztc-bots/pelago-pipeline-cron'

export const SCHEDULER_MINUTE_MS = 60_000
/** Catch normal timer jitter up to 2 minutes when catch-up is disabled. */
export const MAX_LATE_FIRE_WINDOW_MS = 2 * SCHEDULER_MINUTE_MS
/** Cap single setTimeout slice at 6 hours to survive OS sleep/wake and 32-bit timer limits. */
export const MAX_TIMER_SLICE_MS = 6 * 60 * 60_000
export const TRANSIENT_RETRY_DELAY_MS = 60_000
export const STATE_READ_RETRY_DELAY_MS = 5_000
export const PELAGO_MAX_SCHEDULED_PIPELINES = 50

export type ArmedScheduleEntry = {
  cronKey: string
  nextRunAt: number
}

export function isNonRetryableScheduleError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error)
  return (
    msg.includes('is disabled') ||
    msg.includes('Pipeline not found') ||
    msg.includes('forbidden keys') ||
    msg.includes('exceeds ') ||
    msg.includes('Circular pipeline invocation') ||
    msg.includes('exceeds limit') ||
    msg.includes('maxConcurrentRuns') ||
    msg.includes('in cooldown') ||
    msg.includes('global concurrent pipeline limit')
  )
}

export function tryComputeNextRun(
  cron: string,
  fromMs: number,
  tz?: string | null
): number | null {
  try {
    return computeNextPipelineCronRun(cron, fromMs, tz)
  } catch {
    return null
  }
}

export function tryComputeLatestInWindow(
  cron: string,
  floorMs: number,
  nowMs: number,
  tz?: string | null
): number | null {
  try {
    return computeLatestPipelineCronRunInWindow(cron, floorMs, nowMs, tz)
  } catch {
    return null
  }
}

export function resolveColdCatchUpSlot(
  def: PelagoPipelineDefinition,
  catchUpMinutes: number,
  now: number
): number | null {
  const sched = def.schedule
  if (!sched || catchUpMinutes <= 0) {
    return null
  }
  const missedMs = tryComputeLatestInWindow(
    sched.cron,
    Math.max(now - catchUpMinutes * SCHEDULER_MINUTE_MS, def.updatedAt),
    now,
    sched.timezone
  )
  return missedMs !== null ? Math.floor(missedMs / SCHEDULER_MINUTE_MS) : null
}

export function resolveDueTargetSlot(
  def: PelagoPipelineDefinition,
  dueAt: number,
  catchUpMinutes: number,
  now: number
): number | null {
  const sched = def.schedule
  if (!sched) {
    return null
  }
  const effectiveWindowMs = Math.max(MAX_LATE_FIRE_WINDOW_MS, catchUpMinutes * SCHEDULER_MINUTE_MS)
  if (catchUpMinutes > 0) {
    const latest = tryComputeLatestInWindow(
      sched.cron,
      Math.max(dueAt, now - effectiveWindowMs),
      now,
      sched.timezone
    )
    return latest !== null && latest >= dueAt ? Math.floor(latest / SCHEDULER_MINUTE_MS) : null
  }
  return now - dueAt <= MAX_LATE_FIRE_WINDOW_MS ? Math.floor(dueAt / SCHEDULER_MINUTE_MS) : null
}

export function buildSlotSnapshot(slots: ReadonlyMap<string, number>): Record<string, number> {
  const snapshot = Object.create(null) as Record<string, number>
  for (const [pipelineId, slot] of slots) {
    snapshot[pipelineId] = slot
  }
  return snapshot
}

export function pruneInactivePipelineSlots(
  activeIds: ReadonlySet<string>,
  armedByPipeline: Map<string, ArmedScheduleEntry>,
  lastFiredSlotByPipeline: Map<string, number>,
  pendingColdCatchUp: Set<string>
): boolean {
  let prunedSlots = false
  for (const id of armedByPipeline.keys()) {
    if (!activeIds.has(id)) {
      armedByPipeline.delete(id)
      pendingColdCatchUp.delete(id)
    }
  }
  for (const id of lastFiredSlotByPipeline.keys()) {
    if (!activeIds.has(id)) {
      lastFiredSlotByPipeline.delete(id)
      prunedSlots = true
    }
  }
  return prunedSlots
}

export function minTimestamp(a: number | null, b: number | null): number | null {
  if (a === null) { return b }
  if (b === null) { return a }
  return Math.min(a, b)
}
