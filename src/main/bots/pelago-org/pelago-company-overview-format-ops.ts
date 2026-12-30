// Plain-language renderers for Company Tools, Models, and Spend sections (plus re-exports).
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoDigestLocale } from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import {
  COMPANY_OVERVIEW_COPY,
  fillOverviewCopy,
  pickOverviewPlural,
  type CompanyOverviewCopy
} from './pelago-company-overview-copy'
import {
  clipOverviewText,
  type RenderedOverviewSection
} from './pelago-company-overview-format-sections'
import type {
  CompanyOverviewSnapshot,
  OverviewModelTierCount
} from './pelago-company-overview-types'

export { renderEmployees, renderRestartCheck } from './pelago-company-overview-format-people'

const usd = (v: number): string => `$${Math.max(0, v).toFixed(2)}`

function tierLabel(tier: PelagoRoutableTier, copy: CompanyOverviewCopy['models']): string {
  if (tier === 'economy') { return copy.tierEconomy }
  if (tier === 'balanced') { return copy.tierBalanced }
  return copy.tierFrontier
}

function formatHealthyTier(t: OverviewModelTierCount, copy: CompanyOverviewCopy['models']): string {
  const tier = tierLabel(t.tier, copy)
  return t.total === 0
    ? fillOverviewCopy(copy.tierNoModels, { tier })
    : fillOverviewCopy(copy.tierHealthy, { tier, healthy: t.healthy })
}

function formatTierHealth(t: OverviewModelTierCount, copy: CompanyOverviewCopy['models']): string {
  const tier = tierLabel(t.tier, copy)
  return t.total === 0
    ? fillOverviewCopy(copy.tierNoModels, { tier })
    : fillOverviewCopy(copy.tierHealth, { tier, healthy: t.healthy, unhealthy: t.unhealthy })
}

export function renderCompanyTools(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  itemTextMax: number,
  locale: PelagoDigestLocale = snapshot.locale ?? 'en'
): RenderedOverviewSection {
  const { companyTools } = snapshot
  const root = COMPANY_OVERVIEW_COPY[locale]
  const copy = root.tools
  const sep = root.format.listSep
  const unread = companyTools.unreadLabels ?? []
  if (companyTools.allUnread) {
    return {
      label: copy.label,
      command: 'pelago bot vault list',
      itemCount: 1,
      hasUnread: true,
      text: copy.allUnread
    }
  }
  if (companyTools.total === 0) {
    if (unread.length > 0) {
      return {
        label: copy.label,
        command: 'pelago bot vault list',
        itemCount: 1,
        hasUnread: true,
        text: fillOverviewCopy(copy.noneWithUnread, { unread: unread.join(sep) })
      }
    }
    return {
      label: copy.label,
      command: 'pelago bot vault list',
      itemCount: 0,
      hasUnread: false,
      text: copy.normal
    }
  }
  const shown = companyTools.items.slice(0, maxItems)
  const heading =
    unread.length > 0
      ? fillOverviewCopy(
          pickOverviewPlural(companyTools.total, copy.headingWithUnreadOne, copy.headingWithUnreadOther),
          { unread: unread.join(sep), count: companyTools.total }
        )
      : fillOverviewCopy(pickOverviewPlural(companyTools.total, copy.headingOne, copy.headingOther), {
          count: companyTools.total
        })
  const lines = [
    heading,
    ...shown.map((tool) =>
      fillOverviewCopy(copy.itemLine, {
        name: clipOverviewText(tool.name, 36),
        reason: clipOverviewText(tool.reason, itemTextMax),
        id: tool.id
      })
    )
  ]
  const remaining = companyTools.total - shown.length
  if (remaining > 0) {
    lines.push(
      fillOverviewCopy(pickOverviewPlural(remaining, copy.moreOne, copy.moreOther), { count: remaining })
    )
  }
  return {
    label: copy.label,
    command: 'pelago bot vault list',
    itemCount: companyTools.total,
    hasUnread: unread.length > 0,
    text: lines.join('\n')
  }
}

