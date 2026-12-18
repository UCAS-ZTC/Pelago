// Client actions for generating zero-token operating digest cards & opening prefilled Automations routines.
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
  type PelagoDigestLabels,
  type PelagoDigestPeriod,
  type PelagoOperatingDigestResult
} from '../../../../shared/ztc-bots/pelago-operating-digest'
import type { ZtcEventEnvelope, ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import { upsertZtcCard, type ZtcCardsRuntimeTarget } from './ztc-cards-client'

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

export function buildLocalizedDigestLabels(t: Translate): PelagoDigestLabels {
  return {
    dailyTitle: t('pelago.digest.dailyTitle', 'Morning Operating Digest'),
    weeklyTitle: t('pelago.digest.weeklyTitle', 'Weekly Operating Review'),
    dailyWindow: t('pelago.digest.dailyWindow', 'Last 24h'),
    weeklyWindow: t('pelago.digest.weeklyWindow', 'Last 7d'),
    subtitlePrefix: t('pelago.digest.subtitlePrefix', 'Snapshot'),
    emptyWindowNote: t(
      'pelago.digest.emptyWindowNote',
      'No operating activity was recorded in this window. Metrics stay at zero until real delegations, events, or model calls occur.'
    ),
    eventsTruncatedNote: (limit) =>
      t(
        'pelago.digest.eventsTruncatedNote',
        'Note: inspected the latest {{limit}} host events; older events in this window are not included.',
        { limit }
      ),
    metricTeam: t('pelago.digest.metricTeam', 'Active Employees'),
    metricTeamDelta: (paused) =>
      paused > 0
        ? t('pelago.digest.metricTeamPaused', '{{count}} paused', { count: paused })
        : t('pelago.digest.metricTeamReady', 'All ready'),
    metricDelegations: t('pelago.digest.metricDelegations', 'Delegations Done'),
    metricDelegationsDelta: (active, stalled) =>
      stalled > 0
        ? t('pelago.digest.metricDelegationsStalled', '{{active}} active · {{stalled}} stalled', {
            active,
            stalled
          })
        : t('pelago.digest.metricDelegationsActive', '{{active}} active', { active }),
    metricDelegationsFailed: (failed) =>
      t('pelago.digest.metricDelegationsFailed', '{{count}} failed', { count: failed }),
    metricApprovals: t('pelago.digest.metricApprovals', 'Pending Approvals'),
    metricApprovalsDelta: (pending) =>
      pending > 0
        ? t('pelago.digest.metricApprovalsPending', 'Needs founder')
        : t('pelago.digest.metricApprovalsClear', 'Clear'),
    metricEvents: t('pelago.digest.metricEvents', 'Events Logged'),
    metricEventsDelta: (failures) =>
      failures > 0
        ? t('pelago.digest.metricEventsFailures', '{{count}} failures', { count: failures })
        : t('pelago.digest.metricEventsClean', '0 failures'),
    metricRules: t('pelago.digest.metricRules', 'Active Rules'),
    metricRulesDelta: (broken) =>
      broken > 0
        ? t('pelago.digest.metricRulesBroken', '{{count}} circuit-broken', { count: broken })
        : t('pelago.digest.metricRulesHealthy', 'Healthy'),
    metricFinopsCalls: t('pelago.digest.metricFinopsCalls', 'Model Calls'),
    finopsMeasuredLabel: t('pelago.digest.finopsMeasured', 'Measured'),
    finopsEstimatedLabel: t('pelago.digest.finopsEstimated', 'Estimated'),
    finopsQuotaLabel: t('pelago.digest.finopsQuota', 'Quota units'),
    finopsFailoversLabel: t('pelago.digest.finopsFailovers', 'Failovers'),
    tierLabel: {
      economy: t('ztc.modelRegistry.tier.economy', 'Economy'),
      balanced: t('ztc.modelRegistry.tier.balanced', 'Balanced'),
      frontier: t('ztc.modelRegistry.tier.frontier', 'Frontier')
    },
    failuresTableTitle: t('pelago.digest.failuresTableTitle', 'Top Recent Anomalies'),
    colEventType: t('pelago.digest.colEventType', 'Event'),
    colSubject: t('pelago.digest.colSubject', 'Subject'),
    colTime: t('pelago.digest.colTime', 'Time (UTC)'),
    chiefPromptLead: t(
      'pelago.digest.chiefPromptLead',
      'Please review this real operating digest and highlight concrete next actions:'
    )
  }
}

export async function generatePelagoOperatingDigestCard({
  period,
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
  pinned?: boolean
  preserveSpan?: boolean
  bots: readonly Bot[]
  delegations: readonly PelagoDelegationRecord[]
  pendingProposalCount: number
  rules: readonly ZtcEventRule[]
  target: ZtcCardsRuntimeTarget
  t: Translate
}): Promise<PelagoOperatingDigestResult> {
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
    labels: buildLocalizedDigestLabels(t)
  })
  await upsertZtcCard(result.cardPayload, target)
  return result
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
        'Compile the past 7 days of team delivery, incident patterns, and model FinOps trends.'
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
