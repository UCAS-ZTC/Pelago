// Localized desktop operating digest labels helper for Pelago Home Briefing.
import type { Translate } from '@/i18n/use-translate'
import type { PelagoDigestLabels } from '../../../../shared/ztc-bots/pelago-operating-digest'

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
    finopsUnmeteredLabel: t('pelago.digest.finopsUnmetered', 'Native unmetered'),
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
