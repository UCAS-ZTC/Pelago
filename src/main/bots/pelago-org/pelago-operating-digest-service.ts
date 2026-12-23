// Unified host-side AI Operating Digest service shared by Desktop Home Briefing and IM Bridge morning briefings.
import {
  buildPelagoOperatingDigest,
  PELAGO_DIGEST_CARD_IDS,
  type PelagoDigestPeriod
} from '../../../shared/ztc-bots/pelago-operating-digest'
import type {
  PelagoDigestFallbackReason,
  PelagoDigestGenerateResponse,
  PelagoDigestLocale
} from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import {
  formatLocalCalendarDateKey,
  formatLocalIsoWeekKey
} from '../../../shared/ztc-bots/pelago-operating-digest-schedule'
import type { PelagoOperatingDigestMode } from '../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { ZTC_CARD_SHARED_OWNER_ID } from '../../../shared/ztc-cards/ztc-card-types'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import { synthesizeExecutiveDigestNarrative } from './pelago-operating-digest-ai'
import {
  collectOperatingDigestSnapshot,
  formatOperatingDigestImMarkdown,
  HOST_DIGEST_EVENT_LIMIT,
  type HostOperatingDigestSnapshot
} from './pelago-operating-digest-context'
import {
  formatDigestFallbackNote,
  getLocalizedHostDigestLabels,
  resolveSubtitleModeLabel
} from './pelago-operating-digest-labels'

type CoreDigestSynthesis = {
  period: PelagoDigestPeriod
  locale: PelagoDigestLocale
  now: number
  modeRequested: PelagoOperatingDigestMode
  modeUsed: PelagoOperatingDigestMode
  fallbackReason: PelagoDigestFallbackReason | null
  aiNarrative: string | null
  authorBotId: string | null
  authorName: string | null
  modelLabel: string | null
  snapshot: HostOperatingDigestSnapshot
}

const inFlightSynthesisByRuntime = new WeakMap<
  OrcaRuntimeService,
  Map<string, Promise<CoreDigestSynthesis>>
>()
const recentSynthesisByRuntime = new WeakMap<
  OrcaRuntimeService,
  Map<string, { storedAt: number; core: CoreDigestSynthesis }>
>()
const activeAiCountByRuntime = new WeakMap<OrcaRuntimeService, number>()
const MAX_CONCURRENT_AI_DIGESTS = 2
// Same-day / same-week calendar-bucket dedup across Desktop & IM schedulers (keyed by periodBucketKey,
// so different days never collide while staggered Desktop vs IM times always share 1 LLM synthesis).
export const DIGEST_SCHEDULED_REUSE_TTL_MS = 18 * 60 * 60_000

/** Drops cached recent syntheses (call after settings/policy/org mutations so scheduled runs reflect changes). */
export function invalidateRecentOperatingDigests(runtime: OrcaRuntimeService): void {
  recentSynthesisByRuntime.delete(runtime)
}

export type GenerateHostOperatingDigestOptions = {
  period?: PelagoDigestPeriod
  mode?: PelagoOperatingDigestMode
  locale?: PelagoDigestLocale
  pinned?: boolean
  preserveSpan?: boolean
  upsertCard?: boolean
  /** Reuses a freshly synthesized non-fallback digest within this window (e.g., Desktop + IM dedup). */
  reuseRecentMs?: number
  now?: number
}

function formatDegradedNotice(locale: PelagoDigestLocale): string {
  if (locale === 'zh') {
    return '> 提示：部分主机运行记录库暂时不可用，当前简报数据可能不完整。'
  }
  if (locale === 'zh-Hant') {
    return '> 提示：部分主機執行紀錄庫暫時無法使用，目前簡報資料可能不完整。'
  }
  return '> Note: Some host telemetry stores were temporarily unavailable; metrics may be partial.'
}

