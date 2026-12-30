// Zero-idle daily morning operating digest scheduler (configurable local HH:MM, wake retry backoff).
import type { ImBridgeChannelId, ImBridgeConfigFile } from '../../shared/im-bridge/im-bridge-schemas'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import {
  buildDailyBriefingText, computeDailyBriefingSlot, deliverSharedDesktopBriefingToChannels,
  formatMorningBriefingTitle, loadDeliveredBriefingDates, localDateKey,
  saveDeliveredBriefingDates, subscribedBriefingChannels, type BriefingDigestDataDeps
} from './im-bridge-briefing-format'
import { markMissedImBriefingSlots } from './im-bridge-briefing-resume'
import type { ImBridgeBriefingDateStore } from './im-bridge-durable-adapters'

export { computeDailyBriefingSlot }

const MAX_SLICE_MS = 6 * 60 * 60_000
const MORNING_CATCHUP_WINDOW_MS = 3 * 60 * 60_000
export const DEFAULT_BRIEFING_RETRY_DELAYS_MS: readonly number[] = [2 * 60_000, 5 * 60_000, 15 * 60_000]

type BriefingRetryState = { dateKey: string; attempts: number; nextRetryAt: number }

export type ImBridgeBriefingSchedulerDeps = BriefingDigestDataDeps & {
  readConfig: () => Promise<ImBridgeConfigFile>
  deliverBriefing: (input: { channel: ImBridgeChannelId; dmChatId: string; title: string; text: string }) => Promise<unknown>
  stateFilePath?: string
  dateStore?: ImBridgeBriefingDateStore
  getLocale?: () => 'en' | 'zh' | 'zh-Hant'
  now?: () => number
  retryDelaysMs?: readonly number[]
  isEmergencyStopped?: () => Promise<boolean>
}

