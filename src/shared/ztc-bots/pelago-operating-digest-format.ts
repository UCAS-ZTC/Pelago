// Localized label defaults and deterministic Zod-bounded block/markdown formatters for Pelago operating digests.
import { sliceAtCodeUnitLimit } from '../text/surrogate-safe-text-slice'
import type {
  ZtcCardBlock,
  ZtcMetricItem,
  ZtcProgressItem,
  ZtcTableRow
} from '../ztc-cards/ztc-card-types'
import type { ZtcEventEnvelope } from '../ztc-events/ztc-event-types'
import type { PelagoModelFinopsSummary } from './pelago-model-finops-types'
import type { PelagoRoutableTier } from './pelago-model-registry-schema'

export type PelagoDigestLabels = {
  dailyTitle: string
  weeklyTitle: string
  dailyWindow: string
  weeklyWindow: string
  subtitlePrefix: string
  emptyWindowNote: string
  eventsTruncatedNote: (limit: number) => string
  metricTeam: string
  metricTeamDelta: (paused: number) => string
  metricDelegations: string
  metricDelegationsDelta: (active: number, stalled: number) => string
  metricDelegationsFailed: (failed: number) => string
  metricApprovals: string
  metricApprovalsDelta: (pending: number) => string
  metricEvents: string
  metricEventsDelta: (failures: number) => string
  metricRules: string
  metricRulesDelta: (broken: number) => string
  metricFinopsCalls: string
  finopsMeasuredLabel: string
  finopsEstimatedLabel: string
  finopsUnmeteredLabel?: string
  finopsQuotaLabel: string
  finopsFailoversLabel: string
  tierLabel: Record<PelagoRoutableTier, string>
  failuresTableTitle: string
  colEventType: string
  colSubject: string
  colTime: string
  chiefPromptLead: string
}

export const DEFAULT_PELAGO_DIGEST_LABELS: PelagoDigestLabels = {
  dailyTitle: 'Morning Operating Digest',
  weeklyTitle: 'Weekly Operating Review',
  dailyWindow: 'Last 24h',
  weeklyWindow: 'Last 7d',
  subtitlePrefix: 'Snapshot',
  emptyWindowNote:
    'No operating activity was recorded in this window. Metrics stay at zero until real delegations, events, or model calls occur.',
  eventsTruncatedNote: (limit) =>
    `Note: inspected the latest ${limit} host events; older events in this window are not included.`,
  metricTeam: 'Active Employees',
  metricTeamDelta: (paused) => (paused > 0 ? `${paused} paused` : 'All ready'),
  metricDelegations: 'Delegations Done',
  metricDelegationsDelta: (active, stalled) =>
    stalled > 0 ? `${active} active · ${stalled} stalled` : `${active} active`,
  metricDelegationsFailed: (failed) => `${failed} failed`,
  metricApprovals: 'Pending Approvals',
  metricApprovalsDelta: (pending) => (pending > 0 ? 'Needs founder' : 'Clear'),
  metricEvents: 'Events Logged',
  metricEventsDelta: (failures) => (failures > 0 ? `${failures} failures` : '0 failures'),
  metricRules: 'Active Rules',
  metricRulesDelta: (broken) => (broken > 0 ? `${broken} circuit-broken` : 'Healthy'),
  metricFinopsCalls: 'Model Calls',
  finopsMeasuredLabel: 'Measured',
  finopsEstimatedLabel: 'Estimated',
  finopsUnmeteredLabel: 'Native unmetered',
  finopsQuotaLabel: 'Quota units',
  finopsFailoversLabel: 'Failovers',
  tierLabel: { economy: 'Economy', balanced: 'Balanced', frontier: 'Frontier' },
  failuresTableTitle: 'Top Recent Anomalies',
  colEventType: 'Event',
  colSubject: 'Subject',
  colTime: 'Time (UTC)',
  chiefPromptLead: 'Please review this real operating digest and highlight concrete next actions:'
}

export function clipNonEmpty(value: string, max: number, fallback: string): string {
  const trimmed = sliceAtCodeUnitLimit(value.trim(), max).trim()
  return trimmed.length > 0 ? trimmed : sliceAtCodeUnitLimit(fallback, max)
}

