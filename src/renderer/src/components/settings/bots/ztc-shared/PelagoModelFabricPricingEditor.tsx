// Inline per-model USD / CNY->USD pricing converter editor used by PelagoModelFabricModelList.
import React from 'react'
import { ArrowRightLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import {
  cnyPer1MToUsd,
  type ModelFabricModelEntry
} from '../../../../../../shared/model-fabric/model-fabric-schemas'

const MAX_USD_PER_1M = 10_000

export function roundDisplayPrice(value: number): string {
  return String(Math.round(value * 10_000) / 10_000)
}

export function convertPriceFieldCurrency(
  raw: string,
  nextCny: boolean,
  numericFx: number
): string {
  const parsed = parseNonNegPriceInput(raw)
  if (typeof parsed !== 'number') {
    return raw
  }
  return roundDisplayPrice(nextCny ? parsed * numericFx : parsed / numericFx)
}

export function parseNonNegPriceInput(raw: string): number | 'empty' | 'invalid' {
  const trimmed = raw.trim()
  if (!trimmed) {
    return 'empty'
  }
  const n = Number(trimmed)
  return Number.isFinite(n) && n >= 0 ? n : 'invalid'
}

export function resolveModelPricingDraft(args: {
  inDraft: string
  outDraft: string
  cacheDraft: string
  cnyMode: boolean
  numericFx: number
  invalidMsg: string
}):
  | { kind: 'error'; message: string }
  | { kind: 'clear' }
  | { kind: 'set'; pricing: NonNullable<ModelFabricModelEntry['pricing']> } {
  const rawIn = parseNonNegPriceInput(args.inDraft)
  const rawOut = parseNonNegPriceInput(args.outDraft)
  const rawCache = parseNonNegPriceInput(args.cacheDraft)
  if (rawIn === 'invalid' || rawOut === 'invalid' || rawCache === 'invalid') {
    return { kind: 'error', message: args.invalidMsg }
  }
  if (rawIn === 'empty' && rawOut === 'empty' && rawCache === 'empty') {
    return { kind: 'clear' }
  }
  const maxRaw = args.cnyMode ? MAX_USD_PER_1M * args.numericFx : MAX_USD_PER_1M
  const rawInVal = rawIn === 'empty' ? 0 : rawIn
  const rawOutVal = rawOut === 'empty' ? 0 : rawOut
  if (rawInVal > maxRaw || rawOutVal > maxRaw || (rawCache !== 'empty' && rawCache > maxRaw)) {
    return { kind: 'error', message: args.invalidMsg }
  }
  const toUsd = (val: number) => (args.cnyMode ? cnyPer1MToUsd(val, args.numericFx) : val)
  const cacheUsd = rawCache === 'empty' ? undefined : toUsd(rawCache)
  return {
    kind: 'set',
    pricing: {
      inputPer1MUsd: toUsd(rawInVal),
      outputPer1MUsd: toUsd(rawOutVal),
      ...(cacheUsd !== undefined ? { cacheReadPer1MUsd: cacheUsd } : {})
    }
  }
}

export function PelagoModelFabricPricingEditor({
  cnyMode,
  fxRate,
  numericFx,
  inDraft,
  outDraft,
  cacheDraft,
  onFxRateChange,
  onToggleCurrency,
  onInChange,
  onOutChange,
  onCacheChange,
  onApply
}: {
  cnyMode: boolean
  fxRate: string
  numericFx: number
  inDraft: string
  outDraft: string
  cacheDraft: string
  onFxRateChange: (next: string) => void
  onToggleCurrency: () => void
  onInChange: (next: string) => void
  onOutChange: (next: string) => void
  onCacheChange: (next: string) => void
  onApply: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const parsedIn = parseNonNegPriceInput(inDraft)
  const parsedOut = parseNonNegPriceInput(outDraft)

  return (
    <div className="space-y-1.5 rounded-md border border-border/70 bg-muted/20 p-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-3xs text-muted-foreground">
        <span>
          {cnyMode
            ? t('pelago.modelFabric.models.pricingCnyUnit', 'CNY ¥ / 1M tokens (stored as USD)')
            : t('pelago.modelFabric.models.pricingUsdUnit', 'USD $ / 1M tokens')}
        </span>
        <div className="flex items-center gap-1.5">
          {cnyMode ? (
            <div className="w-16">
              <Input
                variant="code"
                density="compact"
                value={fxRate}
                aria-label={t('pelago.modelFabric.models.fxRateAria', 'USD to CNY rate')}
                onChange={(e) => onFxRateChange(e.target.value)}
              />
            </div>
          ) : null}
          <Button type="button" size="xs" variant="outline" onClick={onToggleCurrency}>
            <ArrowRightLeft className="size-3" aria-hidden />
            <span>
              {cnyMode
                ? t('pelago.modelFabric.models.currencyCnyToUsd', 'CNY → USD')
                : t('pelago.modelFabric.models.currencyUsd', 'USD')}
            </span>
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        <Input
          density="compact"
          type="number"
          step="any"
          min="0"
          aria-label={t('pelago.modelFabric.models.inputPrice', 'Input')}
          value={inDraft}
          placeholder={t('pelago.modelFabric.models.inputPrice', 'Input')}
          onChange={(e) => onInChange(e.target.value)}
        />
        <Input
          density="compact"
          type="number"
          step="any"
          min="0"
          aria-label={t('pelago.modelFabric.models.outputPrice', 'Output')}
          value={outDraft}
          placeholder={t('pelago.modelFabric.models.outputPrice', 'Output')}
          onChange={(e) => onOutChange(e.target.value)}
        />
        <Input
          density="compact"
          type="number"
          step="any"
          min="0"
          aria-label={t('pelago.modelFabric.models.cachePrice', 'Cache read')}
          value={cacheDraft}
          placeholder={t('pelago.modelFabric.models.cachePrice', 'Cache read')}
          onChange={(e) => onCacheChange(e.target.value)}
        />
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-3xs text-muted-foreground tabular-nums">
          {cnyMode && (typeof parsedIn === 'number' || typeof parsedOut === 'number')
            ? t('pelago.modelFabric.models.usdApprox', '≈ ${{in}} / ${{out}} USD', {
                in: cnyPer1MToUsd(typeof parsedIn === 'number' ? parsedIn : 0, numericFx),
                out: cnyPer1MToUsd(typeof parsedOut === 'number' ? parsedOut : 0, numericFx)
              })
            : ''}
        </span>
        <Button type="button" size="xs" onClick={onApply}>
          {t('pelago.modelFabric.models.applyPrice', 'Apply')}
        </Button>
      </div>
    </div>
  )
}
