// Top tier & collapsible specialty fallback-chain slot editor + Quick Actions bar.
import React, { useMemo, useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight, Download, RotateCcw, Sparkles, Upload } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import {
  PELAGO_MODEL_SPECIALTIES,
  PELAGO_ROUTABLE_TIERS,
  type PelagoModelCatalogEntry,
  type PelagoModelPolicy,
  type PelagoModelRef,
  type PelagoModelSpecialty,
  type PelagoRoutableTier
} from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import {
  summarizePelagoTierHealth,
  type PelagoTierHealthSummary
} from '../../../../../../shared/ztc-bots/pelago-model-tier-health'
import {
  pelagoSpecialtyLabel,
  pelagoTierSlotHint,
  pelagoTierSlotTitle
} from './pelago-model-registry-labels'
import { PelagoModelChainSlotCard } from './PelagoModelChainSlotCard'

export function PelagoModelTierSlotsSection({
  entries,
  tierHealthSummary,
  policy,
  busy,
  hasOverrides,
  onUpdatePolicy,
  onAutoRecommend,
  onExportJson,
  onImportJson,
  onRequestResetAll
}: {
  entries: readonly PelagoModelCatalogEntry[]
  tierHealthSummary?: PelagoTierHealthSummary
  policy: PelagoModelPolicy
  busy: boolean
  hasOverrides: boolean
  onUpdatePolicy: (patch: Partial<PelagoModelPolicy>) => void
  onAutoRecommend: () => void
  onExportJson: () => void
  onImportJson: () => void
  onRequestResetAll: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [showSpecialties, setShowSpecialties] = useState(false)

  const entryByKey = useMemo(
    () => new Map(entries.map((entry) => [entry.key.toLowerCase(), entry])),
    [entries]
  )
  const routableEntries = useMemo(
    () => entries.filter((entry) => entry.tier !== 'excluded'),
    [entries]
  )
  const resolvedTierHealth = useMemo(
    () => tierHealthSummary ?? summarizePelagoTierHealth(entries),
    [entries, tierHealthSummary]
  )
  const showEmptyFrontierAdvisory =
    resolvedTierHealth.frontier.healthyCount === 0 &&
    (policy.maxTier === undefined || policy.maxTier === 'frontier')

  const setTierChain = (tier: PelagoRoutableTier, next: PelagoModelRef[]): void => {
    const updated = { ...policy.tierChains }
    if (next.length > 0) {
      updated[tier] = next
    } else {
      delete updated[tier]
    }
    onUpdatePolicy({ tierChains: updated })
  }

  const setSpecialtyChain = (spec: PelagoModelSpecialty, next: PelagoModelRef[]): void => {
    const updated = { ...policy.specialtyChains }
    if (next.length > 0) {
      updated[spec] = next
    } else {
      delete updated[spec]
    }
    onUpdatePolicy({ specialtyChains: updated })
  }

  const configuredSpecialtyCount = PELAGO_MODEL_SPECIALTIES.filter(
    (spec) => (policy.specialtyChains?.[spec]?.length ?? 0) > 0
  ).length

  const tierAccent: Record<PelagoRoutableTier, string> = {
    economy: 'bg-[var(--status-success)]',
    balanced: 'bg-primary',
    frontier: 'bg-[var(--status-warning-text)]'
  }

  const resetDisabledReason =
    !busy && !hasOverrides
      ? t(
          'pelago.modelRegistry.resetAllDisabledTooltip',
          'All model tiers are already using default routing policies.'
        )
      : undefined
  const resetAllButton = (
    <Button
      type="button"
      size="xs"
      variant="ghost"
      disabled={busy || !hasOverrides}
      onClick={onRequestResetAll}
    >
      <RotateCcw className="size-3" aria-hidden="true" />
      {t('ztc.modelRegistry.resetAll', 'Reset defaults')}
    </Button>
  )

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4 pelago-surface-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <h4 className="text-sm font-semibold text-foreground">
            {t('ztc.modelRegistry.slotsHeading', 'Tier Primary & Fallback Chains')}
          </h4>
          <p className="max-w-[72ch] text-2xs leading-relaxed text-muted-foreground">
            {t(
              'ztc.modelRegistry.slotsSubheading',
              'Each employee answers on the model you chose for it. This list is for the sub-agents it starts: they get a tier by difficulty, and the next model on the list when one hits a limit or fails.'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="secondary"
            disabled={busy}
            onClick={onAutoRecommend}
          >
            <Sparkles className="size-3" aria-hidden="true" />
            {t('ztc.modelRegistry.autoRecommend', 'Auto-recommend')}
          </Button>
          <Button type="button" size="xs" variant="outline" disabled={busy} onClick={onImportJson}>
            <Upload className="size-3" aria-hidden="true" />
            {t('ztc.modelRegistry.import', 'Import')}
          </Button>
          <Button type="button" size="xs" variant="outline" disabled={busy} onClick={onExportJson}>
            <Download className="size-3" aria-hidden="true" />
            {t('ztc.modelRegistry.export', 'Export')}
          </Button>
          {resetDisabledReason ? (
            <TooltipProvider delayDuration={150}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="inline-flex cursor-not-allowed" title={resetDisabledReason}>
                    {resetAllButton}
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top" sideOffset={4}>
                  {resetDisabledReason}
                </TooltipContent>
              </Tooltip>
            </TooltipProvider>
          ) : (
            resetAllButton
          )}
        </div>
      </div>

      {showEmptyFrontierAdvisory ? (
        <div
          role="status"
          data-pelago-frontier-pool-advisory=""
          className="flex items-start gap-2 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-background)] px-3 py-2 text-2xs leading-relaxed text-[var(--status-warning-text)]"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <span>
            {resolvedTierHealth.frontier.fallbackTarget === 'balanced'
              ? t(
                  'w35.modelHealth.frontierEmptyAdvisory',
                  'No healthy models are currently available in the Frontier tier. Complex tasks will automatically fall back to Balanced; configure a Frontier model in Model Routing Center.'
                )
              : resolvedTierHealth.frontier.fallbackTarget === 'economy'
                ? t(
                    'w35.modelHealth.frontierEmptyAdvisoryEconomy',
                    'No healthy models are currently available in the Frontier tier. Complex tasks will automatically fall back to Economy; configure a Frontier model in Model Routing Center.'
                  )
                : t(
                    'w35.modelHealth.frontierEmptyAdvisoryNone',
                    'No healthy models are currently available in the Frontier tier, and no healthy fallback tier is available. Configure a model in Model Routing Center.'
                  )}
          </span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-2.5 @[52rem]/team-pane:grid-cols-3">
        {PELAGO_ROUTABLE_TIERS.map((tier) => (
          <PelagoModelChainSlotCard
            key={tier}
            title={pelagoTierSlotTitle(t, tier)}
            subtitle={pelagoTierSlotHint(t, tier)}
            accentClass={tierAccent[tier]}
            poolHealth={resolvedTierHealth[tier]}
            chain={policy.tierChains?.[tier] ?? []}
            candidates={[
              ...routableEntries.filter((e) => e.tier === tier),
              ...routableEntries.filter((e) => e.tier !== tier)
            ]}
            entryByKey={entryByKey}
            disabled={busy}
            onChange={(next) => setTierChain(tier, next)}
          />
        ))}
      </div>

      <div className="rounded-lg border border-border/75 bg-muted/20 px-3 py-2.5 pelago-inset-well">
        <button
          type="button"
          className="flex w-full items-center justify-between gap-2 text-left text-xs font-medium text-foreground"
          aria-expanded={showSpecialties}
          onClick={() => setShowSpecialties((prev) => !prev)}
        >
          <span className="flex items-center gap-1.5">
            {showSpecialties ? (
              <ChevronDown className="size-3.5 text-muted-foreground" aria-hidden="true" />
            ) : (
              <ChevronRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
            )}
            {t('ztc.modelRegistry.specialtiesHeading', 'Preferred Models by Task Type (Optional)')}
          </span>
          <Badge variant="secondary">
            <span className="tabular-nums text-3xs">
              {configuredSpecialtyCount}/{PELAGO_MODEL_SPECIALTIES.length}
            </span>
          </Badge>
        </button>
        {showSpecialties ? (
          <div className="mt-2.5 grid grid-cols-1 gap-2 @[44rem]/team-pane:grid-cols-2 @[80rem]/team-pane:grid-cols-4">
            {PELAGO_MODEL_SPECIALTIES.map((spec) => (
              <PelagoModelChainSlotCard
                key={spec}
                title={pelagoSpecialtyLabel(t, spec)}
                chain={policy.specialtyChains?.[spec] ?? []}
                candidates={[
                  ...routableEntries.filter((e) => e.specialties.includes(spec)),
                  ...routableEntries.filter((e) => !e.specialties.includes(spec))
                ]}
                entryByKey={entryByKey}
                disabled={busy}
                onChange={(next) => setSpecialtyChain(spec, next)}
              />
            ))}
          </div>
        ) : null}
      </div>
    </section>
  )
}
