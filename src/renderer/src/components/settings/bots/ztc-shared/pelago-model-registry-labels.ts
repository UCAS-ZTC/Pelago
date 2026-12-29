// Localized label & design-system color helpers for Pelago model tiers, specialties, billing, and health.
import type { Translate } from '@/i18n/use-translate'
import type {
  PelagoBillingKind,
  PelagoModelCatalogEntry,
  PelagoModelHealthStatus,
  PelagoModelPricing,
  PelagoModelSpecialty,
  PelagoModelTier,
  PelagoRoutingMode
} from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'

export type CustomModelRuleInput = {
  pattern: string
  matchKind: 'exact' | 'glob'
  tier: PelagoModelTier
  specialties: PelagoModelSpecialty[]
  billingKind: PelagoBillingKind
  quotaWeight?: number
  pricingOverride?: PelagoModelPricing | null
  note?: string | null
}

export function pelagoTierLabel(t: Translate, tier: PelagoModelTier): string {
  switch (tier) {
    case 'economy':
      return t('ztc.modelRegistry.tier.economy', 'Economy')
    case 'balanced':
      return t('ztc.modelRegistry.tier.balanced', 'Balanced')
    case 'frontier':
      return t('ztc.modelRegistry.tier.frontier', 'Frontier')
    case 'excluded':
      return t('ztc.modelRegistry.tier.excluded', 'Excluded')
  }
}

export function pelagoTierSlotTitle(
  t: Translate,
  tier: Exclude<PelagoModelTier, 'excluded'>
): string {
  switch (tier) {
    case 'economy':
      return t('ztc.modelRegistry.slot.economyTitle', 'Economy (Light & Low-Cost)')
    case 'balanced':
      return t('ztc.modelRegistry.slot.balancedTitle', 'Balanced (Everyday Work)')
    case 'frontier':
      return t('ztc.modelRegistry.slot.frontierTitle', 'Frontier (Most Capable)')
  }
}

export function pelagoTierSlotHint(
  t: Translate,
  tier: Exclude<PelagoModelTier, 'excluded'>
): string {
  switch (tier) {
    case 'economy':
      return t('ztc.modelRegistry.slot.economyHint', 'Summaries, routine checks, memory cleanup, and sorting')
    case 'balanced':
      return t('ztc.modelRegistry.slot.balancedHint', 'Everyday chats, writing, and standard tasks')
    case 'frontier':
      return t('ztc.modelRegistry.slot.frontierHint', 'Hard coding, deep troubleshooting, and complex reasoning')
  }
}

export function pelagoSpecialtyLabel(t: Translate, spec: PelagoModelSpecialty): string {
  switch (spec) {
    case 'coding':
      return t('ztc.modelRegistry.specialty.coding', 'Coding')
    case 'debugging':
      return t('ztc.modelRegistry.specialty.debugging', 'Debugging')
    case 'reasoning':
      return t('ztc.modelRegistry.specialty.reasoning', 'Reasoning')
    case 'writing':
      return t('ztc.modelRegistry.specialty.writing', 'Writing')
    case 'long_context':
      return t('ztc.modelRegistry.specialty.long_context', 'Long Context')
    case 'vision':
      return t('ztc.modelRegistry.specialty.vision', 'Vision')
    case 'speed':
      return t('ztc.modelRegistry.specialty.speed', 'Fast')
    case 'tool_use':
      return t('ztc.modelRegistry.specialty.tool_use', 'Tools / MCP')
  }
}

export function pelagoBillingLabel(t: Translate, kind: PelagoBillingKind): string {
  switch (kind) {
    case 'subscription':
      return t('ztc.modelRegistry.billing.subscription', 'Subscription')
    case 'api':
      return t('ztc.modelRegistry.billing.api', 'API')
    case 'local':
      return t('ztc.modelRegistry.billing.local', 'Local / Free')
  }
}

export function pelagoRoutingModeLabel(t: Translate, mode: PelagoRoutingMode): string {
  switch (mode) {
    case 'fixed':
      return t('ztc.modelRegistry.routingMode.fixed', 'Fixed model')
    case 'policy':
      return t('ztc.modelRegistry.routingMode.policy', 'Follow tier rules')
    case 'autonomous':
      return t('ztc.modelRegistry.routingMode.autonomous', 'Employee picks')
  }
}

export function pelagoHealthDotClass(health: PelagoModelHealthStatus): string {
  switch (health) {
    case 'healthy':
      return 'bg-[var(--status-success)]'
    case 'warning':
      return 'bg-[var(--status-warning-text)]'
    case 'rate_limited':
    case 'unauthenticated':
      return 'bg-destructive'
    case 'not_installed':
    case 'unknown':
      return 'bg-muted-foreground/45'
  }
}

