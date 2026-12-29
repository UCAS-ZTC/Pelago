// Plain-language 7-day model mix copy for the employee profile drawer.
import type { FinopsTierShare } from '@/components/pelago-org/use-pelago-finops-preview'
import type { Translate } from '@/i18n/use-translate'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'

/** Plain-language tier label for bar segment tooltips in the employee drawer. */
export function formatEmployeeFinopsTierLabel(tier: PelagoRoutableTier, t: Translate): string {
  if (tier === 'economy') {
    return t('pelago.finops.mix.tierEconomy', 'Cost-saving models')
  }
  if (tier === 'frontier') {
    return t('pelago.finops.mix.tierFrontier', 'Stronger models')
  }
  return t('pelago.finops.mix.tierBalanced', 'Balanced models')
}

/** One plain-language sentence summarizing which models handled recent calls; null when no tier data exists. */
export function formatEmployeeFinopsMixLine(
  shares: readonly FinopsTierShare[],
  t: Translate
): string | null {
  const active = shares.filter((share) => share.calls > 0)
  if (active.length === 0) {
    return null
  }
  if (active.length === 1) {
    const only = active[0]!
    if (only.tier === 'economy') {
      return t('pelago.finops.mix.allEconomy', 'All on cost-saving models')
    }
    if (only.tier === 'frontier') {
      return t('pelago.finops.mix.allFrontier', 'All on stronger models')
    }
    return t('pelago.finops.mix.allBalanced', 'All on balanced models')
  }
  const economy = active.find((share) => share.tier === 'economy')
  if (economy) {
    return economy.pct <= 0
      ? t('pelago.finops.mix.underOneEconomy', 'Under 1% on cost-saving models')
      : t('pelago.finops.mix.someEconomy', 'About {{pct}}% on cost-saving models', {
          pct: economy.pct
        })
  }
  const top = active.reduce((best, share) => (share.calls > best.calls ? share : best))
  return top.tier === 'frontier'
    ? t('pelago.finops.mix.someFrontier', 'About {{pct}}% on stronger models', { pct: top.pct })
    : t('pelago.finops.mix.someBalanced', 'About {{pct}}% on balanced models', { pct: top.pct })
}
