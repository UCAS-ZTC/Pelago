// Searchable popover menu for PelagoBotModelFabricPicker (handles 200+ OpenRouter models effortlessly).
import React, { useMemo, useState } from 'react'
import { Check, Search, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  modelFabricProtocolLabel,
  modelFabricRouteStrategyLabel
} from '@/components/settings/bots/ztc-shared/pelago-model-fabric-labels'
import { useDebouncedValue } from '@/components/settings/bots/ztc-shared/use-pelago-unsaved-confirm'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricProvider,
  type ModelFabricRouteGroup,
  type ModelFabricSelection
} from '../../../../shared/model-fabric/model-fabric-schemas'
import {
  CUSTOM_PREFIX,
  NATIVE_VALUE,
  encodeBotModelFabricSelection
} from './pelago-bot-model-fabric-helpers'

const PROVIDER_MODEL_CAP = 40

export function PelagoBotModelFabricPickerMenu({
  selectValue,
  defaultOptionLabel,
  unknownOptionLabel,
  value,
  knownSelected,
  enabledGroups,
  enabledProviders,
  onSelect
}: {
  selectValue: string
  defaultOptionLabel: string
  unknownOptionLabel: string | null
  value: ModelFabricSelection | null | undefined
  knownSelected: boolean
  enabledGroups: readonly ModelFabricRouteGroup[]
  enabledProviders: readonly ModelFabricProvider[]
  onSelect: (encoded: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 120)
  const [expandedProviders, setExpandedProviders] = useState<ReadonlySet<string>>(() => new Set())
  const q = debouncedSearch.trim().toLowerCase()

  const showNative = !q || defaultOptionLabel.toLowerCase().includes(q)
  const filteredGroups = useMemo(() => {
    if (!q) {
      return enabledGroups
    }
    return enabledGroups.filter(
      (g) =>
        g.label.toLowerCase().includes(q) ||
        g.id.toLowerCase().includes(q) ||
        modelFabricRouteStrategyLabel(t, g.strategy).toLowerCase().includes(q)
    )
  }, [enabledGroups, q, t])

  const filteredProviders = useMemo(() => {
    return enabledProviders
      .map((provider) => {
        const providerMatches =
          !q ||
          provider.label.toLowerCase().includes(q) ||
          provider.id.toLowerCase().includes(q) ||
          provider.protocol.toLowerCase().includes(q)
        const matchingModels = q
          ? provider.models.filter(
              (m) =>
                providerMatches ||
                m.id.toLowerCase().includes(q) ||
                (m.displayName?.toLowerCase().includes(q) ?? false)
            )
          : provider.models
        const showCustom = providerMatches
        if (matchingModels.length === 0 && !showCustom) {
          return null
        }
        return {
          provider,
          groups: matchingModels.filter((m) => m.isRouteGroup),
          normals: matchingModels.filter((m) => !m.isRouteGroup),
          showCustom
        }
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
  }, [enabledProviders, q])

  const hasAnyMatches =
    showNative ||
    Boolean(value && !knownSelected && !q) ||
    filteredGroups.length > 0 ||
    filteredProviders.length > 0

  const renderItem = (encoded: string, label: string, key: string) => {
    const selected = selectValue === encoded
    return (
      <button
        key={key}
        type="button"
        role="option"
        aria-selected={selected}
        onClick={() => onSelect(encoded)}
        className={cn(
          'flex w-full items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent hover:text-accent-foreground',
          selected && 'bg-accent/70 font-medium text-accent-foreground'
        )}
      >
        <span className="min-w-0 truncate">{label}</span>
        {selected ? <Check className="size-3.5 shrink-0 text-primary" aria-hidden /> : null}
      </button>
    )
  }

  return (
    <div className="flex flex-col">
      <div className="flex items-center gap-1.5 border-b border-border px-2 py-1.5">
        <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <Input
          autoFocus
          surface="embedded"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('pelago.modelFabric.picker.searchPlaceholder', 'Search provider or model…')}
          aria-label={t('pelago.modelFabric.picker.searchPlaceholder', 'Search provider or model…')}
          className="h-6"
        />
        {search ? (
          <button
            type="button"
            aria-label={t('pelago.briefing.filterClearSearch', 'Clear search')}
            onClick={() => setSearch('')}
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="size-3" aria-hidden />
          </button>
        ) : null}
      </div>

      <div
        role="listbox"
        className="scrollbar-sleek max-h-72 overflow-y-auto p-1"
      >
        {!hasAnyMatches ? (
          <p className="px-2 py-4 text-center text-2xs text-muted-foreground">
            {t('pelago.modelFabric.models.noMatch', 'No models match your filter.')}
          </p>
        ) : null}

        {showNative ? renderItem(NATIVE_VALUE, defaultOptionLabel, NATIVE_VALUE) : null}

        {value && !knownSelected && unknownOptionLabel && !q
          ? renderItem(
              encodeBotModelFabricSelection(value.providerId, value.modelId),
              unknownOptionLabel,
              `unknown:${value.providerId}:${value.modelId}`
            )
          : null}

        {filteredGroups.length > 0 ? (
          <div className="mt-1 border-t border-border/60 pt-1">
            <div className="px-2 py-1 text-3xs font-semibold text-muted-foreground">
              {t('pelago.modelFabric.groups.pickerHeading', 'Route Groups')}
            </div>
            {filteredGroups.map((group) =>
              renderItem(
                encodeBotModelFabricSelection(PELAGO_ROUTE_GROUP_PROVIDER_ID, group.id),
                `${group.label} · ${modelFabricRouteStrategyLabel(t, group.strategy)}`,
                `rg:${group.id}`
              )
            )}
          </div>
        ) : null}

        {filteredProviders.map(({ provider, groups, normals, showCustom }) => {
          const expanded = expandedProviders.has(provider.id) || Boolean(q)
          const selectedIdx =
            !expanded && normals.length > PROVIDER_MODEL_CAP
              ? normals.findIndex(
                  (m) => encodeBotModelFabricSelection(provider.id, m.id) === selectValue
                )
              : -1
          const visibleNormals = expanded
            ? normals
            : selectedIdx >= PROVIDER_MODEL_CAP
              ? [normals[selectedIdx]!, ...normals.slice(0, PROVIDER_MODEL_CAP - 1)]
              : normals.slice(0, PROVIDER_MODEL_CAP)
          const hiddenCount = normals.length - visibleNormals.length
          return (
            <div key={provider.id} className="mt-1 border-t border-border/60 pt-1">
              <div className="flex items-center justify-between gap-2 px-2 py-1 text-3xs font-semibold text-muted-foreground">
                <span className="truncate">{provider.label}</span>
                <span className="shrink-0 font-normal">
                  {modelFabricProtocolLabel(t, provider.protocol)}
                </span>
              </div>
              {groups.map((m) =>
                renderItem(
                  encodeBotModelFabricSelection(provider.id, m.id),
                  `${m.id} · ${t('pelago.modelFabric.models.routeGroupBadge', 'Route group')}`,
                  `${provider.id}:g:${m.id}`
                )
              )}
              {visibleNormals.map((m) =>
                renderItem(
                  encodeBotModelFabricSelection(provider.id, m.id),
                  m.displayName ? `${m.displayName} (${m.id})` : m.id,
                  `${provider.id}:m:${m.id}`
                )
              )}
              {hiddenCount > 0 ? (
                <div className="px-2 py-1">
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost-muted"
                    className="h-6 w-full justify-center"
                    onClick={() =>
                      setExpandedProviders((prev) => new Set([...prev, provider.id]))
                    }
                  >
                    {t('pelago.modelFabric.picker.showMoreModels', 'Show {{count}} more models…', {
                      count: hiddenCount
                    })}
                  </Button>
                </div>
              ) : null}
              {showCustom
                ? renderItem(
                    `${CUSTOM_PREFIX}${provider.id}`,
                    t('pelago.modelFabric.picker.customModelId', 'Enter custom model ID…'),
                    `${provider.id}:custom`
                  )
                : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}
