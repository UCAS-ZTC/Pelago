// Pure view-model builder and urgency sorting for Pelago's Company Mode sidebar model quota card.
import type { Translate } from '@/i18n/use-translate'
import { validResetAt } from '@/components/status-bar/usage/usage-reset-caption'
import { getUsageRosterRowState } from '@/components/status-bar/usage/usage-roster-row-state'
import { isCodexUsageSignInRequired } from '../../../shared/agent-accounts/codex/codex-auth-errors'
import { formatCreditCount } from '../../../shared/agent-usage/display/credit-count-format'
import { formatCurrencyAmount } from '../../../shared/agent-usage/display/currency-format'
import { formatPrepaidBalanceSummary } from '../../../shared/agent-usage/display/prepaid-balance-format'
import {
  clampUsedPercent,
  getDisplayedUsagePercentage,
  type UsagePercentageDisplay
} from '../../../shared/agent-usage/display/usage-percentage-display'
import { getProviderDisplayName } from '../../../shared/agent-usage/display/usage-provider-windows'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { formatRateLimitUserFacingError } from '../../../shared/agent-usage/status-copy/rate-limit-user-facing-error'
import {
  getProviderUsageErrorMessage,
  isUsageStatusNotice
} from '../../../shared/agent-usage/status-copy/usage-error-copy'
import {
  formatPelagoQuotaResetTime,
  selectPelagoQuotaWindow,
  type PelagoQuotaResetText
} from './pelago-quota-card-window'

export { formatPelagoQuotaResetTime, selectPelagoQuotaWindow, type PelagoQuotaResetText }

/** Remaining percentage threshold below which a service is marked running low (>0 and <20). */
export const PELAGO_QUOTA_LOW_REMAINING_PERCENT = 20

const MAX_INLINE_ERROR_CHARS = 48

export type PelagoQuotaRowKind =
  | 'normal'
  | 'low'
  | 'exhausted'
  | 'loading'
  | 'error'
  | 'sign-in'
  | 'payg'

export type PelagoQuotaHeadingKind = 'empty' | 'payg' | 'remaining' | 'used'

export type PelagoQuotaRowModel = {
  provider: ProviderRateLimits['provider']
  name: string
  kind: PelagoQuotaRowKind
  remainingPercent: number | null
  displayedPercent: number | null
  barPercent: number | null
  windowLabel: string | null
  resetShort: string | null
  resetTitle: string | null
  resetAt: number | null
  statusText: string | null
  balanceText: string | null
  errorDetail: string | null
  canRetry: boolean
}

export type PelagoQuotaCardModel = {
  headingKind: PelagoQuotaHeadingKind
  allRows: PelagoQuotaRowModel[]
  visibleRows: PelagoQuotaRowModel[]
  hiddenCount: number
  alertRow: PelagoQuotaRowModel | null
}

function emptyRowBase(
  provider: ProviderRateLimits['provider'],
  name: string,
  kind: PelagoQuotaRowKind
): PelagoQuotaRowModel {
  return {
    provider,
    name,
    kind,
    remainingPercent: null,
    displayedPercent: null,
    barPercent: null,
    windowLabel: null,
    resetShort: null,
    resetTitle: null,
    resetAt: null,
    statusText: null,
    balanceText: null,
    errorDetail: null,
    canRetry: false
  }
}

function isSignedOutProvider(provider: ProviderRateLimits, rowKind: string): boolean {
  if (rowKind === 'sign-in' || isCodexUsageSignInRequired(provider)) {
    return true
  }
  return (
    (provider.provider === 'minimax' ||
      provider.provider === 'deepseek' ||
      provider.provider === 'cursor') &&
    provider.usageMetadata?.failureKind === 'stale-token'
  )
}

function buildPaygRow(provider: ProviderRateLimits, name: string, t: Translate): PelagoQuotaRowModel {
  let balanceText: string | null = null
  let statusText: string = t('pelago.quotaCard.payAsYouGo', 'Pay as you go')
  if (provider.prepaidBalance) {
    if (provider.prepaidBalance.entries.length > 0) {
      balanceText = formatPrepaidBalanceSummary(provider.prepaidBalance)
      statusText = t('pelago.quotaCard.balanceLabel', 'Balance')
    } else if (!provider.prepaidBalance.available) {
      statusText = t('pelago.quotaCard.insufficientBalance', 'Insufficient balance')
    }
  } else if (provider.extraUsage?.enabled) {
    if (provider.extraUsage.unit === 'currency' && provider.extraUsage.balance !== null) {
      balanceText = formatCurrencyAmount(
        provider.extraUsage.balance,
        provider.extraUsage.currencyCode
      )
      statusText = t('pelago.quotaCard.balanceLabel', 'Balance')
    } else if (provider.extraUsage.unit === 'credits') {
      balanceText = provider.extraUsage.unlimited
        ? t('auto.components.status.bar.StatusBar.4025a6f62f', 'Unlimited')
        : t('auto.components.status.bar.StatusBar.a95969101f', '{{value0}} credits', {
            value0: formatCreditCount(provider.extraUsage.balance)
          })
    }
  }
  return { ...emptyRowBase(provider.provider, name, 'payg'), statusText, balanceText }
}

