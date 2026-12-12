// Zero-idle daily morning operating digest scheduler (09:00 local) for paired IM Bridge channels.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  IM_BRIDGE_CHANNELS,
  type ImBridgeChannelId,
  type ImBridgeConfigFile
} from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoDelegationRecord } from '../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoGovernanceProposalRecord } from '../../shared/ztc-bots/pelago-governance-contract'
import {
  buildPelagoOperatingDigest,
  PELAGO_DIGEST_WINDOW_MS
} from '../../shared/ztc-bots/pelago-operating-digest'
import type { ZtcEventEnvelope, ZtcEventRule } from '../../shared/ztc-events/ztc-event-types'
import { scrubDirectToolText } from '../pelago-direct/pelago-direct-output-sanitizer'
import { formatImBriefingReply } from './im-bridge-command-format'

const DEFAULT_MORNING_HOUR = 9
const DEFAULT_MORNING_MINUTE = 0
const MAX_SLICE_MS = 6 * 60 * 60_000
const MORNING_CATCHUP_WINDOW_MS = 3 * 60 * 60_000

export type ImBridgeBriefingSchedulerDeps = {
  readConfig: () => Promise<ImBridgeConfigFile>
  listBots: () => readonly { id: string; name: string; paused?: boolean }[]
  listDelegations: () => Promise<readonly PelagoDelegationRecord[]>
  listPendingProposals: () => Promise<readonly PelagoGovernanceProposalRecord[]>
  listRecentEvents: (sinceMs: number, limit: number) => Promise<readonly ZtcEventEnvelope[]>
  listEventRules: () => Promise<readonly ZtcEventRule[]>
  deliverBriefing: (input: {
    channel: ImBridgeChannelId
    dmChatId: string
    title: string
    text: string
  }) => Promise<unknown>
  collectSecrets: () => Promise<readonly string[]>
  stateFilePath?: string
  now?: () => number
}

function localDateKey(ts: number): string {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Computes today's 09:00 local timestamp and the next scheduled slot strictly after `now`. */
export function computeDailyBriefingSlot(now: number): {
  todayKey: string
  todaySlotMs: number
  nextSlotMs: number
} {
  const d = new Date(now)
  const todaySlot = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    DEFAULT_MORNING_HOUR,
    DEFAULT_MORNING_MINUTE,
    0,
    0
  ).getTime()
  const nextSlotMs =
    now < todaySlot
      ? todaySlot
      : new Date(
          d.getFullYear(),
          d.getMonth(),
          d.getDate() + 1,
          DEFAULT_MORNING_HOUR,
          DEFAULT_MORNING_MINUTE,
          0,
          0
        ).getTime()
  return { todayKey: localDateKey(now), todaySlotMs: todaySlot, nextSlotMs }
}

function subscribedChannels(
  config: ImBridgeConfigFile
): { channel: ImBridgeChannelId; dmChatId: string }[] {
  const targets: { channel: ImBridgeChannelId; dmChatId: string }[] = []
  for (const ch of IM_BRIDGE_CHANNELS) {
    const cfg = config[ch]
    if (cfg.enabled && cfg.pairedOwner?.dmChatId && cfg.pushSubscriptions.briefingDigests) {
      targets.push({ channel: ch, dmChatId: cfg.pairedOwner.dmChatId })
    }
  }
  return targets
}

