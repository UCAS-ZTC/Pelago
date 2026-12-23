// Editable provider model list with immediate persistence, debounced search & 50-row pagination.
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Layers, Plus, Search } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { runWithFinally } from '@/lib/run-with-finally'
import { getModelFabricPreset } from '../../../../../../shared/model-fabric/model-fabric-presets'
import {
  MODEL_FABRIC_DEFAULT_USD_TO_CNY_RATE,
  MODEL_FABRIC_MAX_MODELS_PER_PROVIDER,
  type ModelFabricModelEntry,
  type ModelFabricProvider
} from '../../../../../../shared/model-fabric/model-fabric-schemas'
import type { PelagoModelTier } from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import { replaceModelFabricModels } from './pelago-model-fabric-client'
import { clearGlobalDefaultModelFabricIf } from './PelagoModelFabricDefaultStrip'
import { providerNeedsApiKey } from './pelago-model-fabric-labels'
import { PelagoModelFabricModelRow } from './PelagoModelFabricModelRow'
import {
  isContextDraftDirty,
  resolveModelContextDraft,
  toolSupportToDraft,
  type ToolSupportDraft
} from './PelagoModelFabricContextEditor'
import {
  convertPriceFieldCurrency,
  resolveModelPricingDraft,
  roundDisplayPrice
} from './PelagoModelFabricPricingEditor'
import { useDebouncedValue } from './use-pelago-unsaved-confirm'
import type { ZtcSharedRuntimeTarget } from './ztc-shared-bot-client'

const MODEL_LIST_PAGE_SIZE = 50

function isPricingDraftDirty(
  entry: ModelFabricModelEntry | null,
  inDraft: string,
  outDraft: string,
  cacheDraft: string,
  cnyMode: boolean,
  numericFx: number
): boolean {
  if (!entry) {
    return false
  }
  const mult = cnyMode ? numericFx : 1
  const baseIn = entry.pricing ? roundDisplayPrice(entry.pricing.inputPer1MUsd * mult) : ''
  const baseOut = entry.pricing ? roundDisplayPrice(entry.pricing.outputPer1MUsd * mult) : ''
  const baseCache =
    entry.pricing?.cacheReadPer1MUsd !== undefined
      ? roundDisplayPrice(entry.pricing.cacheReadPer1MUsd * mult)
      : ''
  return inDraft.trim() !== baseIn || outDraft.trim() !== baseOut || cacheDraft.trim() !== baseCache
}

