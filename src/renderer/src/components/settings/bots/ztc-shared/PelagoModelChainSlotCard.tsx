// Reusable searchable primary -> fallback model chain slot card for tiers & specialties.
import React, { useMemo, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { tuiAgentDisplayName } from '../../../../../../shared/agent-launch/catalog/tui-agent-display-names'
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from '../../../../../../shared/model-fabric/model-fabric-routing-schemas'
import {
  PELAGO_MAX_CHAIN_LENGTH,
  type PelagoModelCatalogEntry,
  type PelagoModelRef
} from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import type { PelagoTierPoolSummary } from '../../../../../../shared/ztc-bots/pelago-model-tier-health'
import {
  modelRefKey,
  pelagoHealthDotClass,
  pelagoHealthLabel
} from './pelago-model-registry-labels'

export function PelagoModelChainSlotCard({
  title,
  subtitle,
  accentClass,
  poolHealth,
  chain,
  candidates,
  entryByKey,
  disabled,
  onChange
}: {
  title: string
  subtitle?: string
  accentClass?: string
  poolHealth?: PelagoTierPoolSummary
  chain: readonly PelagoModelRef[]
  candidates: readonly PelagoModelCatalogEntry[]
  entryByKey: ReadonlyMap<string, PelagoModelCatalogEntry>
  disabled: boolean
  onChange: (next: PelagoModelRef[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [pickerOpen, setPickerOpen] = useState(false)
  const [query, setQuery] = useState('')
  const existingKeys = new Set(
    chain.map((ref) => modelRefKey(ref.agent, ref.model, ref.providerId))
  )
  const available = candidates.filter((entry) => !existingKeys.has(entry.key.toLowerCase()))

  const filteredAvailable = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) {
      return available
    }
    return available.filter(
      (entry) =>
        entry.displayName.toLowerCase().includes(q) ||
        entry.key.toLowerCase().includes(q) ||
        (entry.providerId ?? '').toLowerCase().includes(q) ||
        (tuiAgentDisplayName(entry.agent) ?? entry.agent).toLowerCase().includes(q)
    )
  }, [available, query])

  const keyedChain = useMemo(() => {
    const seen = new Map<string, number>()
    return chain.map((ref) => {
      const key = modelRefKey(ref.agent, ref.model, ref.providerId)
      const base = `${key}:${ref.effort ?? ''}`
      const occ = (seen.get(base) ?? 0) + 1
      seen.set(base, occ)
      return { ref, rowKey: `${base}#${occ}`, refKey: key }
    })
  }, [chain])

  const move = (index: number, delta: -1 | 1): void => {
    const target = index + delta
    if (target < 0 || target >= chain.length) {
      return
    }
    const next = [...chain]
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    onChange(next)
  }

  const remove = (index: number): void => {
    onChange(chain.filter((_, i) => i !== index))
  }

  const addEntry = (hit: PelagoModelCatalogEntry): void => {
    if (chain.length >= PELAGO_MAX_CHAIN_LENGTH) {
      return
    }
    onChange([
      ...chain,
      {
        agent: hit.agent,
        ...(hit.providerId ? { providerId: hit.providerId } : {}),
        model: hit.modelId
      }
    ])
    setQuery('')
    setPickerOpen(false)
  }

  return (
    <div className="@container flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-card p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            {accentClass ? (
              <span
                aria-hidden="true"
                className={cn('size-2 shrink-0 rounded-full', accentClass)}
              />
            ) : null}
            <span className="truncate text-xs font-medium text-foreground">{title}</span>
          </div>
          {subtitle ? (
            <p className="mt-0.5 truncate text-3xs text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {poolHealth ? (
            <Badge
              variant={poolHealth.healthyCount > 0 ? 'secondary' : 'outline'}
              data-pelago-tier-pool-health={poolHealth.tier}
            >
              <span
                className={cn(
                  'tabular-nums text-3xs',
                  poolHealth.healthyCount === 0 && 'text-[var(--status-warning-text)]'
                )}
              >
                {t('w35.modelHealth.poolBadge', '{{healthy}}/{{total}} healthy', {
                  healthy: poolHealth.healthyCount,
                  total: poolHealth.totalCount
                })}
              </span>
            </Badge>
          ) : null}
          <Badge variant="outline">
            <span className="tabular-nums text-3xs">{chain.length}</span>
          </Badge>
        </div>
      </div>

      {keyedChain.length === 0 ? (
        <p className="rounded-md border border-dashed border-border/80 px-2 py-1.5 text-3xs text-muted-foreground">
          {t('ztc.modelRegistry.slot.empty', 'Auto-picks healthy models in this tier')}
        </p>
      ) : (
        <ol className="space-y-1">
          {keyedChain.map(({ ref, rowKey, refKey }, pos) => {
            const entry = entryByKey.get(refKey)
            const health = entry?.health ?? 'unknown'
            const healthText = pelagoHealthLabel(t, health)
            const agentLabel = tuiAgentDisplayName(ref.agent) ?? ref.agent
            const modelLabel = entry?.displayName ?? ref.model ?? agentLabel
            return (
              <li
                key={rowKey}
                className="flex min-w-0 items-center gap-1.5 rounded-md border border-border/70 bg-background px-2 py-1 text-2xs"
              >
                <span className="shrink-0 font-mono text-3xs text-muted-foreground tabular-nums">
                  {pos + 1}.
                </span>
                <span
                  role="img"
                  aria-label={healthText}
                  title={healthText}
                  className={cn('size-1.5 shrink-0 rounded-full', pelagoHealthDotClass(health))}
                />
                <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                  {modelLabel}
                </span>
                {ref.providerId ? (
                  <Badge variant="outline">
                    <span className="max-w-[10rem] truncate font-mono text-3xs">
                      {ref.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID
                        ? t('pelago.modelFabric.groupBadge', 'Group')
                        : ref.providerId}
                    </span>
                  </Badge>
                ) : null}
                <span className="hidden shrink-0 text-3xs text-muted-foreground @[18rem]:inline">
                  {agentLabel}
                </span>
                <div className="flex shrink-0 items-center">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={disabled || pos === 0}
                    title={t('ztc.modelRegistry.slot.moveUp', 'Move up')}
                    aria-label={`${t('ztc.modelRegistry.slot.moveUp', 'Move up')}: ${modelLabel}`}
                    onClick={() => move(pos, -1)}
                  >
                    <ArrowUp className="size-3" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={disabled || pos === keyedChain.length - 1}
                    title={t('ztc.modelRegistry.slot.moveDown', 'Move down')}
                    aria-label={`${t('ztc.modelRegistry.slot.moveDown', 'Move down')}: ${modelLabel}`}
                    onClick={() => move(pos, 1)}
                  >
                    <ArrowDown className="size-3" aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    disabled={disabled}
                    title={t('ztc.modelRegistry.slot.remove', 'Remove from chain')}
                    aria-label={`${t('ztc.modelRegistry.slot.remove', 'Remove from chain')}: ${modelLabel}`}
                    onClick={() => remove(pos)}
                  >
                    <X className="size-3" aria-hidden="true" />
                  </Button>
                </div>
              </li>
            )
          })}
        </ol>
      )}

      {available.length > 0 && chain.length < PELAGO_MAX_CHAIN_LENGTH ? (
        <Popover
          open={pickerOpen}
          onOpenChange={(next) => {
            setPickerOpen(next)
            if (!next) {
              setQuery('')
            }
          }}
        >
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              size="xs"
              disabled={disabled}
              aria-label={t('ztc.modelRegistry.slot.addAria', 'Add model to {{slot}}', {
                slot: title
              })}
              className="w-full justify-start"
            >
              <Plus className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate text-muted-foreground">
                {t('ztc.modelRegistry.slot.add', 'Add fallback model…')}
              </span>
            </Button>
          </PopoverTrigger>
          <PopoverContent align="start" collisionPadding={8} className="w-72 max-w-[calc(100vw-1rem)]">
            <div className="space-y-2 p-3">
              <Input
                value={query}
                placeholder={t(
                  'ztc.modelRegistry.searchPlaceholder',
                  'Search model, provider, note…'
                )}
                aria-label={t('ztc.modelRegistry.slot.addAria', 'Add model to {{slot}}', {
                  slot: title
                })}
                className="h-7"
                onChange={(event) => setQuery(event.target.value)}
              />
              <div className="scrollbar-sleek max-h-52 overflow-y-auto">
                {filteredAvailable.length === 0 ? (
                  <p className="px-2 py-3 text-center text-3xs text-muted-foreground">
                    {t('ztc.modelRegistry.slot.emptySearch', 'No models match.')}
                  </p>
                ) : (
                  filteredAvailable.map((entry) => (
                    <button
                      key={entry.key}
                      type="button"
                      onClick={() => addEntry(entry)}
                      className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-2xs hover:bg-accent hover:text-accent-foreground"
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'size-1.5 shrink-0 rounded-full',
                          pelagoHealthDotClass(entry.health)
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {entry.displayName}
                      </span>
                      {entry.providerId ? (
                        <Badge variant="outline">
                          <span className="max-w-[8rem] truncate font-mono text-3xs">
                            {entry.providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID
                              ? t('pelago.modelFabric.groupBadge', 'Group')
                              : entry.providerId}
                          </span>
                        </Badge>
                      ) : null}
                      <span className="shrink-0 text-3xs text-muted-foreground">
                        {tuiAgentDisplayName(entry.agent) ?? entry.agent}
                      </span>
                    </button>
                  ))
                )}
              </div>
            </div>
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  )
}
