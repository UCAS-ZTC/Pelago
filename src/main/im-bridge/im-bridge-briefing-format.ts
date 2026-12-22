// Pure slot computation, channel filtering, state IO, and 0-token digest builder for IM Bridge daily briefings.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import {
  DEFAULT_IM_BRIEFING_TIME,
  IM_BRIDGE_CHANNELS,
  parseImBriefingTime,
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

export type BriefingTarget = {
  channel: ImBridgeChannelId
  dmChatId: string
  briefingTime: string
}

export type BriefingDigestDataDeps = {
  listBots: () => readonly { id: string; name: string; paused?: boolean }[]
  listDelegations: () => Promise<readonly PelagoDelegationRecord[]>
  listPendingProposals: () => Promise<readonly PelagoGovernanceProposalRecord[]>
  listRecentEvents: (sinceMs: number, limit: number) => Promise<readonly ZtcEventEnvelope[]>
  listEventRules: () => Promise<readonly ZtcEventRule[]>
  collectSecrets: () => Promise<readonly string[]>
  buildExecutiveBriefing?: (args: {
    period: 'daily'
    now: number
  }) => Promise<{ text: string; secrets: readonly string[] }>
}

export function localDateKey(ts: number): string {
  const d = new Date(ts)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** Computes today's local briefing timestamp for `HH:MM` (default `09:00`) and the next slot strictly after `now`. */
export function computeDailyBriefingSlot(
  now: number,
  briefingTime?: string
): { todayKey: string; todaySlotMs: number; nextSlotMs: number } {
  const { hour, minute } = parseImBriefingTime(briefingTime)
  const d = new Date(now)
  const todaySlot = new Date(
    d.getFullYear(),
    d.getMonth(),
    d.getDate(),
    hour,
    minute,
    0,
    0
  ).getTime()
  const nextSlotMs =
    now < todaySlot
      ? todaySlot
      : new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, hour, minute, 0, 0).getTime()
  return { todayKey: localDateKey(now), todaySlotMs: todaySlot, nextSlotMs }
}

export function subscribedBriefingChannels(config: ImBridgeConfigFile): BriefingTarget[] {
  const targets: BriefingTarget[] = []
  for (const ch of IM_BRIDGE_CHANNELS) {
    const cfg = config[ch]
    if (cfg.enabled && cfg.pairedOwner?.dmChatId && cfg.pushSubscriptions.briefingDigests) {
      targets.push({
        channel: ch,
        dmChatId: cfg.pairedOwner.dmChatId,
        briefingTime: cfg.briefingTime ?? DEFAULT_IM_BRIEFING_TIME
      })
    }
  }
  return targets
}

export function formatMorningBriefingTitle(
  todayKey: string,
  locale: 'en' | 'zh' | 'zh-Hant' = 'en'
): string {
  if (locale === 'zh') {
    return `Pelago 每日经营简报 · ${todayKey}`
  }
  if (locale === 'zh-Hant') {
    return `Pelago 每日經營簡報 · ${todayKey}`
  }
  return `Pelago Morning Briefing · ${todayKey}`
}

export function formatWeeklyBriefingTitle(
  dateKey: string,
  locale: 'en' | 'zh' | 'zh-Hant' = 'en'
): string {
  if (locale === 'zh') {
    return `Pelago 每周经营复盘 · ${dateKey}`
  }
  if (locale === 'zh-Hant') {
    return `Pelago 每週經營覆盤 · ${dateKey}`
  }
  return `Pelago Weekly Operating Review · ${dateKey}`
}