export class ImBridgeBriefingScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private running = false
  private pendingResync = false
  private syncGen = 0
  private stateLoaded = false
  private hydratePromise: Promise<void> | null = null
  private activeConfig: ImBridgeConfigFile | null = null
  private readonly deliveredDateByChannel = new Map<ImBridgeChannelId, string>()
  private readonly deliveredWeekByChannel = new Map<ImBridgeChannelId, string>()
  private readonly retryStateByChannel = new Map<ImBridgeChannelId, BriefingRetryState>()
  private readonly channelDeliveryTail = new Map<ImBridgeChannelId, Promise<void>>()

  constructor(private readonly deps: ImBridgeBriefingSchedulerDeps) {}

  private runChannelSerialized(channel: ImBridgeChannelId, task: () => Promise<void>): Promise<void> {
    const prev = this.channelDeliveryTail.get(channel) ?? Promise.resolve()
    const next = prev.then(task, task)
    this.channelDeliveryTail.set(channel, next.then(() => undefined, () => undefined))
    return next
  }

  private currentTime(): number { return this.deps.now ? this.deps.now() : Date.now() }
  private retryDelays(): readonly number[] {
    return this.deps.retryDelaysMs && this.deps.retryDelaysMs.length > 0 ? this.deps.retryDelaysMs : DEFAULT_BRIEFING_RETRY_DELAYS_MS
  }

  sync(config: ImBridgeConfigFile): void {
    this.syncGen += 1
    this.activeConfig = config
    if (this.disposed) { return }
    this.clearTimer()
    const targets = subscribedBriefingChannels(config)
    // Config or transport reconcile supersedes any pre-reconcile failure backoff.
    this.retryStateByChannel.clear()
    if (targets.length === 0) { return }
    const now = this.currentTime()
    if (targets.some((t) => this.isTargetDueNow(t.channel, t.briefingTime, now))) {
      if (this.running) { this.pendingResync = true } else { void this.tick() }
    } else if (!this.running) { this.armNextTimer() }
  }

  notifyHostWake(): void {
    if (this.disposed || !this.activeConfig) { return }
    if (subscribedBriefingChannels(this.activeConfig).length === 0) { this.clearTimer(); return }
    // Wake immediately attempts catchup without waiting for a prior pre-sleep retry backoff.
    this.retryStateByChannel.clear()
    if (this.running) { this.pendingResync = true; return }
    void this.tick()
  }

  dispose(): void {
    this.disposed = true
    this.syncGen += 1
    this.retryStateByChannel.clear()
    this.clearTimer()
  }

  /** Sends an on-demand 0-token operating briefing to one enabled, paired channel without mutating daily dedup. */
  async sendBriefingNow(channel: ImBridgeChannelId): Promise<{ ok: true }> {
    const config = await this.deps.readConfig()
    const cfg = config[channel]
    if (!cfg.enabled) {
      throw new Error(`Channel "${channel}" is not enabled.`)
    }
    if (!cfg.pairedOwner?.dmChatId) {
      throw new Error(`Channel "${channel}" is not paired to an owner DM yet.`)
    }
    const now = this.currentTime()
    const todayKey = localDateKey(now)
    const locale = this.deps.getLocale?.() ?? 'en'
    const { text } = await buildDailyBriefingText(this.deps, now, locale)
    const sent = await this.deps.deliverBriefing({ channel, dmChatId: cfg.pairedOwner.dmChatId, title: formatMorningBriefingTitle(todayKey, locale), text })
    if (sent === null || sent === false) { throw new Error(`Channel "${channel}" transport is not connected.`) }
    return { ok: true }
  }

  async deliverSharedScheduledBriefing(event: {
    period: 'daily' | 'weekly'; dateKey: string; weekKey?: string; locale: 'en' | 'zh' | 'zh-Hant'; imMarkdown: string
  }): Promise<void> {
    if (this.disposed || !event.imMarkdown.trim()) { return }
    if (this.deps.isEmergencyStopped && (await this.deps.isEmergencyStopped().catch(() => true))) { return }
    await this.hydrateDeliveredState()
    const config = await this.deps.readConfig().catch(() => this.activeConfig)
    if (!config || this.disposed) { return }
    const secrets = await this.deps.collectSecrets().catch(() => [] as string[])
    await deliverSharedDesktopBriefingToChannels({
      config, event, now: this.currentTime(), secrets,
      deliveredDateByChannel: this.deliveredDateByChannel,
      deliveredWeekByChannel: this.deliveredWeekByChannel,
      isDisposed: () => this.disposed,
      runChannelSerialized: (ch, task) => this.runChannelSerialized(ch, task),
      deliverBriefing: (input) => this.deps.deliverBriefing(input),
      onDailyDelivered: async (channel, dateKey) => {
        this.deliveredDateByChannel.set(channel, dateKey); this.retryStateByChannel.delete(channel); await this.persistDeliveredState()
      },
      onWeeklyDelivered: async (channel, weekKey) => {
        this.deliveredWeekByChannel.set(channel, weekKey); await this.deps.dateStore?.saveWeekly?.(this.deliveredWeekByChannel)
      }
    })
  }

  /** Marks today's missed IM briefing slots on resume so stopped-window briefings do not burst retroactively. */
  async skipMissedBriefingsOnResume(now = this.currentTime()): Promise<void> {
    if (this.disposed) { return }
    await this.hydrateDeliveredState()
    const config = await this.deps.readConfig().catch(() => this.activeConfig)
    if (!config || this.disposed) { return }
    if (markMissedImBriefingSlots({ config, now, deliveredDateByChannel: this.deliveredDateByChannel, retryStateByChannel: this.retryStateByChannel })) {
      await this.persistDeliveredState().catch(() => undefined)
    }
    if (!this.running) { this.armNextTimer() }
  }

  private clearTimer(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
  }

  private isTargetDueNow(
    channel: ImBridgeChannelId,
    briefingTime: string | undefined,
    now: number
  ): boolean {
    const { todayKey, todaySlotMs } = computeDailyBriefingSlot(now, briefingTime)
    if (
      now < todaySlotMs ||
      now - todaySlotMs > MORNING_CATCHUP_WINDOW_MS ||
      this.deliveredDateByChannel.get(channel) === todayKey
    ) {
      return false
    }
    const retry = this.retryStateByChannel.get(channel)
    return !retry || retry.dateKey !== todayKey || now >= retry.nextRetryAt
  }

  private recordDeliveryFailure(
    channel: ImBridgeChannelId,
    todayKey: string,
    todaySlotMs: number,
    now: number
  ): void {
    const prev = this.retryStateByChannel.get(channel)
    const attempts = (prev?.dateKey === todayKey ? prev.attempts : 0) + 1
    const delays = this.retryDelays()
    const delayMs = delays[Math.min(attempts - 1, delays.length - 1)]!
    const nextRetryAt = now + delayMs
    const windowEnd = todaySlotMs + MORNING_CATCHUP_WINDOW_MS
    if (nextRetryAt <= windowEnd) {
      this.retryStateByChannel.set(channel, { dateKey: todayKey, attempts, nextRetryAt })
    } else {
      this.retryStateByChannel.delete(channel)
    }
  }

  private armNextTimer(): void {
    this.clearTimer()
    const targets = this.activeConfig ? subscribedBriefingChannels(this.activeConfig) : []
    if (this.disposed || targets.length === 0) {
      return
    }
    const now = this.currentTime()
    const wakeCandidates: number[] = []
    for (const target of targets) {
      const slot = computeDailyBriefingSlot(now, target.briefingTime)
      wakeCandidates.push(slot.nextSlotMs)
      const retry = this.retryStateByChannel.get(target.channel)
      const windowEnd = slot.todaySlotMs + MORNING_CATCHUP_WINDOW_MS
      if (
        retry &&
        retry.dateKey === slot.todayKey &&
        this.deliveredDateByChannel.get(target.channel) !== slot.todayKey &&
        retry.nextRetryAt <= windowEnd
      ) {
        wakeCandidates.push(retry.nextRetryAt)
      } else if (retry && (retry.dateKey !== slot.todayKey || retry.nextRetryAt > windowEnd)) {
        this.retryStateByChannel.delete(target.channel)
      }
    }
    const nextWakeMs = Math.min(...wakeCandidates)
    const delay = Math.max(1_000, Math.min(MAX_SLICE_MS, nextWakeMs - now))
    this.timer = setTimeout(() => {
      this.timer = null
      void this.tick()
    }, delay)
    this.timer.unref()
  }

  private hydrateDeliveredState(): Promise<void> {
    if (this.stateLoaded) { return Promise.resolve() }
    if (this.hydratePromise) { return this.hydratePromise }
    this.hydratePromise = (async () => {
      try {
        if (this.deps.dateStore) {
          await this.deps.dateStore.load(this.deliveredDateByChannel)
          await this.deps.dateStore.loadWeekly?.(this.deliveredWeekByChannel)
        } else { await loadDeliveredBriefingDates(this.deps.stateFilePath, this.deliveredDateByChannel) }
        this.stateLoaded = true
      } finally { this.hydratePromise = null }
    })()
    return this.hydratePromise
  }

  private persistDeliveredState(): Promise<void> {
    if (this.deps.dateStore) {
      return this.deps.dateStore.save(this.deliveredDateByChannel)
    }
    return saveDeliveredBriefingDates(this.deps.stateFilePath, this.deliveredDateByChannel)
  }

  async tick(): Promise<void> {
    if (this.disposed || this.running) {
      return
    }
    const gen = this.syncGen
    this.running = true
    try {
      await this.hydrateDeliveredState()
      const config = await this.deps.readConfig().catch(() => this.activeConfig)
      if (!config || this.disposed || this.syncGen !== gen) {
        return
      }
      this.activeConfig = config
      const targets = subscribedBriefingChannels(config)
      if (targets.length === 0) {
        return
      }
      const now = this.currentTime()
      const todayKey = localDateKey(now)
      const dueTargets = targets.filter((t) => this.isTargetDueNow(t.channel, t.briefingTime, now))
      if (dueTargets.length === 0) {
        return
      }
      if (this.deps.isEmergencyStopped && (await this.deps.isEmergencyStopped().catch(() => true))) {
        return
      }
      const locale = this.deps.getLocale?.() ?? 'en'
      let built: { text: string; secrets: readonly string[] }
      try {
        built = await buildDailyBriefingText(this.deps, now, locale)
      } catch (err) {
        for (const target of dueTargets) {
          if (this.syncGen === gen) {
            const { todaySlotMs } = computeDailyBriefingSlot(now, target.briefingTime)
            this.recordDeliveryFailure(target.channel, todayKey, todaySlotMs, now)
          }
        }
        console.warn('[im-bridge] daily briefing synthesis failed', err)
        return
      }
      const { text, secrets } = built
      const title = formatMorningBriefingTitle(todayKey, locale)
      for (const target of dueTargets) {
        if (this.disposed || this.syncGen !== gen) {
          break
        }
        const latest = await this.deps.readConfig().catch(() => null)
        const liveCh = latest?.[target.channel]
        if (
          !liveCh?.enabled ||
          liveCh.pairedOwner?.dmChatId !== target.dmChatId ||
          !liveCh.pushSubscriptions.briefingDigests
        ) {
          continue
        }
        await this.runChannelSerialized(target.channel, async () => {
          if (this.disposed || this.syncGen !== gen || this.deliveredDateByChannel.get(target.channel) === todayKey) { return }
          const { todaySlotMs } = computeDailyBriefingSlot(now, target.briefingTime)
          try {
            const sent = await this.deps.deliverBriefing({ channel: target.channel, dmChatId: target.dmChatId, title, text })
            if (sent !== null && sent !== false) {
              this.deliveredDateByChannel.set(target.channel, todayKey); this.retryStateByChannel.delete(target.channel); await this.persistDeliveredState()
            } else if (this.syncGen === gen) { this.recordDeliveryFailure(target.channel, todayKey, todaySlotMs, now) }
          } catch (err) {
            if (this.syncGen === gen) { this.recordDeliveryFailure(target.channel, todayKey, todaySlotMs, now) }
            console.warn(`[im-bridge] daily briefing push failed (${target.channel}): ${scrubDirectToolText(err instanceof Error ? err.message : String(err), secrets)}`)
          }
        })
      }
    } finally {
      this.running = false
      if (!this.disposed) {
        if (this.pendingResync) {
          this.pendingResync = false
          void this.tick()
        } else {
          this.armNextTimer()
        }
      }
    }
  }
}
