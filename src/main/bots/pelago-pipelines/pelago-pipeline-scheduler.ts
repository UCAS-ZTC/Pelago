// Zero-idle Cron scheduler for Pelago SOP Pipelines (0 active timers when no scheduled pipelines exist).
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { computeNextPipelineCronRun } from '../../../shared/ztc-bots/pelago-pipeline-cron'

const MINUTE_MS = 60_000
/** Catch normal timer jitter up to 2 minutes; skip stale windows missed while the host slept. */
const MAX_LATE_FIRE_WINDOW_MS = 2 * MINUTE_MS
/** Cap single setTimeout slice at 6 hours to survive OS sleep/wake and 32-bit timer limits. */
const MAX_TIMER_SLICE_MS = 6 * 60 * 60_000
const TRANSIENT_RETRY_DELAY_MS = 60_000
export const PELAGO_MAX_SCHEDULED_PIPELINES = 50

type ArmedScheduleEntry = {
  cronKey: string
  nextRunAt: number
}

export type PelagoPipelineSchedulerDeps = {
  listEnabledDefinitions: () => Promise<PelagoPipelineDefinition[]>
  countActiveRuns: (pipelineId: string) => Promise<number>
  startScheduledRun: (def: PelagoPipelineDefinition) => Promise<unknown>
  now?: () => number
}

export class PelagoPipelineScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private activeSync: Promise<void> | null = null
  private pendingResync = false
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

    const scheduled = defs
      .filter(
        (def) => def.enabled && def.schedule?.enabled === true && Boolean(def.schedule.cron?.trim())
      )
      .slice(0, PELAGO_MAX_SCHEDULED_PIPELINES)

    if (scheduled.length === 0) {
      this.armedByPipeline.clear()
      this.lastFiredSlotByPipeline.clear()
      return
    }

    const activeIds = new Set(scheduled.map((d) => d.pipelineId))
    for (const id of this.armedByPipeline.keys()) {
      if (!activeIds.has(id)) {
        this.armedByPipeline.delete(id)
        this.lastFiredSlotByPipeline.delete(id)
      }
    }

    const now = this.now()
    let earliestNextTs: number | null = null

    for (const def of scheduled) {
      if (this.disposed) {
        return
      }
      const sched = def.schedule!
      const cronKey = `${sched.cron.trim()}|${sched.timezone?.trim() ?? ''}`
      let armed = this.armedByPipeline.get(def.pipelineId)

      if (!armed || armed.cronKey !== cronKey) {
        let nextRunAt: number | null = null
        try {
          nextRunAt = computeNextPipelineCronRun(sched.cron, now, sched.timezone)
        } catch {
          this.armedByPipeline.delete(def.pipelineId)
          continue
        }
        if (nextRunAt === null) {
          this.armedByPipeline.delete(def.pipelineId)
          continue
        }
        armed = { cronKey, nextRunAt }
        this.armedByPipeline.set(def.pipelineId, armed)
      }

      if (armed.nextRunAt <= now) {
        const dueAt = armed.nextRunAt
        const dueSlot = Math.floor(dueAt / MINUTE_MS)
        const withinJitter = now - dueAt <= MAX_LATE_FIRE_WINDOW_MS
        const alreadyFired = this.lastFiredSlotByPipeline.get(def.pipelineId) === dueSlot

        let nextRunAt: number | null = null
        try {
          nextRunAt = computeNextPipelineCronRun(sched.cron, Math.max(now, dueAt), sched.timezone)
        } catch {
          nextRunAt = null
        }
        if (nextRunAt !== null) {
          this.armedByPipeline.set(def.pipelineId, { cronKey, nextRunAt })
        } else {
          this.armedByPipeline.delete(def.pipelineId)
        }

        if (withinJitter && !alreadyFired) {
          this.lastFiredSlotByPipeline.set(def.pipelineId, dueSlot)
          const skipIfRunning = sched.skipIfRunning !== false
          try {
            const runningCount = skipIfRunning ? await this.deps.countActiveRuns(def.pipelineId) : 0
            if (runningCount === 0 && !this.disposed) {
              await this.deps.startScheduledRun(def)
            }
          } catch (error) {
            console.warn(
              `[pelago-pipelines] scheduled trigger failed for "${def.pipelineId}":`,
              error
            )
          }
        }
        if (nextRunAt !== null && (earliestNextTs === null || nextRunAt < earliestNextTs)) {
          earliestNextTs = nextRunAt
        }
      } else if (earliestNextTs === null || armed.nextRunAt < earliestNextTs) {
        earliestNextTs = armed.nextRunAt
      }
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
