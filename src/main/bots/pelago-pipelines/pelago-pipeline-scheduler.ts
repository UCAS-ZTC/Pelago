// Zero-idle Cron scheduler for Pelago SOP Pipelines (0 active timers when no scheduled pipelines exist).
// Supports optional bounded wake/restart catch-up (`catchUpWindowMinutes`) with persisted deduplication.
import type { PelagoPipelineDefinition } from '../../../shared/ztc-bots/pelago-pipeline-contract'
import {
  fireScheduledPipelineSlot,
  skipMissedPipelineSchedulesOnResume
} from './pelago-pipeline-scheduler-resume'
import {
  MAX_TIMER_SLICE_MS,
  PELAGO_MAX_SCHEDULED_PIPELINES,
  STATE_READ_RETRY_DELAY_MS,
  TRANSIENT_RETRY_DELAY_MS,
  buildSlotSnapshot,
  isNonRetryableScheduleError,
  minTimestamp,
  pruneInactivePipelineSlots,
  resolveColdCatchUpSlot,
  resolveDueTargetSlot,
  tryComputeNextRun,
  type ArmedScheduleEntry
} from './pelago-pipeline-scheduler-helpers'

export { PELAGO_MAX_SCHEDULED_PIPELINES }

export type PelagoPipelineCronStateStore = {
  read: () => Promise<Record<string, number>>
  write: (slots: Record<string, number>) => Promise<void>
}

export type PelagoPipelineSchedulerDeps = {
  listEnabledDefinitions: () => Promise<PelagoPipelineDefinition[]>
  countActiveRuns: (pipelineId: string) => Promise<number>
  startScheduledRun: (def: PelagoPipelineDefinition, dueSlot: number) => Promise<unknown>
  recordSkippedSlot?: (pipelineId: string, dueSlot: number) => Promise<unknown>
  checkApprovalTimeouts?: () => Promise<{ expiredCount: number; nextTimeoutAt: number | null }>
  stateStore?: PelagoPipelineCronStateStore
  /** True when the global automation emergency stop is active (or unreadable — fail closed). */
  isEmergencyStopped?: () => Promise<boolean>
  now?: () => number
}