export function renderModels(
  snapshot: CompanyOverviewSnapshot,
  maxItems: number,
  locale: PelagoDigestLocale = snapshot.locale ?? 'en'
): RenderedOverviewSection {
  const { models } = snapshot
  const root = COMPANY_OVERVIEW_COPY[locale]
  const copy = root.models
  const sep = root.format.listSep
  if (models.allUnread) {
    return {
      label: copy.label,
      command: 'pelago bot model catalog --all',
      itemCount: 1,
      hasUnread: true,
      text: copy.allUnread
    }
  }
  const tierList = [models.tiers.economy, models.tiers.balanced, models.tiers.frontier]
  if (models.totalUnhealthy === 0 && models.unusableTotal === 0) {
    const text =
      models.totalHealthy === 0
        ? fillOverviewCopy(copy.noneConfigured, {
            tiers: tierList
              .map((t) => fillOverviewCopy(copy.tierNoModels, { tier: tierLabel(t.tier, copy) }))
              .join(copy.tierSep)
          })
        : fillOverviewCopy(copy.normal, {
            tiers: tierList.map((t) => formatHealthyTier(t, copy)).join(sep)
          })
    return {
      label: copy.label,
      command: 'pelago bot model catalog --all',
      itemCount: 0,
      hasUnread: false,
      text
    }
  }
  const shown = models.unusable.slice(0, maxItems)
  const lines = [
    fillOverviewCopy(copy.heading, {
      tiers: tierList.map((t) => formatTierHealth(t, copy)).join(copy.tierSep)
    }),
    ...shown.map((m) =>
      fillOverviewCopy(copy.unusableLine, {
        label: clipOverviewText(m.label, 36),
        reason: m.reason,
        key: clipOverviewText(m.key, 56)
      })
    )
  ]
  const remaining = models.unusableTotal - shown.length
  if (remaining > 0) {
    lines.push(
      fillOverviewCopy(pickOverviewPlural(remaining, copy.moreOne, copy.moreOther), { count: remaining })
    )
  }
  return {
    label: copy.label,
    command: 'pelago bot model catalog --all',
    itemCount: Math.max(1, models.unusableTotal),
    hasUnread: false,
    text: lines.join('\n')
  }
}

export function renderSpend(
  snapshot: CompanyOverviewSnapshot,
  locale: PelagoDigestLocale = snapshot.locale ?? 'en'
): RenderedOverviewSection {
  const { spend } = snapshot
  const copy = COMPANY_OVERVIEW_COPY[locale].spend
  if (spend.allUnread) {
    return {
      label: copy.label,
      command: 'pelago bot model catalog',
      itemCount: 1,
      hasUnread: true,
      text: copy.allUnread
    }
  }
  const hasUnread = Boolean(spend.todayUnread || spend.yesterdayUnread || spend.budgetUnreadLabel)
  const usage =
    spend.todayUnread && spend.yesterdayUnread
      ? copy.usageBothUnread
      : spend.yesterdayUnread
        ? fillOverviewCopy(copy.usageYesterdayUnread, { today: usd(spend.todayUsd) })
        : fillOverviewCopy(copy.usageBoth, {
            today: usd(spend.todayUsd),
            yesterday: usd(spend.yesterdayUsd)
          })
  const budgetParts = spend.budgets.map((item) =>
    fillOverviewCopy(copy.budgetItem, {
      scope: item.scopeLabel,
      period: item.period === 'daily' ? copy.periodDaily : copy.periodWeekly,
      remaining: usd(item.remainingUsd),
      limit: usd(item.limitUsd),
      reached: item.reached ? copy.limitReachedTag : ''
    })
  )
  const budget = spend.budgetUnreadLabel
    ? fillOverviewCopy(copy.budgetUnread, { label: spend.budgetUnreadLabel })
    : budgetParts.length > 0
      ? budgetParts.join(copy.budgetSep)
      : copy.noBudget
  return {
    label: copy.label,
    command: 'pelago bot model catalog',
    itemCount: 1,
    hasUnread,
    text: fillOverviewCopy(copy.line, { usage, budget })
  }
}