export function buildPelagoQuotaRow(
  provider: ProviderRateLimits,
  args: {
    display: UsagePercentageDisplay
    now: number
    intlLocale: string
    t: Translate
  }
): PelagoQuotaRowModel {
  const { display, now, intlLocale, t } = args
  const name = getProviderDisplayName(provider.provider)
  const codexSignInRequired = provider.status === 'error' && isCodexUsageSignInRequired(provider)

  if (!codexSignInRequired) {
    const selected = selectPelagoQuotaWindow(provider, t)
    if (selected) {
      const usedPercent = clampUsedPercent(selected.window.usedPercent)
      const remainingPercent = getDisplayedUsagePercentage(usedPercent, 'remaining')
      const displayedPercent = getDisplayedUsagePercentage(usedPercent, display)
      const reset = formatPelagoQuotaResetTime(
        selected.window.resetsAt,
        now,
        intlLocale,
        t,
        selected.window.resetDescription
      )
      const kind: PelagoQuotaRowKind =
        remainingPercent === 0
          ? 'exhausted'
          : remainingPercent < PELAGO_QUOTA_LOW_REMAINING_PERCENT
            ? 'low'
            : 'normal'
      return {
        ...emptyRowBase(provider.provider, name, kind),
        remainingPercent,
        displayedPercent,
        barPercent: displayedPercent,
        windowLabel: selected.label,
        resetShort: reset?.short ?? null,
        resetTitle: reset?.title ?? null,
        resetAt: validResetAt(selected.window.resetsAt)
      }
    }
    if (provider.prepaidBalance || provider.extraUsage?.enabled) {
      return buildPaygRow(provider, name, t)
    }
  }

  const rowState = getUsageRosterRowState(provider, false, t)
  if (rowState.kind === 'loading') {
    return {
      ...emptyRowBase(provider.provider, name, 'loading'),
      statusText: t('pelago.quotaCard.loading', 'Loading…')
    }
  }
  if (isSignedOutProvider(provider, rowState.kind)) {
    return {
      ...emptyRowBase(provider.provider, name, 'sign-in'),
      statusText: t('pelago.quotaCard.signedOut', 'Signed out')
    }
  }

  const genericRefreshFailed = t('auto.components.status.bar.tooltip.e740f92596', 'Refresh failed')
  const formattedRaw = formatRateLimitUserFacingError(provider.error, t)
  const useConciseRaw =
    provider.status === 'error' &&
    rowState.statusLabel === genericRefreshFailed &&
    formattedRaw.length > 0 &&
    formattedRaw.length <= MAX_INLINE_ERROR_CHARS
  const statusText = useConciseRaw
    ? formattedRaw
    : (rowState.statusLabel || formattedRaw || t('pelago.quotaCard.unavailable', 'Unavailable'))
  const errorDetail = provider.error
    ? getProviderUsageErrorMessage(provider, t)
    : (rowState.detail ?? rowState.note ?? statusText)

  return {
    ...emptyRowBase(provider.provider, name, 'error'),
    statusText,
    errorDetail,
    canRetry: !isUsageStatusNotice(provider)
  }
}

const ROW_URGENCY_RANK: Record<PelagoQuotaRowKind, number> = {
  exhausted: 0,
  low: 1,
  normal: 2,
  error: 3,
  'sign-in': 4,
  loading: 5,
  payg: 6
}

function compareQuotaRows(
  a: { row: PelagoQuotaRowModel; index: number },
  b: { row: PelagoQuotaRowModel; index: number }
): number {
  const rankDiff = ROW_URGENCY_RANK[a.row.kind] - ROW_URGENCY_RANK[b.row.kind]
  if (rankDiff !== 0) {
    return rankDiff
  }
  if (a.row.kind === 'exhausted' && b.row.kind === 'exhausted') {
    if (a.row.resetAt !== null && b.row.resetAt !== null && a.row.resetAt !== b.row.resetAt) {
      return b.row.resetAt - a.row.resetAt
    }
  }
  if (
    (a.row.kind === 'low' || a.row.kind === 'normal') &&
    a.row.remainingPercent !== null &&
    b.row.remainingPercent !== null &&
    a.row.remainingPercent !== b.row.remainingPercent
  ) {
    return a.row.remainingPercent - b.row.remainingPercent
  }
  return a.index - b.index
}

export function buildPelagoQuotaCardModel(
  providers: readonly ProviderRateLimits[],
  args: {
    display: UsagePercentageDisplay
    now: number
    intlLocale: string
    t: Translate
    maxVisible?: number
  }
): PelagoQuotaCardModel {
  const maxVisible = Math.max(1, args.maxVisible ?? 3)
  const indexed = providers.map((provider, index) => ({
    row: buildPelagoQuotaRow(provider, args),
    index
  }))
  const sorted = [...indexed].sort(compareQuotaRows).map((entry) => entry.row)
  const visibleRows = sorted.slice(0, maxVisible)
  const hiddenCount = Math.max(0, sorted.length - visibleRows.length)
  const alertRow = sorted.find((row) => row.kind === 'exhausted' || row.kind === 'low') ?? null
  const headingKind: PelagoQuotaHeadingKind =
    sorted.length === 0
      ? 'empty'
      : sorted.every((row) => row.kind === 'payg')
        ? 'payg'
        : args.display === 'used'
          ? 'used'
          : 'remaining'
  return { headingKind, allRows: sorted, visibleRows, hiddenCount, alertRow }
}
