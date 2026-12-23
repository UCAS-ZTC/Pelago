// Single model row inside PelagoModelFabricModelList (extracted & memoized for 500-model scale).
import React from 'react'
import { Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type {
  ModelFabricModelEntry,
  ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import {
  PELAGO_MODEL_TIERS,
  type PelagoModelTier
} from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import { PelagoDefaultModelPinButton } from './PelagoModelFabricDefaultStrip'
import {
  formatContextWindowBadge,
  PelagoModelFabricContextEditor,
  type ToolSupportDraft
} from './PelagoModelFabricContextEditor'
import { PelagoModelFabricPricingEditor } from './PelagoModelFabricPricingEditor'
import { pelagoTierLabel } from './pelago-model-registry-labels'

const TIER_UNSET = '__unset__'

function parseTier(value: string): PelagoModelTier | undefined {
  return PELAGO_MODEL_TIERS.find((tier) => tier === value)
}

function PelagoModelFabricModelRowBase({
  provider,
  entry,
  showDefaultPin,
  isLocked,
  pricingOpen,
  contextOpen,
  ctxDraft,
  toolsDraft,
  cnyMode,
  fxRate,
  numericFx,
  inDraft,
  outDraft,
  cacheDraft,
  onTierChange,
  onTogglePricing,
  onToggleContext,
  onRemove,
  onCtxChange,
  onToolsChange,
  onApplyContext,
  onFxRateChange,
  onToggleCurrency,
  onInChange,
  onOutChange,
  onCacheChange,
  onApplyPricing
}: {
  provider: ModelFabricProvider
  entry: ModelFabricModelEntry
  showDefaultPin: boolean
  isLocked: boolean
  pricingOpen: boolean
  contextOpen: boolean
  ctxDraft: string
  toolsDraft: ToolSupportDraft
  cnyMode: boolean
  fxRate: string
  numericFx: number
  inDraft: string
  outDraft: string
  cacheDraft: string
  onTierChange: (modelId: string, tier: PelagoModelTier | undefined) => void
  onTogglePricing: (entry: ModelFabricModelEntry) => void
  onToggleContext: (entry: ModelFabricModelEntry) => void
  onRemove: (modelId: string) => void
  onCtxChange: (val: string) => void
  onToolsChange: (val: ToolSupportDraft) => void
  onApplyContext: (modelId: string) => void
  onFxRateChange: (val: string) => void
  onToggleCurrency: () => void
  onInChange: (val: string) => void
  onOutChange: (val: string) => void
  onCacheChange: (val: string) => void
  onApplyPricing: (modelId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const ctxBadge = formatContextWindowBadge(entry.contextWindow)
  return (
    <div className="space-y-1.5 px-2.5 py-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="truncate font-mono text-2xs text-foreground" title={entry.id}>
            {entry.id}
          </span>
          {entry.isRouteGroup ? (
            <Badge variant="secondary">
              <span className="text-3xs">
                {t('pelago.modelFabric.models.routeGroupBadge', 'Route group')}
              </span>
            </Badge>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1">
          {showDefaultPin && entry.enabled !== false ? (
            <PelagoDefaultModelPinButton
              selection={{ providerId: provider.id, modelId: entry.id }}
              displayLabel={`${provider.label} / ${entry.id}`}
              disabled={isLocked}
              compact
            />
          ) : null}
          <Select
            value={entry.tier ?? TIER_UNSET}
            disabled={isLocked}
            onValueChange={(val) =>
              onTierChange(entry.id, val === TIER_UNSET ? undefined : parseTier(val))
            }
          >
            <SelectTrigger
              size="xs"
              density="compact"
              className="min-w-24 w-auto"
              aria-label={t('pelago.modelFabric.models.tierSelectAria', 'Tier for {{model}}', {
                model: entry.id
              })}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={TIER_UNSET}>
                {t('pelago.modelFabric.models.tierAuto', 'Auto tier')}
              </SelectItem>
              {PELAGO_MODEL_TIERS.map((tier) => (
                <SelectItem key={tier} value={tier}>
                  {pelagoTierLabel(t, tier)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-expanded={contextOpen}
            disabled={isLocked}
            onClick={() => onToggleContext(entry)}
          >
            <span className="font-mono text-3xs tabular-nums">
              {ctxBadge
                ? entry.supportsTools === false
                  ? `${ctxBadge} · ${t('pelago.modelFabric.models.chatOnlyShort', 'Chat')}`
                  : ctxBadge
                : entry.supportsTools === false
                  ? t('pelago.modelFabric.models.chatOnlyShort', 'Chat')
                  : t('pelago.modelFabric.models.contextBtn', 'Context')}
            </span>
          </Button>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            aria-expanded={pricingOpen}
            disabled={isLocked}
            onClick={() => onTogglePricing(entry)}
          >
            <span className="font-mono text-3xs tabular-nums">
              {entry.pricing
                ? `$${entry.pricing.inputPer1MUsd}/$${entry.pricing.outputPer1MUsd}`
                : t('pelago.modelFabric.models.priceBtn', 'Price')}
            </span>
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            disabled={isLocked}
            aria-label={t('pelago.modelFabric.models.removeAria', 'Remove model')}
            onClick={() => onRemove(entry.id)}
          >
            <Trash2 className="size-3 text-muted-foreground" />
          </Button>
        </div>
      </div>
      {contextOpen ? (
        <PelagoModelFabricContextEditor
          ctxDraft={ctxDraft}
          toolsDraft={toolsDraft}
          disabled={isLocked}
          onCtxChange={onCtxChange}
          onToolsChange={onToolsChange}
          onApply={() => onApplyContext(entry.id)}
        />
      ) : null}
      {pricingOpen ? (
        <PelagoModelFabricPricingEditor
          cnyMode={cnyMode}
          fxRate={fxRate}
          numericFx={numericFx}
          inDraft={inDraft}
          outDraft={outDraft}
          cacheDraft={cacheDraft}
          onFxRateChange={onFxRateChange}
          onToggleCurrency={onToggleCurrency}
          onInChange={onInChange}
          onOutChange={onOutChange}
          onCacheChange={onCacheChange}
          onApply={() => onApplyPricing(entry.id)}
        />
      ) : null}
    </div>
  )
}

export const PelagoModelFabricModelRow = React.memo(PelagoModelFabricModelRowBase)
