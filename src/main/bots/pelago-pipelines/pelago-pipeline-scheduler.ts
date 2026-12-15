// Zero-idle Cron scheduler for Pelago SOP Pipelines (0 active timers when no scheduled pipelines exist).
// Supports optional bounded wake/restart catch-up (`catchUpWindowMinutes`) with persisted deduplication.
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  computeLatestPipelineCronRunInWindow,
  computeNextPipelineCronRun
} from '../../../shared/ztc-bots/pelago-pipeline-cron'

const MINUTE_MS = 60_000
/** Catch normal timer jitter up to 2 minutes when catch-up is disabled. */
const MAX_LATE_FIRE_WINDOW_MS = 2 * MINUTE_MS
/** Cap single setTimeout slice at 6 hours to survive OS sleep/wake and 32-bit timer limits. */
const MAX_TIMER_SLICE_MS = 6 * 60 * 60_000
const TRANSIENT_RETRY_DELAY_MS = 60_000
export const PELAGO_MAX_SCHEDULED_PIPELINES = 50

function tryComputeNextRun(cron: string, fromMs: number, tz?: string | null): number | null {
  try { return computeNextPipelineCronRun(cron, fromMs, tz) } catch { return null }
}

function tryComputeLatestInWindow(cron: string, floorMs: number, nowMs: number, tz?: string | null): number | null {
  try { return computeLatestPipelineCronRunInWindow(cron, floorMs, nowMs, tz) } catch { return null }
}

type ArmedScheduleEntry = {
  cronKey: string
  nextRunAt: number
}

export type PelagoPipelineCronStateStore = {
  read: () => Promise<Record<string, number>>
  write: (slots: Record<string, number>) => Promise<void>
}

export type PelagoPipelineSchedulerDeps = {
  listEnabledDefinitions: () => Promise<PelagoPipelineDefinition[]>
  countActiveRuns: (pipelineId: string) => Promise<number>
  startScheduledRun: (def: PelagoPipelineDefinition) => Promise<unknown>
  checkApprovalTimeouts?: () => Promise<{ expiredCount: number; nextTimeoutAt: number | null }>
  stateStore?: PelagoPipelineCronStateStore
  now?: () => number
}

