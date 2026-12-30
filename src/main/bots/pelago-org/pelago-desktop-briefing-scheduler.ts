// Native desktop scheduler for daily/weekly executive briefings (independent of IM Bridge) & daytime memory catch-up.
import { isQuietScheduledBriefing } from '../../../shared/ztc-bots/pelago-attention-triage'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import {
  normalizeOperatingDigestSchedule,
  type PelagoDesktopBriefingOutcome,
  type PelagoDesktopBriefingScheduleState,
  type PelagoDesktopBriefingStatusResponse
} from '../../../shared/ztc-bots/pelago-operating-digest-schedule'
import type { PelagoOperatingDigestSchedule } from '../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { isRuntimeEmergencyStopped } from '../../automations/emergency-stop/automation-emergency-stop-gate'
import { subscribeSystemPowerLifecycle } from '../../power/system-power-lifecycle'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import {
  maybeRunAdaptiveCombatMemoryConsolidation,
  resetCombatMemoryAutoThrottle
} from './pelago-combat-memory-consolidator'
import {
  defaultDesktopBriefingStatePath,
  evaluateDesktopBriefingDue,
  readDesktopBriefingState,
  writeDesktopBriefingState
} from './pelago-desktop-briefing-state'
import { resolveHostDigestLocale } from './pelago-operating-digest-labels'
import {
  DIGEST_SCHEDULED_REUSE_TTL_MS,
  generatePelagoOperatingDigestOnHost,
  invalidateRecentOperatingDigests
} from './pelago-operating-digest-service'

export { evaluateDesktopBriefingDue, readDesktopBriefingState }

const MAX_SLICE_MS = 6 * 60 * 60_000
const RETRY_BACKOFF_MS = 10 * 60_000

export type ScheduledBriefingHandoffEvent = {
  period: 'daily' | 'weekly'
  dateKey: string
  weekKey: string
  locale: PelagoDigestLocale
  imMarkdown: string
}

export type DesktopBriefingSchedulerDeps = {
  runtime: () => OrcaRuntimeService
  stateFilePath?: string
  now?: () => number
  onScheduledDigest?: (event: ScheduledBriefingHandoffEvent) => Promise<void>
  isEmergencyStopped?: () => Promise<boolean>
}

export class PelagoDesktopBriefingScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopPower: (() => void) | null = null
  private disposed = false
  private running = false
  private pendingResync = false
  private started = false
  private dailyErrorRetryAt = 0
  private weeklyErrorRetryAt = 0
  private failedDailyKey: string | null = null
  private failedWeeklyKey: string | null = null
  private memWatermark: { dailyKey: string | null; weeklyKey: string | null } = {
    dailyKey: null,
    weeklyKey: null
  }

  constructor(private readonly deps: DesktopBriefingSchedulerDeps) {}

  private currentTime(): number { return this.deps.now ? this.deps.now() : Date.now() }
  private statePath(): string { return this.deps.stateFilePath ?? defaultDesktopBriefingStatePath() }

  start(): void {
    if (this.disposed || this.started) { return }
    this.started = true
    let armed = false
    this.stopPower = subscribeSystemPowerLifecycle({
      onSuspend: () => undefined,
      onResume: () => { if (armed) { this.notifyHostWake() } }
    })
    armed = true
    void this.tick()
  }

  syncFromDefaults(): void {
    if (this.disposed) { return }
    this.dailyErrorRetryAt = 0
    this.weeklyErrorRetryAt = 0
    const rt = this.deps.runtime()
    resetCombatMemoryAutoThrottle(rt)
    invalidateRecentOperatingDigests(rt)
    if (this.running) { this.pendingResync = true; return }
    this.clearTimer()
    void this.tick()
  }

  notifyHostWake(): void {
    if (this.disposed) { return }
    this.dailyErrorRetryAt = 0
    this.weeklyErrorRetryAt = 0
    if (this.running) { this.pendingResync = true; return }
    this.clearTimer()
    void this.tick()
  }

  dispose(): void {
    this.disposed = true
    this.clearTimer()
    this.stopPower?.()
    this.stopPower = null
  }

  async getStatus(): Promise<PelagoDesktopBriefingStatusResponse> {
    const [defaults, state] = await Promise.all([
      readZtcSharedDefaults().catch(() => null),
      readDesktopBriefingState(this.statePath())
    ])
    return {
      mode: defaults?.operatingDigestMode ?? 'ai',
      schedule: normalizeOperatingDigestSchedule(defaults?.operatingDigestSchedule),
      state
    }
  }

  private mergeStateWithWatermark(disk: PelagoDesktopBriefingScheduleState): PelagoDesktopBriefingScheduleState {
    const maxIsoKey = (a: string | null, b: string | null): string | null =>
      !a ? b : !b ? a : a >= b ? a : b
    return {
      ...disk,
      lastDailyDateKey: maxIsoKey(disk.lastDailyDateKey, this.memWatermark.dailyKey),
      lastWeeklyIsoKey: maxIsoKey(disk.lastWeeklyIsoKey, this.memWatermark.weeklyKey)
    }
  }

  async tick(): Promise<void> {
    if (this.disposed || this.running) { return }
    this.running = true
    this.clearTimer()
    try {
      const now = this.currentTime()
      if (this.dailyErrorRetryAt - now > RETRY_BACKOFF_MS) { this.dailyErrorRetryAt = 0 }
      if (this.weeklyErrorRetryAt - now > RETRY_BACKOFF_MS) { this.weeklyErrorRetryAt = 0 }
      const defaults = await readZtcSharedDefaults().catch(() => null)
      const schedule = normalizeOperatingDigestSchedule(defaults?.operatingDigestSchedule)
      const statePath = this.statePath()
      const state = this.mergeStateWithWatermark(await readDesktopBriefingState(statePath))
      const evalRes = evaluateDesktopBriefingDue({
        schedule, state, now,
        retryDailyKey: this.failedDailyKey,
        retryWeeklyKey: this.failedWeeklyKey
      })
      const runtime = this.deps.runtime()
      const locale = resolveHostDigestLocale(runtime)
      const emergencyStopped = this.deps.isEmergencyStopped
        ? await this.deps.isEmergencyStopped().catch(() => true)
        : false

      if (!emergencyStopped && evalRes.dailyDue && now >= this.dailyErrorRetryAt && !this.disposed) {
        await this.runScheduledPeriod('daily', schedule, state, statePath, evalRes.todayKey, evalRes.weekKey, locale, now)
      }
      if (!emergencyStopped && evalRes.weeklyDue && now >= this.weeklyErrorRetryAt && !this.disposed) {
        await this.runScheduledPeriod('weekly', schedule, state, statePath, evalRes.todayKey, evalRes.weekKey, locale, now)
      }

      let nextMemoryAt: number | null = null
      if (!emergencyStopped && !this.disposed && defaults?.combatMemoryAutoEnabled !== false) {
        const mem = await maybeRunAdaptiveCombatMemoryConsolidation(runtime, { now }).catch(() => null)
        if (mem?.nextCheckAt && mem.nextCheckAt > now) { nextMemoryAt = mem.nextCheckAt }
      }

      if (!this.disposed) {
        const refreshed = evaluateDesktopBriefingDue({
          schedule, state, now: this.currentTime(),
          retryDailyKey: this.failedDailyKey,
          retryWeeklyKey: this.failedWeeklyKey
        })
        this.armNextTimer(refreshed.nextFireAt, nextMemoryAt)
      }
    } finally {
      this.running = false
      if (this.pendingResync && !this.disposed) {
        this.pendingResync = false
        void this.tick()
      }
    }
  }

  private async runScheduledPeriod(
    period: 'daily' | 'weekly',
    schedule: PelagoOperatingDigestSchedule,
    state: PelagoDesktopBriefingScheduleState,
    statePath: string,
    todayKey: string,
    weekKey: string,
    locale: PelagoDigestLocale,
    now: number
  ): Promise<void> {
    const runtime = this.deps.runtime()
    try {
      const res = await generatePelagoOperatingDigestOnHost(runtime, {
        period, locale, pinned: schedule.pinGenerated, upsertCard: true,
        reuseRecentMs: DIGEST_SCHEDULED_REUSE_TTL_MS, now
      })
      const outcome: PelagoDesktopBriefingOutcome =
        res.modeRequested === 'ai' && res.modeUsed === 'zero_token' ? 'fallback_zero_token' : 'ok'
      if (period === 'daily') {
        state.lastDailyDateKey = todayKey
        state.lastDailyRunAt = now
        state.lastDailyOutcome = outcome
        this.memWatermark.dailyKey = todayKey
        this.dailyErrorRetryAt = 0
        this.failedDailyKey = null
      } else {
        state.lastWeeklyIsoKey = weekKey
        state.lastWeeklyRunAt = now
        state.lastWeeklyOutcome = outcome
        this.memWatermark.weeklyKey = weekKey
        this.weeklyErrorRetryAt = 0
        this.failedWeeklyKey = null
      }
      await writeDesktopBriefingState(state, statePath).catch(() => undefined)
      if (this.deps.onScheduledDigest && !isQuietScheduledBriefing(res.imMarkdown)) {
        await this.deps
          .onScheduledDigest({ period, dateKey: todayKey, weekKey, locale, imMarkdown: res.imMarkdown })
          .catch(() => undefined)
      }
    } catch {
      if (period === 'daily') {
        this.dailyErrorRetryAt = now + RETRY_BACKOFF_MS
        this.failedDailyKey = todayKey
        state.lastDailyOutcome = 'error'
      } else {
        this.weeklyErrorRetryAt = now + RETRY_BACKOFF_MS
        this.failedWeeklyKey = weekKey
        state.lastWeeklyOutcome = 'error'
      }
      await writeDesktopBriefingState(state, statePath).catch(() => undefined)
    }
  }

  /** Advances briefing watermarks past missed slots during an emergency stop so resuming does not catch them up. */
  async skipMissedOnResume(now = this.currentTime()): Promise<void> {
    if (this.disposed) { return }
    const defaults = await readZtcSharedDefaults().catch(() => null)
    const schedule = normalizeOperatingDigestSchedule(defaults?.operatingDigestSchedule)
    const statePath = this.statePath()
    const state = this.mergeStateWithWatermark(await readDesktopBriefingState(statePath))
    const evalRes = evaluateDesktopBriefingDue({ schedule, state, now })
    let changed = false
    if (evalRes.dailyDue) {
      state.lastDailyDateKey = evalRes.todayKey
      this.memWatermark.dailyKey = evalRes.todayKey
      changed = true
    }
    if (evalRes.weeklyDue) {
      state.lastWeeklyIsoKey = evalRes.weekKey
      this.memWatermark.weeklyKey = evalRes.weekKey
      changed = true
    }
    if (changed) {
      await writeDesktopBriefingState(state, statePath).catch(() => undefined)
    }
    this.syncFromDefaults()
  }

  private clearTimer(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
  }

  private armNextTimer(nextBriefingAt: number | null, nextMemoryAt: number | null): void {
    this.clearTimer()
    const now = this.currentTime()
    const waits: number[] = []
    if (nextBriefingAt !== null) { waits.push(Math.max(1_000, nextBriefingAt - now)) }
    if (this.dailyErrorRetryAt > now) { waits.push(Math.max(1_000, this.dailyErrorRetryAt - now)) }
    if (this.weeklyErrorRetryAt > now) { waits.push(Math.max(1_000, this.weeklyErrorRetryAt - now)) }
    if (nextMemoryAt !== null && nextMemoryAt > now) { waits.push(Math.max(1_000, nextMemoryAt - now)) }
    if (waits.length === 0) { return }
    const delayMs = Math.min(MAX_SLICE_MS, Math.min(...waits))
    this.timer = setTimeout(() => { this.timer = null; void this.tick() }, delayMs)
    this.timer.unref?.()
  }
}

export function createRuntimePelagoDesktopBriefing(
  runtime: OrcaRuntimeService
): PelagoDesktopBriefingScheduler {
  return new PelagoDesktopBriefingScheduler({
    runtime: () => runtime,
    isEmergencyStopped: () => isRuntimeEmergencyStopped(runtime),
    onScheduledDigest: async (event) => {
      await runtime.imBridge?.deliverSharedScheduledBriefing?.(event)
    }
  })
}