export class ImBridgeBriefingScheduler {
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false
  private running = false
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
    const targets = subscribedChannels(config)
    if (targets.length === 0) {
      return
    }
    const now = this.deps.now ? this.deps.now() : Date.now()
    const { todayKey, todaySlotMs } = computeDailyBriefingSlot(now)
    const inMorningWindow = now >= todaySlotMs && now - todaySlotMs <= MORNING_CATCHUP_WINDOW_MS
    const needsCatchup =
      inMorningWindow &&
      targets.some((t) => this.deliveredDateByChannel.get(t.channel) !== todayKey)
    if (needsCatchup) {
      void this.tick()
    } else {
      this.armNextTimer()
    }
  }

  notifyHostWake(): void {
    if (this.disposed || !this.activeConfig) {
      return
    }
    if (subscribedChannels(this.activeConfig).length === 0) {
      this.clearTimer()
      return
    }
    void this.tick()
  }

  dispose(): void {
    this.disposed = true
    this.syncGen += 1
    this.clearTimer()
  }

  private clearTimer(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  private armNextTimer(): void {
    this.clearTimer()
    if (this.disposed || !this.activeConfig || subscribedChannels(this.activeConfig).length === 0) {
      return
    }
    const now = this.deps.now ? this.deps.now() : Date.now()
    const { nextSlotMs } = computeDailyBriefingSlot(now)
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
      const raw = await readFile(this.deps.stateFilePath, 'utf8')
      const parsed = JSON.parse(raw) as Record<string, unknown>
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
      const payload = Object.fromEntries(this.deliveredDateByChannel.entries())
      await writeFile(this.deps.stateFilePath, JSON.stringify(payload), 'utf8')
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
      const targets = subscribedChannels(config)
      if (targets.length === 0) {
        return
      }
      const now = this.deps.now ? this.deps.now() : Date.now()
      const { todayKey, todaySlotMs } = computeDailyBriefingSlot(now)
      const inMorningWindow = now >= todaySlotMs && now - todaySlotMs <= MORNING_CATCHUP_WINDOW_MS
      const dueTargets = inMorningWindow
        ? targets.filter((t) => this.deliveredDateByChannel.get(t.channel) !== todayKey)
        : []
      if (dueTargets.length > 0) {
        const { text, secrets } = await this.buildDailyBriefingText(now)
        for (const target of dueTargets) {
          if (this.disposed || this.syncGen !== gen) {
            break
          }
          // Re-verify pairing & subscription immediately before send to close revocation TOCTOU.
          const latest = await this.deps.readConfig().catch(() => null)
          const liveCh = latest?.[target.channel]
          if (
            !liveCh ||
            !liveCh.enabled ||
            liveCh.pairedOwner?.dmChatId !== target.dmChatId ||
            !liveCh.pushSubscriptions.briefingDigests
          ) {
            continue
          }
          try {
            await this.deps.deliverBriefing({
              channel: target.channel,
              dmChatId: target.dmChatId,
              title: `Pelago Morning Briefing · ${todayKey}`,
              text
            })
            this.deliveredDateByChannel.set(target.channel, todayKey)
            await this.persistDeliveredState()
          } catch (err) {
            const safeMsg = scrubDirectToolText(
              err instanceof Error ? err.message : String(err),
              secrets
            )
            console.warn(`[im-bridge] daily briefing push failed (${target.channel}): ${safeMsg}`)
          }
        }
      }
    } finally {
      this.running = false
      if (!this.disposed && this.syncGen === gen) {
        this.armNextTimer()
      }
    }
  }

  private async buildDailyBriefingText(
    now: number
  ): Promise<{ text: string; secrets: readonly string[] }> {
    const windowStart = now - PELAGO_DIGEST_WINDOW_MS.daily
    const eventLimit = 200
    let degraded = false
    const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
      try {
        return await fn()
      } catch {
        degraded = true
        return fallback
      }
    }
    const [delegations, proposals, events, rules, secrets] = await Promise.all([
      safe(() => this.deps.listDelegations(), []),
      safe(() => this.deps.listPendingProposals(), []),
      safe(() => this.deps.listRecentEvents(windowStart, eventLimit), []),
      safe(() => this.deps.listEventRules(), []),
      this.deps.collectSecrets().catch(() => [])
    ])
    const bots = this.deps
      .listBots()
      .map((b) => ({ id: b.id, name: b.name, paused: Boolean(b.paused) }))
    const { stats } = buildPelagoOperatingDigest({
      period: 'daily',
      now,
      eventsTruncated: events.length >= eventLimit,
      eventFetchLimit: eventLimit,
      bots,
      delegations,
      pendingProposalCount: proposals.length,
      events,
      rules
    })
    return {
      text: scrubDirectToolText(formatImBriefingReply('daily', stats, degraded), secrets),
      secrets
    }
  }
}