export function PelagoModelFabricModelList({
  provider,
  target,
  disabled,
  onDirtyChange,
  onUpdated
}: {
  provider: ModelFabricProvider
  target?: ZtcSharedRuntimeTarget
  disabled?: boolean
  onDirtyChange?: (dirty: boolean) => void
  onUpdated: (next: ModelFabricProvider) => void
}): React.JSX.Element {
  const t = useTranslate()
  const preset = getModelFabricPreset(provider.presetId)
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 150)
  const [newModelId, setNewModelId] = useState('')
  const [busy, setBusy] = useState(false)
  const [cnyMode, setCnyMode] = useState(preset.suggestedCurrency === 'CNY')
  const [fxRate, setFxRate] = useState(String(MODEL_FABRIC_DEFAULT_USD_TO_CNY_RATE))
  const [pricingModelId, setPricingModelId] = useState<string | null>(null)
  const [contextModelId, setContextModelId] = useState<string | null>(null)
  const [ctxDraft, setCtxDraft] = useState('')
  const [toolsDraft, setToolsDraft] = useState<ToolSupportDraft>('auto')
  const [inDraft, setInDraft] = useState('')
  const [outDraft, setOutDraft] = useState('')
  const [cacheDraft, setCacheDraft] = useState('')
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const models = provider.models
  const isLocked = Boolean(disabled || busy)
  const numericFx =
    Number.isFinite(Number(fxRate)) && Number(fxRate) > 0
      ? Number(fxRate)
      : MODEL_FABRIC_DEFAULT_USD_TO_CNY_RATE
  const pricingEntry = pricingModelId
    ? (models.find((m) => m.id === pricingModelId) ?? null)
    : null
  const contextEntry = contextModelId
    ? (models.find((m) => m.id === contextModelId) ?? null)
    : null
  const isDirty =
    newModelId.trim().length > 0 ||
    isPricingDraftDirty(pricingEntry, inDraft, outDraft, cacheDraft, cnyMode, numericFx) ||
    isContextDraftDirty(contextEntry, ctxDraft, toolsDraft)

  useEffect(() => {
    onDirtyChange?.(isDirty)
  }, [isDirty, onDirtyChange])

  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange])

  const filtered = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase()
    const base = q
      ? models.filter(
          (m) => m.id.toLowerCase().includes(q) || m.displayName?.toLowerCase().includes(q)
        )
      : models
    return [...base].toSorted(
      (a, b) => Number(Boolean(b.isRouteGroup)) - Number(Boolean(a.isRouteGroup))
    )
  }, [models, debouncedSearch])

  const filterKey = `${provider.id}:${debouncedSearch}`
  const [pageState, setPageState] = useState<{ key: string; limit: number }>({
    key: filterKey,
    limit: MODEL_LIST_PAGE_SIZE
  })
  const visibleLimit = pageState.key === filterKey ? pageState.limit : MODEL_LIST_PAGE_SIZE
  const visibleModels = useMemo(() => filtered.slice(0, visibleLimit), [filtered, visibleLimit])
  const remainingModels = filtered.length - visibleModels.length

  const persistModels = (
    nextModels: ModelFabricModelEntry[],
    onSuccess?: () => void
  ): void => {
    setBusy(true)
    void runWithFinally(
      async () => {
        try {
          const res = await replaceModelFabricModels(provider.id, nextModels, target)
          if (!target || target.kind === 'local') {
            clearGlobalDefaultModelFabricIf(
              (cur) =>
                cur.providerId === provider.id &&
                !res.provider.models.some(
                  (m) => m.id.toLowerCase() === cur.modelId.toLowerCase() && m.enabled !== false
                )
            )
          }
          if (!mountedRef.current) {
            return
          }
          onSuccess?.()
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
      () => {
        if (mountedRef.current) {
          setBusy(false)
        }
      }
    )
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
    const nextEntry: ModelFabricModelEntry = {
      id,
      discovered: false,
      isRouteGroup: id.toLowerCase().startsWith('group/')
    }
    persistModels([nextEntry, ...models], () => setNewModelId(''))
  }

  const openPricing = (entry: ModelFabricModelEntry) => {
    if (pricingModelId === entry.id) {
      setPricingModelId(null)
      return
    }
    setContextModelId(null)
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

  const openContext = (entry: ModelFabricModelEntry) => {
    if (contextModelId === entry.id) {
      setContextModelId(null)
      return
    }
    setPricingModelId(null)
    setContextModelId(entry.id)
    setCtxDraft(entry.contextWindow ? String(entry.contextWindow) : '')
    setToolsDraft(toolSupportToDraft(entry.supportsTools))
  }

  const applyContext = (modelId: string) => {
    const result = resolveModelContextDraft({
      ctxDraft,
      toolsDraft,
      invalidMsg: t(
        'pelago.modelFabric.models.invalidContext',
        'Enter a valid integer context window (512 to 10,000,000 tokens), or leave blank for Auto.'
      )
    })
    if (result.kind === 'error') {
      toast.error(result.message)
      return
    }
    const nextModels = models.map((m) =>
      m.id === modelId
        ? {
            ...m,
            contextWindow: result.contextWindow,
            supportsTools: result.supportsTools
          }
        : m
    )
    persistModels(nextModels, () => setContextModelId(null))
  }

  const toggleCurrencyMode = () => {
    const nextCny = !cnyMode
    if (pricingModelId !== null) {
      setInDraft(convertPriceFieldCurrency(inDraft, nextCny, numericFx))
      setOutDraft(convertPriceFieldCurrency(outDraft, nextCny, numericFx))
      setCacheDraft(convertPriceFieldCurrency(cacheDraft, nextCny, numericFx))
    }
    setCnyMode(nextCny)
  }

  const applyPricing = (modelId: string) => {
    const result = resolveModelPricingDraft({
      inDraft,
      outDraft,
      cacheDraft,
      cnyMode,
      numericFx,
      invalidMsg: t(
        'pelago.modelFabric.models.invalidPrice',
        'Enter valid non-negative prices (0 to 10,000 USD per 1M tokens).'
      )
    })
    if (result.kind === 'error') {
      toast.error(result.message)
      return
    }
    const nextModels = models.map((m) =>
      m.id === modelId ? { ...m, pricing: result.kind === 'set' ? result.pricing : undefined } : m
    )
    persistModels(nextModels, () => setPricingModelId(null))
  }

  const routeGroups = models.filter((m) => m.isRouteGroup).length
  const showDefaultPin =
    (!target || target.kind === 'local') && provider.enabled && !providerNeedsApiKey(provider)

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
          <div className="relative w-full sm:w-44">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3 -translate-y-1/2 text-muted-foreground" />
            <Input
              density="compact"
              inset="leadingIcon"
              data-pelago-filter-input="true"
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
        <div className="space-y-2">
          <div className="scrollbar-sleek max-h-56 divide-y divide-border/70 overflow-y-auto rounded-md border border-border/80 bg-background/60">
            {visibleModels.map((entry) => (
              <PelagoModelFabricModelRow
                key={entry.id}
                provider={provider}
                entry={entry}
                showDefaultPin={showDefaultPin}
                isLocked={isLocked}
                pricingOpen={pricingModelId === entry.id}
                contextOpen={contextModelId === entry.id}
                ctxDraft={ctxDraft}
                toolsDraft={toolsDraft}
                cnyMode={cnyMode}
                fxRate={fxRate}
                numericFx={numericFx}
                inDraft={inDraft}
                outDraft={outDraft}
                cacheDraft={cacheDraft}
                onTierChange={(modelId, tier: PelagoModelTier | undefined) =>
                  persistModels(models.map((m) => (m.id === modelId ? { ...m, tier } : m)))
                }
                onTogglePricing={openPricing}
                onToggleContext={openContext}
                onRemove={(modelId) => {
                  const nextModels = models.filter((m) => m.id !== modelId)
                  persistModels(nextModels, () => {
                    if (pricingModelId === modelId) {
                      setPricingModelId(null)
                    }
                    if (contextModelId === modelId) {
                      setContextModelId(null)
                    }
                  })
                }}
                onCtxChange={setCtxDraft}
                onToolsChange={setToolsDraft}
                onApplyContext={applyContext}
                onFxRateChange={setFxRate}
                onToggleCurrency={toggleCurrencyMode}
                onInChange={setInDraft}
                onOutChange={setOutDraft}
                onCacheChange={setCacheDraft}
                onApplyPricing={applyPricing}
              />
            ))}
          </div>
          {remainingModels > 0 ? (
            <div className="flex items-center justify-between gap-2 text-3xs text-muted-foreground">
              <span className="font-mono tabular-nums">
                {t('pelago.modelFabric.models.showingCount', 'Showing {{shown}} / {{total}}', {
                  shown: visibleModels.length,
                  total: filtered.length
                })}
              </span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() =>
                  setPageState({ key: filterKey, limit: visibleLimit + MODEL_LIST_PAGE_SIZE })
                }
              >
                {t('pelago.modelFabric.models.showMore', 'Show more ({{remaining}} remaining)', {
                  remaining: remainingModels
                })}
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </section>
  )
}
