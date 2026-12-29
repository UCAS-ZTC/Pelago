// Client actions for making the daily and weekly briefing cards.
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { Translate } from '@/i18n/use-translate'
import { fetchPelagoModelFinopsSummary } from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import { listZtcEventLog } from '@/components/ztc-events/ztc-events-client'
import type { Bot } from '../../../../shared/bot-types'
import type { PelagoDelegationRecord } from '../../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import {
  buildPelagoOperatingDigest,
  type PelagoDigestPeriod,
  type PelagoOperatingDigestResult
} from '../../../../shared/ztc-bots/pelago-operating-digest'
import type {
  PelagoDigestGenerateResponse,
  PelagoDigestLocale
} from '../../../../shared/ztc-bots/pelago-operating-digest-rpc'
import type { PelagoOperatingDigestMode } from '../../../../shared/ztc-bots/ztc-shared-defaults-schema'
import type { ZtcEventEnvelope, ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { buildLocalizedDigestLabels } from './pelago-digest-labels'
import { resolvePelagoBotLanguage } from './pelago-welcome-starter-options'
import { upsertZtcCard, type ZtcCardsRuntimeTarget } from './ztc-cards-client'

export { buildLocalizedDigestLabels } from './pelago-digest-labels'

export const PELAGO_DIGEST_EVENT_FETCH_LIMIT = 200

function isLegacyMethodError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /method_not_found|unknown method|not implemented/i.test(msg)
}

export async function fetchDigestHostTelemetry(
  period: PelagoDigestPeriod,
  target: ZtcCardsRuntimeTarget
): Promise<{
  events: ZtcEventEnvelope[]
  eventsTruncated: boolean
  finops: PelagoModelFinopsSummary | null
}> {
  const windowDays = period === 'daily' ? 1 : 7
  const [eventsRes, finopsRes] = await Promise.all([
    listZtcEventLog({ limit: PELAGO_DIGEST_EVENT_FETCH_LIMIT }, target),
    fetchPelagoModelFinopsSummary({ windowDays }, target).catch(
      (err: unknown): PelagoModelFinopsSummary | null => {
        // Only fall back to null for older paired hosts lacking the FinOps RPC; surface real transport/DB failures.
        if (isLegacyMethodError(err)) {
          return null
        }
        throw err
      }
    )
  ])
  return {
    events: eventsRes.events,
    eventsTruncated: eventsRes.events.length >= PELAGO_DIGEST_EVENT_FETCH_LIMIT,
    finops: finopsRes
  }
}

export async function generatePelagoOperatingDigestCard({
  period,
  mode,
  pinned,
  preserveSpan,
  bots,
  delegations,
  pendingProposalCount,
  rules,
  target,
  t
}: {
  period: PelagoDigestPeriod
  mode?: PelagoOperatingDigestMode
  pinned?: boolean
  preserveSpan?: boolean
  bots: readonly Bot[]
  delegations: readonly PelagoDelegationRecord[]
  pendingProposalCount: number
  rules: readonly ZtcEventRule[]
  target: ZtcCardsRuntimeTarget
  t: Translate
}): Promise<
  PelagoOperatingDigestResult & {
    modeUsed?: PelagoOperatingDigestMode
    fallbackReason?: PelagoDigestGenerateResponse['fallbackReason']
    authorName?: string | null
  }
> {
  const locale: PelagoDigestLocale = resolvePelagoBotLanguage(t)
  try {
    const res = await callRuntimeRpc<PelagoDigestGenerateResponse>(
      target,
      'pelago.digest.generate',
      {
        period,
        ...(mode ? { mode } : {}),
        locale,
        ...(pinned !== undefined ? { pinned } : {}),
        ...(preserveSpan ? { preserveSpan: true } : {}),
        upsertCard: true
      }
    )
    return {
      hasActivity: res.hasActivity,
      stats: res.stats,
      cardPayload: res.cardPayload,
      summaryText: res.summaryText,
      modeUsed: res.modeUsed,
      fallbackReason: res.fallbackReason,
      authorName: res.authorName
    }
  } catch (err) {
    if (!isLegacyMethodError(err)) {
      throw err
    }
  }
  const telemetry = await fetchDigestHostTelemetry(period, target)
  const result = buildPelagoOperatingDigest({
    period,
    now: Date.now(),
    ...(pinned !== undefined ? { pinned } : {}),
    ...(preserveSpan ? { preserveSpan: true } : {}),
    eventsTruncated: telemetry.eventsTruncated,
    eventFetchLimit: PELAGO_DIGEST_EVENT_FETCH_LIMIT,
    bots: bots.map((bot) => ({ id: bot.id, name: bot.name, paused: bot.paused })),
    delegations,
    pendingProposalCount,
    events: telemetry.events,
    rules,
    finops: telemetry.finops,
    modeTag: 'zero-token',
    labels: buildLocalizedDigestLabels(t)
  })
  await upsertZtcCard(result.cardPayload, target)
  return { ...result, modeUsed: 'zero_token', fallbackReason: null, authorName: null }
}

export function buildPelagoDigestSummaryForChief({
  period,
  bots,
  delegations,
  pendingProposalCount,
  rules,
  events,
  eventsTruncated,
  finops,
  t
}: {
  period: PelagoDigestPeriod
  bots: readonly Bot[]
  delegations: readonly PelagoDelegationRecord[]
  pendingProposalCount: number
  rules: readonly ZtcEventRule[]
  events: Parameters<typeof buildPelagoOperatingDigest>[0]['events']
  eventsTruncated?: boolean
  finops?: PelagoModelFinopsSummary | null
  t: Translate
}): string {
  return buildPelagoOperatingDigest({
    period,
    now: Date.now(),
    eventsTruncated,
    eventFetchLimit: PELAGO_DIGEST_EVENT_FETCH_LIMIT,
    bots: bots.map((bot) => ({ id: bot.id, name: bot.name, paused: bot.paused })),
    delegations,
    pendingProposalCount,
    events,
    rules,
    finops,
    labels: buildLocalizedDigestLabels(t)
  }).summaryText
}