export class PelagoPipelineScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private activeSync: Promise<void> | null = null
  private pendingResync = false
  private stateLoaded = false
  private slotsDirty = false
  private readonly armedByPipeline = new Map<string, ArmedScheduleEntry>()
  private readonly lastFiredSlotByPipeline = new Map<string, number>()
  private readonly pendingColdCatchUp = new Set<string>()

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
    if (!this.deps.stateStore || this.disposed) { return }
    try {
      await this.deps.stateStore.write(buildSlotSnapshot(this.lastFiredSlotByPipeline))
      this.slotsDirty = false
    } catch (error) {
      // The job already started. Retry only its deduplication checkpoint.
      this.slotsDirty = true
      console.warn('[pelago-pipelines] could not persist cron checkpoint; retrying:', error)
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
    this.timer.unref?.()
  }

  private firePipelineIfAllowed(def: PelagoPipelineDefinition, dueSlot: number): Promise<void> {
    return fireScheduledPipelineSlot({
      def,
      dueSlot,
      isEmergencyStopped: this.deps.isEmergencyStopped,
      isDisposed: () => this.disposed,
      lastFiredSlotByPipeline: this.lastFiredSlotByPipeline,
      pendingColdCatchUp: this.pendingColdCatchUp,
      countActiveRuns: (id) => this.deps.countActiveRuns(id),
      startScheduledRun: (d, s) => this.deps.startScheduledRun(d, s),
      recordSkippedSlot: this.deps.recordSkippedSlot,
      persistSlots: () => this.persistSlots(),
      isNonRetryableError: isNonRetryableScheduleError
    })
  }

  private async syncOnce(): Promise<void> {
    this.clearTimer()
    if (this.disposed) {
      return
    }
    if (this.slotsDirty) {
      await this.persistSlots()
    }
    let defs: PelagoPipelineDefinition[]
    try {
      defs = await this.deps.listEnabledDefinitions()
    } catch (error) {
      console.warn('[pelago-pipelines] scheduler failed to read definitions; retrying soon:', error)
      // An empty cron map says nothing about a pending approval or a cold start.
      if (!this.disposed) { this.armTimerAt(TRANSIENT_RETRY_DELAY_MS) }
      return
    }
    if (this.disposed) {
      return
    }

    const approvalCheck = this.deps.checkApprovalTimeouts
      ? await this.deps
          .checkApprovalTimeouts()
          .catch((error: unknown) => {
            console.warn('[pelago-pipelines] approval scan failed; retrying soon:', error)
            return { expiredCount: 0, nextTimeoutAt: this.now() + STATE_READ_RETRY_DELAY_MS }
          })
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
      const shouldPersistCleanup =
        this.lastFiredSlotByPipeline.size > 0 || this.armedByPipeline.size > 0
      this.armedByPipeline.clear()
      this.lastFiredSlotByPipeline.clear()
      this.pendingColdCatchUp.clear()
      this.stateLoaded = false
      if (shouldPersistCleanup) {
        await this.persistSlots()
      }
      const next = this.slotsDirty
        ? minTimestamp(approvalCheck.nextTimeoutAt, this.now() + TRANSIENT_RETRY_DELAY_MS)
        : approvalCheck.nextTimeoutAt
      if (next !== null && !this.disposed) {
        this.armTimerAt(next - this.now())
      }
      return
    }

    const dedupStateReady = await this.ensureStateLoaded()
    if (this.disposed) {
      return
    }

    const activeIds = new Set(scheduled.map((d) => d.pipelineId))
    if (
      pruneInactivePipelineSlots(
        activeIds,
        this.armedByPipeline,
        this.lastFiredSlotByPipeline,
        this.pendingColdCatchUp
      )
    ) {
      await this.persistSlots()
    }

    const now = this.now()
    let earliestNextTs: number | null = null

    for (const def of scheduled) {
      if (this.disposed) { return }
      const sched = def.schedule!
      const catchUpMinutes = Math.max(0, Math.min(1440, Math.floor(sched.catchUpWindowMinutes ?? 0)))
      const cronKey = `${sched.cron.trim()}|${sched.timezone?.trim() ?? ''}`
      let armed = this.armedByPipeline.get(def.pipelineId)

      if (!armed || armed.cronKey !== cronKey) {
        const nextRunAt = tryComputeNextRun(sched.cron, now, sched.timezone)
        if (nextRunAt === null) {
          this.armedByPipeline.delete(def.pipelineId)
          this.pendingColdCatchUp.delete(def.pipelineId)
          continue
        }
        const isColdArm = !armed
        armed = { cronKey, nextRunAt }
        this.armedByPipeline.set(def.pipelineId, armed)
        if (isColdArm && catchUpMinutes > 0) {
          if (dedupStateReady) {
            this.pendingColdCatchUp.delete(def.pipelineId)
            const coldSlot = resolveColdCatchUpSlot(def, catchUpMinutes, now)
            if (coldSlot !== null) { await this.firePipelineIfAllowed(def, coldSlot) }
          } else {
            this.pendingColdCatchUp.add(def.pipelineId)
          }
        } else {
          this.pendingColdCatchUp.delete(def.pipelineId)
        }
        earliestNextTs = minTimestamp(earliestNextTs, armed.nextRunAt)
        continue
      }

      if (dedupStateReady && this.pendingColdCatchUp.has(def.pipelineId)) {
        this.pendingColdCatchUp.delete(def.pipelineId)
        const coldSlot = resolveColdCatchUpSlot(def, catchUpMinutes, now)
        if (coldSlot !== null) { await this.firePipelineIfAllowed(def, coldSlot) }
      }

      if (armed.nextRunAt <= now) {
        const dueAt = armed.nextRunAt
        const targetSlot = resolveDueTargetSlot(def, dueAt, catchUpMinutes, now)
        const nextRunAt = tryComputeNextRun(sched.cron, Math.max(now, dueAt), sched.timezone)
        if (nextRunAt !== null) {
          this.armedByPipeline.set(def.pipelineId, { cronKey, nextRunAt })
        } else {
          this.armedByPipeline.delete(def.pipelineId)
        }
        if (targetSlot !== null) { await this.firePipelineIfAllowed(def, targetSlot) }
        earliestNextTs = minTimestamp(earliestNextTs, nextRunAt)
      } else {
        earliestNextTs = minTimestamp(earliestNextTs, armed.nextRunAt)
      }
    }

    if (this.pendingColdCatchUp.size > 0) {
      earliestNextTs = minTimestamp(earliestNextTs, this.now() + STATE_READ_RETRY_DELAY_MS)
    }
    if (this.slotsDirty) {
      earliestNextTs = minTimestamp(earliestNextTs, this.now() + TRANSIENT_RETRY_DELAY_MS)
    }
    earliestNextTs = minTimestamp(earliestNextTs, approvalCheck.nextTimeoutAt)
    if (earliestNextTs !== null && !this.disposed) {
      this.armTimerAt(earliestNextTs - this.now())
    }
  }

  /** Advances repeating schedule checkpoints past `now` on resume so paused-window slots do not catch up. */
  async skipMissedOnResume(now = this.now()): Promise<void> {
    if (this.disposed) {
      return
    }
    await skipMissedPipelineSchedulesOnResume({
      now,
      ensureStateLoaded: () => this.ensureStateLoaded(),
      listEnabledDefinitions: () => this.deps.listEnabledDefinitions(),
      tryComputeNextRun,
      lastFiredSlotByPipeline: this.lastFiredSlotByPipeline,
      armedByPipeline: this.armedByPipeline,
      pendingColdCatchUp: this.pendingColdCatchUp,
      persistSlots: () => this.persistSlots()
    })
    void this.sync()
  }

  dispose(): void {
    this.disposed = true
    this.pendingResync = false
    this.clearTimer()
    this.armedByPipeline.clear()
    this.lastFiredSlotByPipeline.clear()
    this.pendingColdCatchUp.clear()
  }
}