export function pelagoHealthLabel(t: Translate, health: PelagoModelHealthStatus): string {
  switch (health) {
    case 'healthy':
      return t('ztc.modelRegistry.health.healthy', 'Healthy')
    case 'warning':
      return t('ztc.modelRegistry.health.warning', 'Quota warning')
    case 'rate_limited':
      return t('ztc.modelRegistry.health.rate_limited', 'Rate limited')
    case 'unauthenticated':
      return t('ztc.modelRegistry.health.unauthenticated', 'Sign-in needed')
    case 'not_installed':
      return t('ztc.modelRegistry.health.not_installed', 'Not installed')
    case 'unknown':
      return t('ztc.modelRegistry.health.unknown', 'Unknown')
  }
}

export function formatBillingCompact(t: Translate, entry: PelagoModelCatalogEntry): string {
  if (entry.billingKind === 'local') {
    return t('ztc.modelRegistry.billing.localShort', 'Free')
  }
  if (entry.billingKind === 'subscription') {
    const w = Number.isInteger(entry.quotaWeight)
      ? `${entry.quotaWeight}x`
      : `${entry.quotaWeight.toFixed(1)}x`
    return t('ztc.modelRegistry.billing.subShort', 'Sub {{weight}}', { weight: w })
  }
  if (entry.pricing) {
    return `$${entry.pricing.inputPer1MUsd}/$${entry.pricing.outputPer1MUsd}`
  }
  return t('ztc.modelRegistry.billing.apiShort', 'API')
}

export function modelRefKey(agent: string, model?: string, providerId?: string): string {
  const normProvider = providerId?.trim() || undefined
  const scope = normProvider ? `${agent}@${normProvider}` : agent
  const normModel = model?.trim().toLowerCase()
  return (normModel ? `${scope}::${normModel}` : `${scope}::default`).toLowerCase()
}

export function pelagoTierActiveClass(tier: PelagoModelTier): string {
  // Uses documented subtle status surface tokens + darkened foreground mixes to maintain >= 4.5:1 contrast in Light & Dark modes.
  switch (tier) {
    case 'economy':
      return 'bg-[var(--status-success-background)] text-[color-mix(in_srgb,var(--status-success)_85%,var(--foreground))] border-[var(--status-success-border)] font-medium'
    case 'balanced':
      return 'bg-primary/12 text-foreground border-primary/35 font-medium'
    case 'frontier':
      return 'bg-[var(--status-warning-background)] text-[color-mix(in_srgb,var(--status-warning)_52%,var(--foreground))] border-[var(--status-warning-border)] font-medium'
    case 'excluded':
      return 'bg-destructive/8 text-[color-mix(in_srgb,var(--destructive)_78%,var(--foreground))] border-destructive/30 font-medium'
  }
}

export type PelagoBillingPatchResult =
  | {
      ok: true
      patch: {
        billingKind: PelagoBillingKind
        quotaWeight?: number
        pricingOverride?: PelagoModelPricing | null
      }
    }
  | { ok: false; error: string }

/** Strictly validates subscription quotaWeight (0..50) or API pricing (both empty or both 0..10000). */
export function parsePelagoBillingPatch(
  t: Translate,
  billingKind: PelagoBillingKind,
  quotaWeight: string,
  inputUsd: string,
  outputUsd: string
): PelagoBillingPatchResult {
  if (billingKind === 'subscription') {
    const trimmed = quotaWeight.trim()
    const parsedWeight = Number(trimmed)
    if (!trimmed || !Number.isFinite(parsedWeight) || parsedWeight < 0 || parsedWeight > 50) {
      return {
        ok: false,
        error: t(
          'ztc.modelRegistry.billing.invalidWeight',
          'Enter a quota weight between 0 and 50.'
        )
      }
    }
    return { ok: true, patch: { billingKind, quotaWeight: parsedWeight } }
  }
  if (billingKind === 'api') {
    const inTrim = inputUsd.trim()
    const outTrim = outputUsd.trim()
    if (!inTrim && !outTrim) {
      return { ok: true, patch: { billingKind, pricingOverride: null } }
    }
    const inNum = Number(inTrim)
    const outNum = Number(outTrim)
    if (
      !inTrim ||
      !outTrim ||
      !Number.isFinite(inNum) ||
      inNum < 0 ||
      inNum > 10_000 ||
      !Number.isFinite(outNum) ||
      outNum < 0 ||
      outNum > 10_000
    ) {
      return {
        ok: false,
        error: t(
          'ztc.modelRegistry.billing.invalidPrice',
          'Enter both input & output prices (0–10000).'
        )
      }
    }
    return {
      ok: true,
      patch: { billingKind, pricingOverride: { inputPer1MUsd: inNum, outputPer1MUsd: outNum } }
    }
  }
  return { ok: true, patch: { billingKind, quotaWeight: 0, pricingOverride: null } }
}