async function computeCoreDigestSynthesis(
  runtime: OrcaRuntimeService,
  period: PelagoDigestPeriod,
  modeRequested: PelagoOperatingDigestMode,
  locale: PelagoDigestLocale,
  now: number
): Promise<CoreDigestSynthesis> {
  const snapshot = await collectOperatingDigestSnapshot(runtime, period, now)
  const labels = getLocalizedHostDigestLabels(locale)
  const botSnapshots = snapshot.bots.map((bot) => ({
    id: bot.id,
    name: bot.name,
    paused: Boolean(bot.paused)
  }))
  const baseDigest = buildPelagoOperatingDigest({
    period,
    now,
    eventsTruncated: snapshot.eventsTruncated,
    eventFetchLimit: HOST_DIGEST_EVENT_LIMIT,
    bots: botSnapshots,
    delegations: snapshot.delegations,
    pendingProposalCount: snapshot.pendingProposals.length,
    events: snapshot.events,
    rules: snapshot.rules,
    finops: snapshot.finops,
    labels
  })

  let modeUsed: PelagoOperatingDigestMode = 'zero_token'
  let fallbackReason: PelagoDigestFallbackReason | null = null
  let aiNarrative: string | null = null
  let authorBotId: string | null = null
  let authorName: string | null = null
  let modelLabel: string | null = null

  if (modeRequested === 'ai') {
    const activeCount = activeAiCountByRuntime.get(runtime) ?? 0
    if (activeCount >= MAX_CONCURRENT_AI_DIGESTS) {
      fallbackReason = 'llm_error'
    } else {
      activeAiCountByRuntime.set(runtime, activeCount + 1)
      try {
        const aiRes = await synthesizeExecutiveDigestNarrative({
          runtime,
          period,
          locale,
          snapshot,
          stats: baseDigest.stats
        })
        if (aiRes.ok) {
          modeUsed = 'ai'
          aiNarrative = aiRes.narrative
          authorBotId = aiRes.authorBot?.id ?? null
          authorName = aiRes.authorBot?.name
            ? scrubDirectToolText(aiRes.authorBot.name, snapshot.secrets).replace(/\s+/g, ' ').trim()
            : null
          modelLabel = aiRes.modelLabel
        } else {
          fallbackReason = aiRes.reason
        }
      } finally {
        const cur = activeAiCountByRuntime.get(runtime) ?? 1
        if (cur <= 1) {
          activeAiCountByRuntime.delete(runtime)
        } else {
          activeAiCountByRuntime.set(runtime, cur - 1)
        }
      }
    }
  }

  return {
    period,
    locale,
    now,
    modeRequested,
    modeUsed,
    fallbackReason,
    aiNarrative,
    authorBotId,
    authorName,
    modelLabel,
    snapshot
  }
}

