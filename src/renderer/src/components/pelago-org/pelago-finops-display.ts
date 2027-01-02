// Shared transparent FinOps spend & routing-label formatters (a sum says how much of it is estimated).
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import { formatFinopsUsd } from './use-pelago-finops-preview'

export type FinopsTranslateFn = (
  key: string,
  fallback: string,
  params?: Record<string, string | number>
) => string

export type TransparentFinopsBadge = {
  kind: 'measured' | 'estimated' | 'unmetered' | 'free' | 'escalated'
  text: string
}

export type TransparentFinopsHeadline = {
  primaryValue: string
  primaryBasisLabel: string
  primaryKind: 'measured' | 'estimated' | 'unmetered' | 'free'
  secondaryBadges: TransparentFinopsBadge[]
  compactLine: string
}

export function formatTransparentFinopsHeadline(
  finops: PelagoModelFinopsSummary,
  t: FinopsTranslateFn
): TransparentFinopsHeadline {
  const measured = finops.measuredCostUsd
  const estimated = finops.estimatedCostUsd
  const unmeteredCalls = finops.unmeteredCalls ?? 0
  const localFreeCalls = finops.localFreeCalls ?? 0
  const escalationCalls = finops.escalationCalls ?? 0
  const secondaryBadges: TransparentFinopsBadge[] = []

  let primaryValue = formatFinopsUsd(0)
  let primaryBasisLabel = t('pelago.finops.basis.measured', 'Actual cost')
  let primaryKind: TransparentFinopsHeadline['primaryKind'] = 'measured'

  if (measured > 0) {
    // The same sum as on Home, which adds both up.
    primaryValue = formatFinopsUsd(measured + estimated)
    primaryBasisLabel =
      estimated > 0
        ? t('pelago.finops.basis.partlyEstimated', 'in all, {{usd}} of it estimated', {
            usd: formatFinopsUsd(estimated)
          })
        : t('pelago.finops.basis.measured', 'Actual cost')
    primaryKind = 'measured'
    if (unmeteredCalls > 0) {
      secondaryBadges.push({
        kind: 'unmetered',
        text: t('pelago.finops.basis.unmeteredCount', '{{count}} subscription calls', {
          count: unmeteredCalls
        })
      })
    }
    if (localFreeCalls > 0) {
      secondaryBadges.push({
        kind: 'free',
        text: t('pelago.finops.basis.localFreeCount', '{{count}} free local calls', {
          count: localFreeCalls
        })
      })
    }
  } else if (estimated > 0) {
    primaryValue = `~${formatFinopsUsd(estimated)}`
    primaryBasisLabel = t('pelago.finops.basis.estimatedApi', 'Estimated')
    primaryKind = 'estimated'
    if (unmeteredCalls > 0) {
      secondaryBadges.push({
        kind: 'unmetered',
        text: t('pelago.finops.basis.unmeteredCount', '{{count}} subscription calls', {
          count: unmeteredCalls
        })
      })
    }
    if (localFreeCalls > 0) {
      secondaryBadges.push({
        kind: 'free',
        text: t('pelago.finops.basis.localFreeCount', '{{count}} free local calls', {
          count: localFreeCalls
        })
      })
    }
  } else if (unmeteredCalls > 0) {
    primaryValue = t('pelago.finops.basis.unmeteredHeadline', '{{count}} subscription calls', {
      count: unmeteredCalls
    })
    primaryBasisLabel = t('pelago.finops.basis.unmeteredSub', 'Included in subscription · no extra fee')
    primaryKind = 'unmetered'
    if (localFreeCalls > 0) {
      secondaryBadges.push({
        kind: 'free',
        text: t('pelago.finops.basis.localFreeCount', '{{count}} free local calls', {
          count: localFreeCalls
        })
      })
    }
  } else if (finops.totalCalls > 0 && localFreeCalls > 0) {
    primaryValue = '$0.00'
    primaryBasisLabel = t('pelago.finops.basis.free', 'Local / Free')
    primaryKind = 'free'
  } else if (finops.totalQuotaUnits > 0) {
    primaryValue =
      finops.totalQuotaUnits < 0.05
        ? '<0.1×'
        : `${Number(finops.totalQuotaUnits.toFixed(1))}×`
    primaryBasisLabel = t('pelago.finops.basis.quotaOnly', 'Subscription usage')
    primaryKind = 'unmetered'
  }

  if (escalationCalls > 0) {
    secondaryBadges.push({
      kind: 'escalated',
      text: t('pelago.finops.basis.escalatedCount', '{{count}} switched to stronger model', {
        count: escalationCalls
      })
    })
  }

  const compactParts: string[] = []
  if (measured > 0 && estimated > 0) {
    compactParts.push(
      `${formatFinopsUsd(measured + estimated)} (${t('pelago.finops.basis.partlyEstimatedShort', '{{usd}} est.', { usd: formatFinopsUsd(estimated) })})`
    )
  } else if (measured > 0) {
    compactParts.push(
      `${formatFinopsUsd(measured)} ${t('pelago.finops.basis.measuredShort', 'actual')}`
    )
  } else if (estimated > 0) {
    compactParts.push(
      `~${formatFinopsUsd(estimated)} ${t('pelago.finops.basis.estimatedShort', 'est.')}`
    )
  }
  if (unmeteredCalls > 0) {
    compactParts.push(
      t('pelago.finops.basis.unmeteredShort', '{{count}} subscription', { count: unmeteredCalls })
    )
  }
  if (compactParts.length === 0) {
    compactParts.push(
      localFreeCalls > 0
        ? `$0.00 (${t('pelago.finops.basis.localFree', 'Local / Free')})`
        : formatFinopsUsd(0)
    )
  }

  return {
    primaryValue,
    primaryBasisLabel,
    primaryKind,
    secondaryBadges,
    compactLine: compactParts.join(' · ')
  }
}

