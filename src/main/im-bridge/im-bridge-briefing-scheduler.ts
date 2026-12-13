// Zero-idle daily morning operating digest scheduler (configurable local HH:MM) for paired IM channels.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  IM_BRIDGE_CHANNELS,
  type ImBridgeChannelId,
  type ImBridgeConfigFile
} from '../../shared/im-bridge/im-bridge-schemas'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import {
  buildDailyBriefingText,
  computeDailyBriefingSlot,
  localDateKey,
  subscribedBriefingChannels,
  type BriefingDigestDataDeps
} from './im-bridge-briefing-format'

export { computeDailyBriefingSlot }

const MAX_SLICE_MS = 6 * 60 * 60_000
const MORNING_CATCHUP_WINDOW_MS = 3 * 60 * 60_000

export type ImBridgeBriefingSchedulerDeps = BriefingDigestDataDeps & {
  readConfig: () => Promise<ImBridgeConfigFile>
  deliverBriefing: (input: {
    channel: ImBridgeChannelId
    dmChatId: string
    title: string
    text: string
  }) => Promise<unknown>
  stateFilePath?: string
  now?: () => number
}

export class ImBridgeBriefingScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private running = false
  private pendingResync = false
  private syncGen = 0
  private stateLoaded = false
  private activeConfig: ImBridgeConfigFile | null = null
  private readonly deliveredDateByChannel = new Map<ImBridgeChannelId, string>()

  constructor(private readonly deps: ImBridgeBriefingSchedulerDeps) {}

  sync(config: ImBridgeConfigFile): void {
    this.syncGen += 1
    this.activeConfig = config
    if (this.disposed) {
      return
    }
    this.clearTimer()
    const targets = subscribedBriefingChannels(config)
    if (targets.length === 0) {
      return
    }
    const now = this.deps.now ? this.deps.now() : Date.now()
    const needsCatchup = targets.some((t) => {
      const { todayKey, todaySlotMs } = computeDailyBriefingSlot(now, t.briefingTime)
      return (
        now >= todaySlotMs &&
        now - todaySlotMs <= MORNING_CATCHUP_WINDOW_MS &&
        this.deliveredDateByChannel.get(t.channel) !== todayKey
      )
    })
    if (needsCatchup) {
      if (this.running) {
        this.pendingResync = true
      } else {
        void this.tick()
      }
    } else if (!this.running) {
      this.armNextTimer()
    }
  }

  notifyHostWake(): void {
    if (this.disposed || !this.activeConfig) {
      return
    }
    if (subscribedBriefingChannels(this.activeConfig).length === 0) {
      this.clearTimer()
      return
    }
    if (this.running) {
      this.pendingResync = true
      return
    }
    void this.tick()
  }

  dispose(): void {
    this.disposed = true
    this.syncGen += 1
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
    const now = this.deps.now ? this.deps.now() : Date.now()
    const todayKey = localDateKey(now)
    const { text } = await buildDailyBriefingText(this.deps, now)
    const sent = await this.deps.deliverBriefing({
      channel,
      dmChatId: cfg.pairedOwner.dmChatId,
      title: `Pelago Morning Briefing · ${todayKey}`,
      text
    })
    if (sent === null || sent === false) {
      throw new Error(`Channel "${channel}" transport is not connected.`)
    }
    return { ok: true }
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  private armNextTimer(): void {
    this.clearTimer()
    const targets = this.activeConfig ? subscribedBriefingChannels(this.activeConfig) : []
    if (this.disposed || targets.length === 0) {
      return
    }
    const now = this.deps.now ? this.deps.now() : Date.now()
    const nextSlotMs = Math.min(
      ...targets.map((t) => computeDailyBriefingSlot(now, t.briefingTime).nextSlotMs)
    )
    const delay = Math.max(1_000, Math.min(MAX_SLICE_MS, nextSlotMs - now))
    this.timer = setTimeout(() => {
      this.timer = null
      void this.tick()
    }, delay)
    this.timer.unref()
  }

  private async hydrateDeliveredState(): Promise<void> {
    if (this.stateLoaded || !this.deps.stateFilePath) {
      this.stateLoaded = true
      return
    }
    this.stateLoaded = true
    try {
      const parsed = JSON.parse(await readFile(this.deps.stateFilePath, 'utf8')) as Record<
        string,
        unknown
      >
      for (const ch of IM_BRIDGE_CHANNELS) {
        if (typeof parsed[ch] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed[ch])) {
          this.deliveredDateByChannel.set(ch, parsed[ch])
        }
      }
    } catch {
      // Missing or unreadable state file defaults cleanly to empty dedup map.
    }
  }

  private async persistDeliveredState(): Promise<void> {
    if (!this.deps.stateFilePath) {
      return
    }
    try {
      await mkdir(dirname(this.deps.stateFilePath), { recursive: true })
      await writeFile(
        this.deps.stateFilePath,
        JSON.stringify(Object.fromEntries(this.deliveredDateByChannel.entries())),
        'utf8'
      )
    } catch {
      // Best-effort dedup state persistence must never break delivery.
    }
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
      const now = this.deps.now ? this.deps.now() : Date.now()
      const todayKey = localDateKey(now)
      const dueTargets = targets.filter((t) => {
        const { todaySlotMs } = computeDailyBriefingSlot(now, t.briefingTime)
        return (
          now >= todaySlotMs &&
          now - todaySlotMs <= MORNING_CATCHUP_WINDOW_MS &&
          this.deliveredDateByChannel.get(t.channel) !== todayKey
        )
      })
      if (dueTargets.length === 0) {
        return
      }
      const { text, secrets } = await buildDailyBriefingText(this.deps, now)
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
        try {
          const sent = await this.deps.deliverBriefing({
            channel: target.channel,
            dmChatId: target.dmChatId,
            title: `Pelago Morning Briefing · ${todayKey}`,
            text
          })
          if (sent !== null && sent !== false) {
            this.deliveredDateByChannel.set(target.channel, todayKey)
            await this.persistDeliveredState()
          }
        } catch (err) {
          const safeMsg = scrubDirectToolText(
            err instanceof Error ? err.message : String(err),
            secrets
          )
          console.warn(`[im-bridge] daily briefing push failed (${target.channel}): ${safeMsg}`)
        }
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