/** Pushes a freshly generated Desktop scheduled briefing to subscribed IM channels with per-channel dedup & 0 extra LLM cost. */
export async function deliverSharedDesktopBriefingToChannels(args: {
  config: ImBridgeConfigFile
  event: {
    period: 'daily' | 'weekly'
    dateKey: string
    weekKey?: string
    locale: 'en' | 'zh' | 'zh-Hant'
    imMarkdown: string
  }
  now: number
  secrets: readonly string[]
  deliveredDateByChannel: Map<ImBridgeChannelId, string>
  deliveredWeekByChannel: Map<ImBridgeChannelId, string>
  isDisposed: () => boolean
  runChannelSerialized: (channel: ImBridgeChannelId, task: () => Promise<void>) => Promise<void>
  deliverBriefing: (input: { channel: ImBridgeChannelId; dmChatId: string; title: string; text: string }) => Promise<unknown>
  onDailyDelivered: (channel: ImBridgeChannelId, dateKey: string) => Promise<void>
  onWeeklyDelivered: (channel: ImBridgeChannelId, weekKey: string) => Promise<void>
}): Promise<void> {
  const targets = subscribedBriefingChannels(args.config)
  if (targets.length === 0) { return }
  const cleanText = scrubDirectToolText(args.event.imMarkdown, args.secrets)
  const title =
    args.event.period === 'weekly'
      ? formatWeeklyBriefingTitle(args.event.dateKey, args.event.locale)
      : formatMorningBriefingTitle(args.event.dateKey, args.event.locale)
  const weekKey = args.event.weekKey || args.event.dateKey
  for (const target of targets) {
    if (args.isDisposed()) { break }
    await args.runChannelSerialized(target.channel, async () => {
      if (args.isDisposed()) { return }
      if (args.event.period === 'daily') {
        if (args.deliveredDateByChannel.get(target.channel) === args.event.dateKey) { return }
        const { todaySlotMs } = computeDailyBriefingSlot(args.now, target.briefingTime)
        if (args.now + 15 * 60_000 < todaySlotMs) { return }
      } else if (args.deliveredWeekByChannel.get(target.channel) === weekKey) {
        return
      }
      try {
        const sent = await args.deliverBriefing({ channel: target.channel, dmChatId: target.dmChatId, title, text: cleanText })
        if (sent !== null && sent !== false) {
          await (args.event.period === 'daily'
            ? args.onDailyDelivered(target.channel, args.event.dateKey)
            : args.onWeeklyDelivered(target.channel, weekKey))
        }
      } catch { /* retain fallback retry without marking delivered */ }
    })
  }
}

export async function buildDailyBriefingText(
  deps: BriefingDigestDataDeps,
  now: number,
  locale: 'en' | 'zh' | 'zh-Hant' = 'en'
): Promise<{ text: string; secrets: readonly string[] }> {
  let execErr: unknown = null
  if (deps.buildExecutiveBriefing) {
    try {
      const generated = await deps.buildExecutiveBriefing({ period: 'daily', now })
      if (generated.text.trim()) {
        return {
          text: scrubDirectToolText(generated.text, generated.secrets),
          secrets: generated.secrets
        }
      }
    } catch (err) {
      execErr = err
    }
  }
  const windowStart = now - PELAGO_DIGEST_WINDOW_MS.daily
  const eventLimit = 200
  let degradedCount = 0
  const safe = async <T>(fn: () => Promise<T>, fallback: T): Promise<T> => {
    try {
      return await fn()
    } catch {
      degradedCount += 1
      return fallback
    }
  }
  const [delegations, proposals, events, rules, secrets] = await Promise.all([
    safe(() => deps.listDelegations(), []),
    safe(() => deps.listPendingProposals(), []),
    safe(() => deps.listRecentEvents(windowStart, eventLimit), []),
    safe(() => deps.listEventRules(), []),
    deps.collectSecrets().catch(() => [])
  ])
  if (execErr && degradedCount >= 4) {
    // Propagate total store outage so ImBridgeBriefingScheduler enters retry backoff instead of sending all-zeros.
    throw execErr
  }
  const degraded = degradedCount > 0
  const bots = deps.listBots().map((b) => ({ id: b.id, name: b.name, paused: Boolean(b.paused) }))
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
    text: scrubDirectToolText(formatImBriefingReply('daily', stats, degraded, locale), secrets),
    secrets
  }
}

export async function loadDeliveredBriefingDates(
  stateFilePath: string | undefined,
  out: Map<ImBridgeChannelId, string>
): Promise<void> {
  if (!stateFilePath) {
    return
  }
  try {
    const parsed = JSON.parse(await readFile(stateFilePath, 'utf8')) as Record<string, unknown>
    for (const ch of IM_BRIDGE_CHANNELS) {
      if (typeof parsed[ch] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed[ch])) {
        out.set(ch, parsed[ch])
      }
    }
  } catch {
    // Missing or unreadable state file defaults cleanly to empty dedup map.
  }
}

export async function saveDeliveredBriefingDates(
  stateFilePath: string | undefined,
  delivered: ReadonlyMap<ImBridgeChannelId, string>
): Promise<void> {
  if (!stateFilePath) {
    return
  }
  try {
    await mkdir(dirname(stateFilePath), { recursive: true })
    await writeFile(stateFilePath, JSON.stringify(Object.fromEntries(delivered.entries())), 'utf8')
  } catch {
    // Best-effort dedup state persistence must never break delivery.
  }
}