/** Generates a real AI executive briefing (or 0-token snapshot) coalescing synthesis across Desktop & IM. */
export async function generatePelagoOperatingDigestOnHost(
  runtime: OrcaRuntimeService,
  options: GenerateHostOperatingDigestOptions = {}
): Promise<PelagoDigestGenerateResponse> {
  const period: PelagoDigestPeriod = options.period ?? 'daily'
  const locale: PelagoDigestLocale = options.locale ?? 'en'
  const now = options.now ?? Date.now()
  const sharedDefaults = await readZtcSharedDefaults().catch(() => null)
  const modeRequested: PelagoOperatingDigestMode =
    options.mode ?? sharedDefaults?.operatingDigestMode ?? 'ai'

  const periodBucketKey =
    period === 'weekly' ? formatLocalIsoWeekKey(now) : formatLocalCalendarDateKey(now)
  const key = `${period}:${modeRequested}:${locale}:${periodBucketKey}`
  let recentMap = recentSynthesisByRuntime.get(runtime)
  const reuseWindow = options.reuseRecentMs ?? 0
  const recentHit = reuseWindow > 0 ? recentMap?.get(key) : undefined
  let core: CoreDigestSynthesis
  if (recentHit && now >= recentHit.storedAt && now - recentHit.storedAt <= reuseWindow) {
    core = recentHit.core
  } else {
    let map = inFlightSynthesisByRuntime.get(runtime)
    if (!map) { map = new Map(); inFlightSynthesisByRuntime.set(runtime, map) }
    let synthesisPromise = map.get(key)
    if (!synthesisPromise) {
      synthesisPromise = computeCoreDigestSynthesis(runtime, period, modeRequested, locale, now).finally(() => {
        if (map?.get(key) === synthesisPromise) { map.delete(key) }
      })
      map.set(key, synthesisPromise)
    }
    core = await synthesisPromise
    if (core.modeUsed === core.modeRequested && !core.snapshot.degraded) {
      if (!recentMap) { recentMap = new Map(); recentSynthesisByRuntime.set(runtime, recentMap) }
      recentMap.set(key, { storedAt: now, core })
      if (recentMap.size > 12) {
        const oldest = recentMap.keys().next().value
        if (oldest !== undefined) { recentMap.delete(oldest) }
      }
    }
  }
  const { snapshot, modeUsed, fallbackReason, aiNarrative, authorBotId, authorName, modelLabel } =
    core
  const labels = getLocalizedHostDigestLabels(locale)
  const botSnapshots = snapshot.bots.map((bot) => ({
    id: bot.id,
    name: bot.name,
    paused: Boolean(bot.paused)
  }))

  const notes: string[] = []
  if (modeRequested === 'ai' && modeUsed === 'zero_token' && fallbackReason) {
    notes.push(formatDigestFallbackNote(locale, fallbackReason))
  }
  if (snapshot.degraded) {
    notes.push(formatDegradedNotice(locale))
  }
  const fallbackNote = notes.length > 0 ? notes.join('\n\n') : null

  let effectivePreserveSpan = Boolean(options.preserveSpan)
  if (effectivePreserveSpan && options.upsertCard !== false) {
    const existing =
      typeof runtime.botCards.get === 'function'
        ? await runtime.botCards
            .get(ZTC_CARD_SHARED_OWNER_ID, PELAGO_DIGEST_CARD_IDS[period])
            .catch(() => null)
        : null
    if (!existing) {
      effectivePreserveSpan = false
    }
  }

  const finalDigest = buildPelagoOperatingDigest({
    period,
    now: core.now,
    ...(options.pinned !== undefined ? { pinned: options.pinned } : {}),
    ...(effectivePreserveSpan ? { preserveSpan: true } : {}),
    eventsTruncated: snapshot.eventsTruncated,
    eventFetchLimit: HOST_DIGEST_EVENT_LIMIT,
    bots: botSnapshots,
    delegations: snapshot.delegations,
    pendingProposalCount: snapshot.pendingProposals.length,
    events: snapshot.events,
    rules: snapshot.rules,
    finops: snapshot.finops,
    aiNarrative,
    fallbackNote,
    modeTag: modeUsed === 'ai' ? 'ai-briefing' : 'zero-token',
    subtitleModeLabel: resolveSubtitleModeLabel(locale, modeUsed, authorName),
    labels
  })

  if (options.upsertCard !== false) {
    await runtime.botCards.upsert({
      cardId: finalDigest.cardPayload.cardId,
      ownerBotId: ZTC_CARD_SHARED_OWNER_ID,
      title: finalDigest.cardPayload.title,
      subtitle: finalDigest.cardPayload.subtitle,
      status: finalDigest.cardPayload.status,
      ...(finalDigest.cardPayload.span ? { span: finalDigest.cardPayload.span } : {}),
      tags: finalDigest.cardPayload.tags,
      ...(finalDigest.cardPayload.pinned !== undefined
        ? { pinned: finalDigest.cardPayload.pinned }
        : {}),
      blocks: finalDigest.cardPayload.blocks,
      updatedByBotId: authorBotId
    })
  }

  const imMarkdown = formatOperatingDigestImMarkdown({
    period,
    stats: finalDigest.stats,
    degraded: snapshot.degraded,
    aiNarrative,
    authorName,
    fallbackNote:
      modeRequested === 'ai' && modeUsed === 'zero_token' && fallbackReason
        ? formatDigestFallbackNote(locale, fallbackReason)
        : null,
    pendingProposals: snapshot.pendingProposals,
    secrets: snapshot.secrets,
    locale
  })

  return {
    period,
    modeRequested,
    modeUsed,
    fallbackReason,
    authorName,
    modelLabel,
    hasActivity: finalDigest.hasActivity,
    stats: finalDigest.stats,
    aiNarrative,
    cardPayload: finalDigest.cardPayload,
    summaryText: finalDigest.summaryText,
    imMarkdown,
    degraded: snapshot.degraded
  }
}