export type HonestFinopsSavingsDisplay = {
  kind: 'saved' | 'single_model' | 'all_frontier' | 'unmetered' | 'none'
  pct: number
  usd: number
  /** Compact pill label suitable for Bento / Rail / Dock badges. */
  compactBadge: string | null
  /** Concise single-line value for compact StatCard KPI tiles without ugly truncation. */
  statCardValue: string
  /** Dynamic KPI header title matching the actual savings basis. */
  kpiHeaderLabel: string
  /** Full honest label for KPI cards in Model Routing Center & Stats. */
  kpiValue: string
  kpiCaption: string | null
  tooltip: string | null
}

/** Honest savings formatter: shows real savings vs configured higher tier, or explicitly states single-model direct mode. */
export function formatHonestFinopsSavings(
  finops: PelagoModelFinopsSummary,
  t: FinopsTranslateFn
): HonestFinopsSavingsDisplay {
  const pct =
    Number.isFinite(finops.estimatedSavingsPercent) && finops.estimatedSavingsPercent > 0
      ? Math.round(finops.estimatedSavingsPercent)
      : 0
  const usd = Number.isFinite(finops.estimatedSavingsUsd) ? finops.estimatedSavingsUsd : 0
  const basis = finops.savingsBasis
  const hasPaidSpend = finops.measuredCostUsd > 0 || finops.estimatedCostUsd > 0
  const inferredUnmetered = !basis && finops.totalCalls > 0 && !hasPaidSpend && pct === 0
  const inferredSingleModel =
    !basis &&
    finops.totalCalls > 0 &&
    hasPaidSpend &&
    pct === 0 &&
    (finops.distinctModelsUsed ?? finops.byModel?.length ?? 0) <= 1 &&
    (finops.activeTierCount ?? finops.byTier.filter((b) => b.calls > 0).length) <= 1

  if (basis === 'single_model_direct' || inferredSingleModel) {
    const compact = t('pelago.finops.savings.singleModelBadge', 'Single tier only')
    return {
      kind: 'single_model',
      pct: 0,
      usd: 0,
      compactBadge: compact,
      statCardValue: compact,
      kpiHeaderLabel: t('pelago.finops.savings.kpiHeaderRouting', 'Tier Savings'),
      kpiValue: t('pelago.finops.savings.singleModelFull', 'Single-model direct (no tier split)'),
      kpiCaption: t(
        'pelago.finops.savings.singleModelHint',
        'Add a second tier in Model Routing Center to enable multi-tier cost savings.'
      ),
      tooltip: t(
        'pelago.finops.savings.singleModelTooltip',
        'Single-model direct (multi-tier routing inactive). Configure at least two tiers to measure real savings.'
      )
    }
  }
  if (basis === 'unmetered_or_local_only' || inferredUnmetered) {
    const label = t('pelago.finops.savings.unmeteredOnly', 'Nothing to compare yet')
    return {
      kind: 'unmetered',
      pct: 0,
      usd: 0,
      compactBadge: null,
      statCardValue: label,
      kpiHeaderLabel: t('pelago.finops.savings.kpiHeaderRouting', 'Tier Savings'),
      kpiValue: label,
      kpiCaption: null,
      tooltip: null
    }
  }
  if (pct > 0) {
    const baseline = finops.savingsBaselineLabel
    const kpiValue = usd > 0 ? `${pct}% (${formatFinopsUsd(usd)})` : `${pct}%`
    return {
      kind: 'saved',
      pct,
      usd,
      compactBadge: t('ztc.home.bento.savedBadge', '~{{pct}}% saved', { pct }),
      statCardValue: kpiValue,
      kpiHeaderLabel: baseline
        ? t('pelago.finops.savings.kpiHeaderBaseline', 'vs Baseline Model')
        : t('pelago.finops.savings.kpiHeaderRouting', 'Tier Savings'),
      kpiValue,
      kpiCaption: baseline
        ? t('pelago.finops.savings.vsConfiguredModel', 'vs {{model}}', { model: baseline })
        : null,
      tooltip: baseline
        ? t('pelago.finops.savings.vsConfiguredTooltip', 'Estimated savings vs configured {{model}}', {
            model: baseline
          })
        : null
    }
  }
  if (basis === 'all_frontier') {
    return {
      kind: 'all_frontier',
      pct: 0,
      usd: 0,
      compactBadge: null,
      statCardValue: '0%',
      kpiHeaderLabel: t('pelago.finops.savings.kpiHeaderRouting', 'Tier Savings'),
      kpiValue: '0%',
      kpiCaption: t('pelago.finops.savings.allFrontier', 'All calls on Frontier tier'),
      tooltip: null
    }
  }
  return {
    kind: 'none',
    pct: 0,
    usd: 0,
    compactBadge: null,
    statCardValue: '0%',
    kpiHeaderLabel: t('pelago.finops.savings.kpiHeaderRouting', 'Tier Savings'),
    kpiValue: '0%',
    kpiCaption: null,
    tooltip: null
  }
}

