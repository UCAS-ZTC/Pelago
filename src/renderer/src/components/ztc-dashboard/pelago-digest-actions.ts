// Client actions for generating zero-token operating digest cards & opening prefilled Automations routines.
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type { Translate } from '@/i18n/use-translate'
import { fetchPelagoModelFinopsSummary } from '@/components/settings/bots/ztc-shared/pelago-model-registry-client'
import { listZtcEventLog } from '@/components/ztc-events/ztc-events-client'
import type { AutomationTemplate } from '@/components/automations/authoring/automation-templates'
import { requestOpenPipelineComposerDraft } from '@/components/pelago-pipelines/pelago-pipeline-run-focus'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../../shared/bot-types'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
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

export const OPEN_PELAGO_AUTOMATION_TEMPLATE_EVENT = 'pelago:open-automation-template'
export const PELAGO_DIGEST_EVENT_FETCH_LIMIT = 200
const PENDING_TEMPLATE_TTL_MS = 15_000

export type PendingPelagoAutomationTemplate = {
  template: AutomationTemplate
  hostId: ExecutionHostId
  queuedAt: number
}

let pendingAutomationTemplate: PendingPelagoAutomationTemplate | null = null

export function consumePendingPelagoAutomationTemplate(): PendingPelagoAutomationTemplate | null {
  const next = pendingAutomationTemplate
  pendingAutomationTemplate = null
  if (!next || Date.now() - next.queuedAt > PENDING_TEMPLATE_TTL_MS) {
    return null
  }
  return next
}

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

export function openPelagoDigestRoutineScheduler(
  period: PelagoDigestPeriod,
  hostId: ExecutionHostId,
  t: Translate
): void {
  const isDaily = period === 'daily'
  const routineName = isDaily
    ? t('pelago.digest.routineDailyName', 'Morning Operating Digest')
    : t('pelago.digest.routineWeeklyName', 'Weekly Operating Review')
  const routineDesc = isDaily
    ? t(
        'pelago.digest.routineDailyDesc',
        'Summarize the past 24 hours of delegations, event anomalies, pending approvals, and model usage.'
      )
    : t(
        'pelago.digest.routineWeeklyDesc',
        'Sums up what was finished in the past 7 days, what went wrong and what the models cost.'
      )
  const routinePrompt = isDaily
    ? t(
        'pelago.digest.routineDailyPrompt',
        'Compile our 24-hour operating digest from real delegations, pending approvals, event stream anomalies, and model ledger metrics, then update the shared pelago-digest-daily briefing card. Keep empty metrics at zero without inventing data.'
      )
    : t(
        'pelago.digest.routineWeeklyPrompt',
        'Compile our 7-day weekly operating review from real delegations, resolved approvals, event anomalies, and model FinOps metrics, then update the shared pelago-digest-weekly briefing card. Keep empty metrics at zero without inventing data.'
      )

  const store = useAppStore.getState()
  const cloudCompatEnabled = store.settings?.pelagoCloudCompatEnabled === true
  const enabledExternalAgents = store.settings?.pelagoEnabledExternalAgents ?? []

  // In standalone Pelago Direct mode (no Cloud Compatibility), Schedules/AutomationsPage is hidden;
  // route directly into Pelago's native scheduled SOP Pipeline composer targeting `$chief`.
  if (!cloudCompatEnabled) {
    requestOpenPipelineComposerDraft({
      hostId,
      name: routineName,
      description: routineDesc,
      schedule: {
        enabled: true,
        cron: isDaily ? '0 9 * * *' : '0 9 * * 1',
        skipIfRunning: true
      },
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: isDaily ? 'digest_daily_step' : 'digest_weekly_step',
            kind: 'agent_step',
            title: routineName,
            botTarget: '$chief',
            executionMode: 'auto',
            outputMode: 'text',
            promptTemplate: routinePrompt
          }
        ]
      }
    })
    store.openZtcDashboardPage('pipelines')
    return
  }

  const template: AutomationTemplate = {
    id: isDaily ? 'pelago-digest-daily' : 'pelago-digest-weekly',
    category: t('pelago.digest.routineCategory', 'Operating Rhythm'),
    label: isDaily
      ? t('pelago.digest.dailyTitle', 'Morning Operating Digest')
      : t('pelago.digest.weeklyTitle', 'Weekly Operating Review'),
    description: routineDesc,
    name: routineName,
    prompt: routinePrompt,
    preset: isDaily ? 'daily' : 'weekly',
    time: '09:00',
    ...(isDaily ? {} : { dayOfWeek: '1' }),
    ...(enabledExternalAgents.length === 0 ? { agentId: 'pelago-direct' as const } : {})
  }
  pendingAutomationTemplate = { template, hostId, queuedAt: Date.now() }
  store.openAutomationsPage()
  window.dispatchEvent(new CustomEvent(OPEN_PELAGO_AUTOMATION_TEMPLATE_EVENT))
}
