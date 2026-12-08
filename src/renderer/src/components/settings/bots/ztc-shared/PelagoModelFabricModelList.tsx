// Editable provider model list with `group/*` route-group badges, tier tags & CNY-to-USD converter.
import React, { useMemo, useState } from 'react'
import { Layers, Plus, Search, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { getModelFabricPreset } from '../../../../../../shared/model-fabric/model-fabric-presets'
import {
  MODEL_FABRIC_DEFAULT_USD_TO_CNY_RATE,
  MODEL_FABRIC_MAX_MODELS_PER_PROVIDER,
  cnyPer1MToUsd,
  type ModelFabricModelEntry,
  type ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import {
  PELAGO_MODEL_TIERS,
  type PelagoModelTier
} from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import { replaceModelFabricModels } from './pelago-model-fabric-client'
import {
  PelagoModelFabricPricingEditor,
  parseNonNegPriceInput
} from './PelagoModelFabricPricingEditor'
import { pelagoTierLabel } from './pelago-model-registry-labels'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

const TIER_UNSET = '__unset__'
const MAX_USD_PER_1M = 10_000

function roundDisplayPrice(value: number): string {
  return String(Math.round(value * 10_000) / 10_000)
}

function parseTier(value: string): PelagoModelTier | undefined {
  return PELAGO_MODEL_TIERS.find((tier) => tier === value)
}

export function PelagoModelFabricModelList({
  provider,
  target,
  disabled,
  onUpdated
}: {
  provider: ModelFabricProvider
  target?: ZtcSharedRuntimeTarget
  disabled?: boolean
  onUpdated: (next: ModelFabricProvider) => void
}): React.JSX.Element {
  const t = useTranslate()
  const preset = getModelFabricPreset(provider.presetId)
  const [draft, setDraft] = useState<ModelFabricModelEntry[]>(() => provider.models)
  const [dirty, setDirty] = useState(false)
  const [search, setSearch] = useState('')
  const [newModelId, setNewModelId] = useState('')
  const [busy, setBusy] = useState(false)
  const [cnyMode, setCnyMode] = useState(preset.suggestedCurrency === 'CNY')
  const [fxRate, setFxRate] = useState(String(MODEL_FABRIC_DEFAULT_USD_TO_CNY_RATE))
  const [pricingModelId, setPricingModelId] = useState<string | null>(null)
  const [inDraft, setInDraft] = useState('')
  const [outDraft, setOutDraft] = useState('')
  const [cacheDraft, setCacheDraft] = useState('')

  const models = dirty ? draft : provider.models
  const isLocked = Boolean(disabled || busy)
  const numericFx = (() => {
    const n = Number(fxRate)
    return Number.isFinite(n) && n > 0 ? n : MODEL_FABRIC_DEFAULT_USD_TO_CNY_RATE
  })()

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    const base = q
      ? models.filter(
          (m) => m.id.toLowerCase().includes(q) || m.displayName?.toLowerCase().includes(q)
        )
      : models
    return [...base].toSorted(
      (a, b) => Number(Boolean(b.isRouteGroup)) - Number(Boolean(a.isRouteGroup))
    )
  }, [models, search])

  const mutateDraft = (updater: (prev: ModelFabricModelEntry[]) => ModelFabricModelEntry[]) => {
    setDraft(updater(dirty ? draft : provider.models))
    setDirty(true)
  }

  const handleAddModel = (event: React.FormEvent) => {
    event.preventDefault()
    const id = newModelId.trim()
    if (!id) {
      return
    }
    if (models.length >= MODEL_FABRIC_MAX_MODELS_PER_PROVIDER) {
      toast.error(
        t('pelago.modelFabric.models.limitReached', 'Maximum model count ({{max}}) reached.', {
          max: MODEL_FABRIC_MAX_MODELS_PER_PROVIDER
        })
      )
      return
    }
    if (models.some((m) => m.id.toLowerCase() === id.toLowerCase())) {
      toast.error(t('pelago.modelFabric.models.duplicate', 'Model ID already exists.'))
      return
    }
    mutateDraft((prev) => [
      { id, discovered: false, isRouteGroup: id.toLowerCase().startsWith('group/') },
      ...prev
    ])
    setNewModelId('')
  }

  const openPricing = (entry: ModelFabricModelEntry) => {
    if (pricingModelId === entry.id) {
      setPricingModelId(null)
      return
    }
    setPricingModelId(entry.id)
    const mult = cnyMode ? numericFx : 1
    setInDraft(entry.pricing ? roundDisplayPrice(entry.pricing.inputPer1MUsd * mult) : '')
    setOutDraft(entry.pricing ? roundDisplayPrice(entry.pricing.outputPer1MUsd * mult) : '')
    setCacheDraft(
      entry.pricing?.cacheReadPer1MUsd !== undefined
        ? roundDisplayPrice(entry.pricing.cacheReadPer1MUsd * mult)
        : ''
    )
  }

  const toggleCurrencyMode = () => {
    const nextCny = !cnyMode
    const convertField = (raw: string): string => {
      const parsed = parseNonNegPriceInput(raw)
      if (typeof parsed !== 'number') {
        return raw
      }
      return roundDisplayPrice(nextCny ? parsed * numericFx : parsed / numericFx)
    }
    if (pricingModelId !== null) {
      setInDraft(convertField(inDraft))
      setOutDraft(convertField(outDraft))
      setCacheDraft(convertField(cacheDraft))
    }
    setCnyMode(nextCny)
  }

  const applyPricing = (modelId: string) => {
    const rawIn = parseNonNegPriceInput(inDraft)
    const rawOut = parseNonNegPriceInput(outDraft)
    const rawCache = parseNonNegPriceInput(cacheDraft)
    const invalidMsg = t(
      'pelago.modelFabric.models.invalidPrice',
      'Enter valid non-negative prices (0 to 10,000 USD per 1M tokens).'
    )
    if (rawIn === 'invalid' || rawOut === 'invalid' || rawCache === 'invalid') {
      toast.error(invalidMsg)
      return
    }
    if (rawIn === 'empty' && rawOut === 'empty' && rawCache === 'empty') {
      mutateDraft((prev) => prev.map((m) => (m.id === modelId ? { ...m, pricing: undefined } : m)))
      setPricingModelId(null)
      return
    }
    const maxRaw = cnyMode ? MAX_USD_PER_1M * numericFx : MAX_USD_PER_1M
    const rawInVal = rawIn === 'empty' ? 0 : rawIn
    const rawOutVal = rawOut === 'empty' ? 0 : rawOut
    if (rawInVal > maxRaw || rawOutVal > maxRaw || (rawCache !== 'empty' && rawCache > maxRaw)) {
      toast.error(invalidMsg)
      return
    }
    const toUsd = (val: number) => (cnyMode ? cnyPer1MToUsd(val, numericFx) : val)
    const inputUsd = toUsd(rawInVal)
    const outputUsd = toUsd(rawOutVal)
    const cacheUsd = rawCache === 'empty' ? undefined : toUsd(rawCache)
    const pricing = {
      inputPer1MUsd: inputUsd,
      outputPer1MUsd: outputUsd,
      ...(cacheUsd !== undefined ? { cacheReadPer1MUsd: cacheUsd } : {})
    }
    mutateDraft((prev) => prev.map((m) => (m.id === modelId ? { ...m, pricing } : m)))
    setPricingModelId(null)
  }

  const handleSave = () => {
    setBusy(true)
    void runWithFinally(
      async () => {
        try {
          const res = await replaceModelFabricModels(provider.id, models, target)
          setDirty(false)
          setDraft(res.provider.models)
          onUpdated(res.provider)
          toast.success(t('pelago.modelFabric.models.saved', 'Model list saved.'))
        } catch (err: unknown) {
          toast.error(
            err instanceof Error
              ? err.message
              : t('pelago.modelFabric.models.saveFailed', 'Could not save model list.')
          )
        }
      },
      () => setBusy(false)
    )
  }

  const routeGroups = models.filter((m) => m.isRouteGroup).length

  return (
    <section className="space-y-2.5 rounded-xl border border-border bg-card/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-foreground">
          <Layers className="size-3.5 text-muted-foreground" aria-hidden />
          <span>{t('pelago.modelFabric.models.title', 'Models & Pricing')}</span>
          <Badge variant="outline">
            <span className="text-3xs tabular-nums">{models.length}</span>
          </Badge>
          {routeGroups > 0 ? (
            <Badge variant="secondary">
              <span className="text-3xs tabular-nums">
                {t('pelago.modelFabric.models.routeGroupCount', '{{count}} route groups', {
                  count: routeGroups
                })}
              </span>
            </Badge>
          ) : null}
        </div>
        {dirty ? (
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={isLocked}
              onClick={() => {
                setDraft(provider.models)
                setDirty(false)
              }}
            >
              {t('pelago.common.cancel', 'Cancel')}
            </Button>
            <Button type="button" size="xs" disabled={isLocked} onClick={handleSave}>
              {t('pelago.modelFabric.models.saveBtn', 'Save models')}
            </Button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <form onSubmit={handleAddModel} className="flex min-w-0 flex-1 items-center gap-1.5">
          <div className="min-w-0 flex-1">
            <Input
              density="compact"
              spellCheck={false}
              disabled={isLocked}
              aria-label={t('pelago.modelFabric.models.addInputAria', 'New model ID')}
              value={newModelId}
              placeholder={t(
                'pelago.modelFabric.models.addPlaceholder',
                'Add model ID (e.g. deepseek-chat)'
              )}
              onChange={(e) => setNewModelId(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            size="xs"
            variant="secondary"
            disabled={isLocked || !newModelId.trim()}
          >
            <Plus className="size-3.5" aria-hidden />
            <span>{t('pelago.modelFabric.models.addBtn', 'Add')}</span>
          </Button>
        </form>
        {models.length > 6 ? (
          <div className="relative w-36">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3 -translate-y-1/2 text-muted-foreground" />
            <Input
              density="compact"
              inset="leadingIcon"
              aria-label={t('pelago.modelFabric.models.filterInputAria', 'Filter models')}
              value={search}
              placeholder={t('pelago.modelFabric.models.filterPlaceholder', 'Filter…')}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        ) : null}
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-md border border-dashed border-border/80 px-3 py-2 text-2xs text-muted-foreground">
          {models.length === 0
            ? t(
                'pelago.modelFabric.models.empty',
                'No models yet. Click Sync /v1/models above or add a model ID manually.'
              )
            : t('pelago.modelFabric.models.noMatch', 'No models match your filter.')}
        </div>
      ) : (
        <div className="scrollbar-sleek max-h-56 divide-y divide-border/70 overflow-y-auto rounded-md border border-border/80 bg-background/60">
          {filtered.map((entry) => (
            <div key={entry.id} className="space-y-1.5 px-2.5 py-1.5">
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
                  <Select
                    value={entry.tier ?? TIER_UNSET}
                    disabled={isLocked}
                    onValueChange={(val) =>
                      mutateDraft((prev) =>
                        prev.map((m) =>
                          m.id === entry.id
                            ? { ...m, tier: val === TIER_UNSET ? undefined : parseTier(val) }
                            : m
                        )
                      )
                    }
                  >
                    <SelectTrigger
                      size="xs"
                      density="compact"
                      className="w-24"
                      aria-label={t(
                        'pelago.modelFabric.models.tierSelectAria',
                        'Tier for {{model}}',
                        { model: entry.id }
                      )}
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
                    aria-expanded={pricingModelId === entry.id}
                    disabled={isLocked}
                    onClick={() => openPricing(entry)}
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
                    onClick={() => mutateDraft((prev) => prev.filter((m) => m.id !== entry.id))}
                  >
                    <Trash2 className="size-3 text-muted-foreground" />
                  </Button>
                </div>
              </div>
              {pricingModelId === entry.id ? (
                <PelagoModelFabricPricingEditor
                  cnyMode={cnyMode}
                  fxRate={fxRate}
                  numericFx={numericFx}
                  inDraft={inDraft}
                  outDraft={outDraft}
                  cacheDraft={cacheDraft}
                  onFxRateChange={setFxRate}
                  onToggleCurrency={toggleCurrencyMode}
                  onInChange={setInDraft}
                  onOutChange={setOutDraft}
                  onCacheChange={setCacheDraft}
                  onApply={() => applyPricing(entry.id)}
                />
              ) : null}
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