export function formatDigestUtcStamp(ms: number): string {
  const iso = new Date(ms).toISOString()
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`
}

function formatDigestUsd(value: number): string {
  return value <= 0 ? '$0.00' : value < 0.01 ? `$${value.toFixed(4)}` : `$${value.toFixed(2)}`
}

export function formatDigestFinopsCostLine(
  finops: PelagoModelFinopsSummary,
  labels: PelagoDigestLabels
): string {
  const parts: string[] = []
  if (finops.measuredCostUsd > 0) {
    parts.push(`${labels.finopsMeasuredLabel}: ${formatDigestUsd(finops.measuredCostUsd)}`)
  }
  if (finops.estimatedCostUsd > 0) {
    parts.push(`${labels.finopsEstimatedLabel}: ~${formatDigestUsd(finops.estimatedCostUsd)}`)
  }
  if ((finops.unmeteredCalls ?? 0) > 0) {
    parts.push(
      `${labels.finopsUnmeteredLabel ?? 'Native unmetered'}: ${finops.unmeteredCalls ?? 0}`
    )
  }
  if (finops.totalQuotaUnits > 0) {
    parts.push(`${labels.finopsQuotaLabel}: ${finops.totalQuotaUnits}`)
  }
  if (finops.failoverCalls > 0) {
    parts.push(`${labels.finopsFailoversLabel}: ${finops.failoverCalls}`)
  }
  return sliceAtCodeUnitLimit(parts.join(' · '), 60_000)
}

export function buildDigestTierProgressItems(
  finops: PelagoModelFinopsSummary,
  labels: PelagoDigestLabels
): ZtcProgressItem[] {
  const total = finops.totalCalls
  if (total <= 0) {
    return []
  }
  return finops.byTier
    .filter((bucket) => bucket.calls > 0)
    .map((bucket) => {
      const pct = Math.round((bucket.calls / total) * 100)
      const rawLabel =
        bucket.tier === 'economy' || bucket.tier === 'balanced' || bucket.tier === 'frontier'
          ? labels.tierLabel[bucket.tier]
          : String(bucket.tier)
      return {
        label: clipNonEmpty(rawLabel, 100, String(bucket.tier)),
        value: bucket.calls,
        max: total,
        detail: sliceAtCodeUnitLimit(`${bucket.calls} (${pct}%)`, 160),
        status: bucket.tier === 'frontier' && pct >= 70 ? 'warn' : 'info'
      }
    })
}

export function buildDigestFailureRows(
  failures: readonly Pick<ZtcEventEnvelope, 'eventId' | 'type' | 'occurredAt' | 'subject'>[]
): ZtcTableRow[] {
  return failures.slice(0, 3).map((ev, idx) => ({
    id: clipNonEmpty(ev.eventId, 80, `anomaly-${idx + 1}`),
    cells: {
      type: sliceAtCodeUnitLimit(ev.type, 80),
      subject: ev.subject?.trim() ? sliceAtCodeUnitLimit(ev.subject.trim(), 80) : '—',
      time: formatDigestUtcStamp(ev.occurredAt).slice(11, 16)
    },
    badge: { column: 'type', tone: ev.type.endsWith('.failed') ? 'error' : 'warn' }
  }))
}

export type PelagoDigestRenderParams = {
  hasActivity: boolean
  eventsTruncated: boolean
  eventFetchLimit: number
  activeBots: number
  totalBots: number
  pausedBots: number
  completedDelegations: number
  failedDelegations: number
  activeDelegations: number
  stalledDelegations: number
  pendingProposals: number
  totalEvents: number
  failures: readonly Pick<ZtcEventEnvelope, 'eventId' | 'type' | 'occurredAt' | 'subject'>[]
  totalRules: number
  activeRules: number
  circuitBrokenRules: number
  finops: PelagoModelFinopsSummary | null
  costLine: string
  aiNarrative?: string | null
  fallbackNote?: string | null
  labels: PelagoDigestLabels
}

export function buildDigestCardBlocks(params: PelagoDigestRenderParams): ZtcCardBlock[] {
  const { labels } = params
  const eventsValue = params.eventsTruncated ? `${params.totalEvents}+` : String(params.totalEvents)
  const items: ZtcMetricItem[] = [
    {
      label: clipNonEmpty(labels.metricTeam, 80, 'Active Employees'),
      value: `${params.activeBots}/${params.totalBots}`,
      delta: sliceAtCodeUnitLimit(labels.metricTeamDelta(params.pausedBots), 40),
      trend: 'flat'
    },
    {
      label: clipNonEmpty(labels.metricDelegations, 80, 'Delegations Done'),
      value: String(params.completedDelegations),
      delta: sliceAtCodeUnitLimit(
        labels.metricDelegationsDelta(params.activeDelegations, params.stalledDelegations),
        40
      ),
      trend: params.failedDelegations > 0 || params.stalledDelegations > 0 ? 'down' : 'flat'
    },
    {
      label: clipNonEmpty(labels.metricApprovals, 80, 'Pending Approvals'),
      value: String(params.pendingProposals),
      delta: sliceAtCodeUnitLimit(labels.metricApprovalsDelta(params.pendingProposals), 40),
      trend: params.pendingProposals > 0 ? 'up' : 'flat'
    },
    {
      label: clipNonEmpty(labels.metricEvents, 80, 'Events Logged'),
      value: eventsValue,
      delta: sliceAtCodeUnitLimit(labels.metricEventsDelta(params.failures.length), 40),
      trend: params.failures.length > 0 ? 'down' : 'flat'
    }
  ]
  if (params.totalRules > 0 || params.circuitBrokenRules > 0) {
    items.push({
      label: clipNonEmpty(labels.metricRules, 80, 'Active Rules'),
      value: String(params.activeRules),
      delta: sliceAtCodeUnitLimit(labels.metricRulesDelta(params.circuitBrokenRules), 40),
      trend: params.circuitBrokenRules > 0 ? 'down' : 'flat'
    })
  }
  if (params.finops && params.finops.totalCalls > 0) {
    const shortDelta =
      params.finops.failoverCalls > 0
        ? `${labels.finopsFailoversLabel}: ${params.finops.failoverCalls}`
        : params.finops.measuredCostUsd > 0
          ? `${labels.finopsMeasuredLabel}: ${formatDigestUsd(params.finops.measuredCostUsd)}`
          : params.finops.estimatedCostUsd > 0
            ? `${labels.finopsEstimatedLabel}: ${formatDigestUsd(params.finops.estimatedCostUsd)}`
            : params.finops.totalQuotaUnits > 0
              ? `${labels.finopsQuotaLabel}: ${params.finops.totalQuotaUnits}`
              : ''
    items.push({
      label: clipNonEmpty(labels.metricFinopsCalls, 80, 'Model Calls'),
      value: String(params.finops.totalCalls),
      ...(shortDelta ? { delta: sliceAtCodeUnitLimit(shortDelta, 40) } : {}),
      trend: params.finops.failoverCalls > 0 ? 'down' : 'flat'
    })
  }
  const blocks: ZtcCardBlock[] = [{ type: 'metrics', id: 'digest-kpis', items }]
  if (params.aiNarrative?.trim()) {
    blocks.push({ type: 'markdown', id: 'digest-ai-summary', content: sliceAtCodeUnitLimit(params.aiNarrative.trim(), 60_000) })
  } else if (!params.hasActivity) {
    blocks.push({ type: 'markdown', id: 'digest-empty', content: sliceAtCodeUnitLimit(labels.emptyWindowNote, 60_000) })
  }
  if (params.fallbackNote?.trim()) {
    blocks.push({ type: 'markdown', id: 'digest-ai-fallback', content: sliceAtCodeUnitLimit(params.fallbackNote.trim(), 1_000) })
  }
  if (params.eventsTruncated) {
    blocks.push({ type: 'markdown', id: 'digest-truncated', content: sliceAtCodeUnitLimit(labels.eventsTruncatedNote(params.eventFetchLimit), 60_000) })
  }
  if (params.finops && params.finops.totalCalls > 0) {
    const tierItems = buildDigestTierProgressItems(params.finops, labels)
    if (tierItems.length > 0) { blocks.push({ type: 'progress', id: 'digest-tiers', items: tierItems }) }
    if (params.costLine) { blocks.push({ type: 'markdown', id: 'digest-finops-note', content: params.costLine }) }
  }
  if (params.failures.length > 0) {
    blocks.push({
      type: 'table',
      id: 'digest-failures',
      title: sliceAtCodeUnitLimit(labels.failuresTableTitle, 120),
      columns: [
        { key: 'type', label: clipNonEmpty(labels.colEventType, 80, 'Event') },
        { key: 'subject', label: clipNonEmpty(labels.colSubject, 80, 'Subject') },
        { key: 'time', label: clipNonEmpty(labels.colTime, 80, 'Time'), align: 'right' }
      ],
      rows: buildDigestFailureRows(params.failures)
    })
  }
  return blocks
}

export function formatDigestSummaryMarkdown(
  params: PelagoDigestRenderParams & { title: string; windowLabel: string }
): string {
  const { labels } = params
  const eventsValue = params.eventsTruncated ? `${params.totalEvents}+` : String(params.totalEvents)
  const lines = [
    labels.chiefPromptLead,
    '',
    `## ${params.title} (${params.windowLabel})`,
    `- ${labels.metricTeam}: ${params.activeBots}/${params.totalBots} (${labels.metricTeamDelta(params.pausedBots)})`,
    `- ${labels.metricDelegations}: ${params.completedDelegations} (${labels.metricDelegationsDelta(params.activeDelegations, params.stalledDelegations)}, ${labels.metricDelegationsFailed(params.failedDelegations)})`,
    `- ${labels.metricApprovals}: ${params.pendingProposals}`,
    `- ${labels.metricEvents}: ${eventsValue} (${labels.metricEventsDelta(params.failures.length)})`,
    `- ${labels.metricRules}: ${params.activeRules} (${labels.metricRulesDelta(params.circuitBrokenRules)})`
  ]
  if (params.finops && params.finops.totalCalls > 0) {
    lines.push(
      params.costLine
        ? `- ${labels.metricFinopsCalls}: ${params.finops.totalCalls} (${params.costLine})`
        : `- ${labels.metricFinopsCalls}: ${params.finops.totalCalls}`
    )
  }
  if (params.eventsTruncated) {
    lines.push('', labels.eventsTruncatedNote(params.eventFetchLimit))
  }
  if (!params.hasActivity) {
    lines.push('', labels.emptyWindowNote)
  } else if (params.failures.length > 0) {
    lines.push('', `### ${labels.failuresTableTitle}`)
    for (const ev of params.failures.slice(0, 3)) {
      lines.push(
        `- [${ev.type}] ${ev.subject?.trim() || '—'} (${formatDigestUtcStamp(ev.occurredAt)})`
      )
    }
  }
  return lines.join('\n')
}
