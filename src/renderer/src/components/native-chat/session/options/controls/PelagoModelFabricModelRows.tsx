// Shared scrollable Route Groups & Providers model list used by PelagoModelFabricPrimaryPane and PelagoModelFabricInlineSection.
import React from 'react'
import { Check, GitFork, KeyRound, Star } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import {
  modelFabricProtocolLabel,
  modelFabricRouteStrategyLabel
} from '@/components/settings/bots/ztc-shared/pelago-model-fabric-labels'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  modelFabricSelectionsEqual,
  type ModelFabricProtocol,
  type ModelFabricSelectionRef
} from '../../../../../../../shared/model-fabric/model-fabric-identifiers'
import {
  PELAGO_ROUTE_GROUP_PROVIDER_ID,
  type ModelFabricModelEntry,
  type ModelFabricProvider,
  type ModelFabricRouteGroup
} from '../../../../../../../shared/model-fabric/model-fabric-schemas'
import { resolveRouteGroupFirstReadyProtocol } from '../../../../../../../shared/model-fabric/model-fabric-readiness'

export function PelagoModelFabricModelRows({
  allProviders,
  filteredGroups,
  filteredProviders,
  activeSelection,
  globalDefault = null,
  disabled,
  loading = false,
  totalItems = 0,
  showKeyCount = false,
  maxHeightClassName = 'max-h-44',
  onPick
}: {
  allProviders: readonly ModelFabricProvider[]
  filteredGroups: readonly ModelFabricRouteGroup[]
  filteredProviders: readonly { provider: ModelFabricProvider; models: ModelFabricModelEntry[] }[]
  activeSelection: ModelFabricSelectionRef | null
  globalDefault?: ModelFabricSelectionRef | null
  disabled?: boolean
  loading?: boolean
  totalItems?: number
  showKeyCount?: boolean
  maxHeightClassName?: string
  onPick: (protocol: ModelFabricProtocol, selection: ModelFabricSelectionRef) => void
}): React.JSX.Element {
  const t = useTranslate()

  return (
    <div className={cn('scrollbar-sleek space-y-1.5 overflow-y-auto pr-0.5', maxHeightClassName)}>
      {filteredGroups.length > 0 ? (
        <div className="space-y-0.5">
          <div className="flex items-center gap-1 px-1 text-3xs font-medium text-muted-foreground">
            <GitFork className="size-3" aria-hidden />
            <span>{t('pelago.modelFabric.groups.pickerHeading', 'Route Groups')}</span>
          </div>
          {filteredGroups.map((group) => {
            const sel: ModelFabricSelectionRef = {
              providerId: PELAGO_ROUTE_GROUP_PROVIDER_ID,
              modelId: group.id
            }
            const active = modelFabricSelectionsEqual(activeSelection, sel)
            const isGlobalDef = modelFabricSelectionsEqual(globalDefault, sel)
            const firstProto = resolveRouteGroupFirstReadyProtocol(group, allProviders)
            return (
              <button
                key={group.id}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => onPick(firstProto, sel)}
                className={cn(
                  'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  active && 'bg-accent/70 font-medium'
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span className="truncate">{group.label}</span>
                  <Badge variant="outline">
                    <span className="text-3xs">
                      {modelFabricRouteStrategyLabel(t, group.strategy)}
                    </span>
                  </Badge>
                  {isGlobalDef ? (
                    <Star
                      className="size-3 shrink-0 fill-current text-primary"
                      aria-label={t('pelago.modelFabric.default.badge', 'Default')}
                    />
                  ) : null}
                </span>
                {active ? <Check className="size-3.5 shrink-0" aria-hidden /> : null}
              </button>
            )
          })}
        </div>
      ) : null}

      {filteredProviders.map(({ provider, models }) => {
        const keyCount = provider.keys.filter((k) => k.enabled).length
        return (
          <div key={provider.id} className="space-y-0.5">
            <div className="flex items-center justify-between gap-2 px-1 text-3xs font-medium text-muted-foreground">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate">{provider.label}</span>
                {showKeyCount && provider.authHeaderMode !== 'none' ? (
                  <span className="inline-flex shrink-0 items-center gap-0.5 tabular-nums">
                    <KeyRound className="size-2.5" aria-hidden />
                    {keyCount}
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 font-normal">
                {modelFabricProtocolLabel(t, provider.protocol)}
              </span>
            </div>
            {models.map((m) => {
              const sel: ModelFabricSelectionRef = { providerId: provider.id, modelId: m.id }
              const active = modelFabricSelectionsEqual(activeSelection, sel)
              const isGlobalDef = modelFabricSelectionsEqual(globalDefault, sel)
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={disabled}
                  aria-pressed={active}
                  onClick={() => onPick(provider.protocol, sel)}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    active && 'bg-accent/70 font-medium'
                  )}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="min-w-0 truncate">
                      {m.displayName ? `${m.displayName} ` : ''}
                      <span className="font-mono text-2xs text-muted-foreground">{m.id}</span>
                    </span>
                    {isGlobalDef ? (
                      <Star
                        className="size-3 shrink-0 fill-current text-primary"
                        aria-label={t('pelago.modelFabric.default.badge', 'Default')}
                      />
                    ) : null}
                  </span>
                  {active ? <Check className="size-3.5 shrink-0" aria-hidden /> : null}
                </button>
              )
            })}
          </div>
        )
      })}

      {filteredGroups.length === 0 && filteredProviders.length === 0 ? (
        <div className="px-2 py-1.5 text-2xs text-muted-foreground">
          {loading && totalItems === 0
            ? t('common.loading', 'Loading…')
            : t('pelago.modelFabric.inline.noMatches', 'No custom models match your filter.')}
        </div>
      ) : null}
    </div>
  )
}