export class PelagoPipelineScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private activeSync: Promise<void> | null = null
  private pendingResync = false
  private stateLoaded = false
  private readonly armedByPipeline = new Map<string, ArmedScheduleEntry>()
  private readonly lastFiredSlotByPipeline = new Map<string, number>()

  constructor(private readonly deps: PelagoPipelineSchedulerDeps) {}

  private now = () => (this.deps.now ? this.deps.now() : Date.now())

  /** True when at least one scheduled pipeline currently has an armed wake timer. */
  get hasActiveTimer(): boolean {
    return this.timer !== null
  }

  /** Returns the currently armed next-run timestamp for a pipeline, if scheduled. */
  getNextRunAt(pipelineId: string): number | null {
    return this.armedByPipeline.get(pipelineId)?.nextRunAt ?? null
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  private async ensureStateLoaded(): Promise<boolean> {
    if (this.stateLoaded || !this.deps.stateStore) {
      this.stateLoaded = true
      return true
    }
    try {
      const persisted = await this.deps.stateStore.read()
      for (const [pipelineId, slot] of Object.entries(persisted)) {
        if (typeof slot === 'number' && Number.isInteger(slot) && slot > 0) {
          this.lastFiredSlotByPipeline.set(pipelineId, slot)
        }
      }
      this.stateLoaded = true
      return true
    } catch {
      return false
    }
  }

  private async persistSlots(): Promise<void> {
    if (!this.deps.stateStore || this.disposed) {
      return
    }
    const snapshot = Object.create(null) as Record<string, number>
    for (const [pipelineId, slot] of this.lastFiredSlotByPipeline) {
      snapshot[pipelineId] = slot
    }
    await this.deps.stateStore.write(snapshot).catch(() => undefined)
  }

  /** Re-computes next due timestamps and awaits completion (even when concurrent syncs overlap). */
  async sync(): Promise<void> {
    if (this.disposed) {
      return
    }
    if (this.activeSync) {
      this.pendingResync = true
      await this.activeSync
      if (this.pendingResync && !this.disposed) {
        return this.sync()
      }
      return
    }
    this.activeSync = this.runSyncLoop()
    try {
      await this.activeSync
    } finally {
      this.activeSync = null
    }
  }

  private async runSyncLoop(): Promise<void> {
    do {
      this.pendingResync = false
      await this.syncOnce()
    } while (this.pendingResync && !this.disposed)
  }

  private armTimerAt(delayMs: number): void {
    if (this.disposed) {
      return
    }
    this.clearTimer()
    const bounded = Math.min(Math.max(50, delayMs), MAX_TIMER_SLICE_MS)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.sync()
    }, bounded)
  }

  private async firePipelineIfAllowed(
    def: PelagoPipelineDefinition,
    dueSlot: number
  ): Promise<void> {
    const prevSlot = this.lastFiredSlotByPipeline.get(def.pipelineId)
    if (prevSlot !== undefined && dueSlot <= prevSlot) {
      return
    }
    const skipIfRunning = def.schedule?.skipIfRunning !== false
    try {
      const runningCount = skipIfRunning ? await this.deps.countActiveRuns(def.pipelineId) : 0
      if (this.disposed) {
        return
      }
      this.lastFiredSlotByPipeline.set(def.pipelineId, dueSlot)
      if (runningCount === 0) {
        await this.deps.startScheduledRun(def)
      }
      await this.persistSlots()
    } catch (error) {
      if (prevSlot === undefined) {
        this.lastFiredSlotByPipeline.delete(def.pipelineId)
      } else {
        this.lastFiredSlotByPipeline.set(def.pipelineId, prevSlot)
      }
      console.warn(`[pelago-pipelines] scheduled trigger failed for "${def.pipelineId}":`, error)
    }
  }

  private async syncOnce(): Promise<void> {
    this.clearTimer()
    if (this.disposed) {
      return
    }
    let defs: PelagoPipelineDefinition[]
    try {
      defs = await this.deps.listEnabledDefinitions()
    } catch (error) {
      console.warn('[pelago-pipelines] scheduler failed to read definitions; retrying soon:', error)
      if (this.armedByPipeline.size > 0 && !this.disposed) {
        this.armTimerAt(TRANSIENT_RETRY_DELAY_MS)
      }
      return
    }
    if (this.disposed) {
      return
    }

    const approvalCheck = this.deps.checkApprovalTimeouts
      ? await this.deps
          .checkApprovalTimeouts()
          .catch(() => ({ expiredCount: 0, nextTimeoutAt: null as number | null }))
      : { expiredCount: 0, nextTimeoutAt: null as number | null }
    if (this.disposed) {
      return
    }
    const scheduled = defs
      .filter(
        (def) => def.enabled && def.schedule?.enabled === true && Boolean(def.schedule.cron?.trim())
      )
      .slice(0, PELAGO_MAX_SCHEDULED_PIPELINES)

    if (scheduled.length === 0) {
      this.armedByPipeline.clear()
      this.lastFiredSlotByPipeline.clear()
      this.stateLoaded = false
      if (approvalCheck.nextTimeoutAt !== null && !this.disposed) {
        this.armTimerAt(approvalCheck.nextTimeoutAt - this.now())
      }
      return
    }

    const dedupStateReady = await this.ensureStateLoaded()
    if (this.disposed) {
      return
    }

    const activeIds = new Set(scheduled.map((d) => d.pipelineId))
    let prunedSlots = false
    for (const id of this.armedByPipeline.keys()) {
      if (!activeIds.has(id)) {
        this.armedByPipeline.delete(id)
      }
    }
    for (const id of this.lastFiredSlotByPipeline.keys()) {
      if (!activeIds.has(id)) {
        this.lastFiredSlotByPipeline.delete(id)
        prunedSlots = true
      }
    }
    if (prunedSlots) {
      await this.persistSlots()
    }

    const now = this.now()
    let earliestNextTs: number | null = null

    for (const def of scheduled) {
      if (this.disposed) {
        return
      }
      const sched = def.schedule!
      const catchUpMinutes = Math.max(
        0,
        Math.min(1440, Math.floor(sched.catchUpWindowMinutes ?? 0))
      )
      const cronKey = `${sched.cron.trim()}|${sched.timezone?.trim() ?? ''}`
      let armed = this.armedByPipeline.get(def.pipelineId)

      if (!armed || armed.cronKey !== cronKey) {
        const missedMs = !armed && catchUpMinutes > 0 && dedupStateReady
          ? tryComputeLatestInWindow(sched.cron, Math.max(now - catchUpMinutes * MINUTE_MS, def.updatedAt), now, sched.timezone)
          : null
        const coldCatchUpSlot = missedMs !== null ? Math.floor(missedMs / MINUTE_MS) : null
        const nextRunAt = tryComputeNextRun(sched.cron, now, sched.timezone)
        if (nextRunAt === null) {
          this.armedByPipeline.delete(def.pipelineId)
          continue
        }
        armed = { cronKey, nextRunAt }
        this.armedByPipeline.set(def.pipelineId, armed)
        if (coldCatchUpSlot !== null) {
          await this.firePipelineIfAllowed(def, coldCatchUpSlot)
        }
        if (earliestNextTs === null || armed.nextRunAt < earliestNextTs) {
          earliestNextTs = armed.nextRunAt
        }
        continue
      }

      if (armed.nextRunAt <= now) {
        const dueAt = armed.nextRunAt
        const effectiveWindowMs = Math.max(MAX_LATE_FIRE_WINDOW_MS, catchUpMinutes * MINUTE_MS)
        let targetDueAt: number | null = null
        if (catchUpMinutes > 0) {
          const latest = tryComputeLatestInWindow(
            sched.cron,
            Math.max(dueAt, now - effectiveWindowMs),
            now,
            sched.timezone
          )
          if (latest !== null && latest >= dueAt) {
            targetDueAt = latest
          }
        } else if (now - dueAt <= MAX_LATE_FIRE_WINDOW_MS) {
          targetDueAt = dueAt
        }
        const nextRunAt = tryComputeNextRun(sched.cron, Math.max(now, dueAt), sched.timezone)
        if (nextRunAt !== null) {
          this.armedByPipeline.set(def.pipelineId, { cronKey, nextRunAt })
        } else {
          this.armedByPipeline.delete(def.pipelineId)
        }
        if (targetDueAt !== null) {
          await this.firePipelineIfAllowed(def, Math.floor(targetDueAt / MINUTE_MS))
        }
        if (nextRunAt !== null && (earliestNextTs === null || nextRunAt < earliestNextTs)) {
          earliestNextTs = nextRunAt
        }
      } else if (earliestNextTs === null || armed.nextRunAt < earliestNextTs) {
        earliestNextTs = armed.nextRunAt
      }
    }

    if (
      approvalCheck.nextTimeoutAt !== null &&
      (earliestNextTs === null || approvalCheck.nextTimeoutAt < earliestNextTs)
    ) {
      earliestNextTs = approvalCheck.nextTimeoutAt
    }
    if (earliestNextTs !== null && !this.disposed) {
      this.armTimerAt(earliestNextTs - this.now())
    }
  }

  dispose(): void {
    this.disposed = true
    this.pendingResync = false
    this.clearTimer()
    this.armedByPipeline.clear()
    this.lastFiredSlotByPipeline.clear()
  }
}