export function formatFinopsTaskKindLabel(taskKind: string, t: FinopsTranslateFn): string {
  switch (taskKind) {
    case 'report_upward': return t('pelago.finops.taskKind.reportUpward', 'Upward Report')
    case 'group_triage': return t('pelago.finops.taskKind.groupTriage', 'Group Triage')
    case 'delegation_code': return t('pelago.finops.taskKind.delegationCode', 'Coding Delegation')
    case 'delegation_general': return t('pelago.finops.taskKind.delegationGeneral', 'General Delegation')
    case 'direct_chat': return t('pelago.finops.taskKind.directChat', 'Direct Chat')
    case 'look_around': return t('pelago.finops.taskKind.lookAround', 'Background Check-in')
    case 'tidy_up': return t('pelago.finops.taskKind.tidyUp', 'Memory Tidy-up')
    case 'vision_probe': return t('pelago.finops.taskKind.visionProbe', 'Image capability check')
    default: return taskKind
  }
}

export function formatFinopsRoutingSourceLabel(source: string, t: FinopsTranslateFn): string {
  switch (source) {
    case 'auto-route': return t('pelago.finops.source.autoRoute', 'Auto-routed')
    case 'escalation': return t('pelago.finops.source.escalation', 'Auto-escalated')
    case 'failover': return t('pelago.finops.source.failover', 'Quota failover')
    case 'policy': return t('pelago.finops.source.policy', 'Policy rule')
    case 'bot-self': return t('pelago.finops.source.botSelf', 'Employee choice')
    case 'user': return t('pelago.finops.source.user', 'Manual / explicit')
    case 'pelago-direct': return t('pelago.finops.source.directChat', 'Direct chat')
    case 'pelago-direct-naming': return t('pelago.finops.source.sessionNaming', 'Session naming')
    case 'avatar-generation': return t('pelago.finops.source.avatarGen', 'Avatar generation')
    case 'pelago-vision-probe': return t('pelago.finops.source.visionProbe', 'Image capability check')
    default: return source
  }
}
