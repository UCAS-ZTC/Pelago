// Searchable, filterable table of discovered & custom models with inline tier, specialty, billing, and note editing.
import React, { useMemo, useState } from 'react'
import { Plus, RefreshCw, Search, Trash2 } from 'lucide-react'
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
import { tuiAgentDisplayName } from '../../../../../../shared/agent-launch/catalog/tui-agent-display-names'
import {
  PELAGO_MODEL_TIERS,
  type PelagoModelCatalogEntry,
  type PelagoModelClassificationOverride,
  type PelagoModelTier
} from '../../../../../../shared/ztc-bots/pelago-model-registry-schema'
import { pelagoTierLabel } from './pelago-model-registry-labels'
import { PelagoModelCatalogRow, type ModelRowPatch } from './PelagoModelCatalogRow'
import { useDebouncedValue } from './use-pelago-unsaved-confirm'

const CATALOG_PAGE_SIZE = 50

type TierFilter = 'all' | PelagoModelTier | 'custom' | 'new'

function joinDisplayPath(base: string, child: string): string {
  const sep = base.includes('\\') ? '\\' : '/'
  return `${base.replace(/[\\/]+$/, '')}${sep}${child}`
}

export function PelagoModelCatalogTable({
  entries,
  globRules,
  newDiscoveryCount,
  folder,
  loading,
  busy,
  offline,
  onPatchRow,
  onResetPattern,
  onRefresh,
  onOpenAddCustom
}: {
  entries: readonly PelagoModelCatalogEntry[]
  globRules: readonly PelagoModelClassificationOverride[]
  newDiscoveryCount: number
  folder?: string
  loading: boolean
  busy: boolean
  offline?: boolean
  onPatchRow: (entry: PelagoModelCatalogEntry, patch: ModelRowPatch) => void
  onResetPattern: (pattern: string) => void
  onRefresh: () => void
  onOpenAddCustom: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [search, setSearch] = useState('')
  const debouncedSearch = useDebouncedValue(search, 150)
  const [agentFilter, setAgentFilter] = useState('all')
  const [tierFilter, setTierFilter] = useState<TierFilter>('all')

  const presentAgents = useMemo(() => {
    const set = new Set(entries.map((e) => e.agent))
    return [...set].toSorted((a, b) =>
      (tuiAgentDisplayName(a) ?? a).localeCompare(tuiAgentDisplayName(b) ?? b)
    )
  }, [entries])

  // Clamp orphaned agent selection after switching hosts or deleting custom entries.
  const effectiveAgentFilter =
    agentFilter === 'all' || (presentAgents as readonly string[]).includes(agentFilter)
      ? agentFilter
      : 'all'

  const filteredEntries = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase()
    return entries.filter((entry) => {
      if (effectiveAgentFilter !== 'all' && entry.agent !== effectiveAgentFilter) {
        return false
      }
      if (tierFilter === 'custom' && entry.source === 'default') {
        return false
      }
      if (tierFilter === 'new' && !entry.isNewDiscovery) {
        return false
      }
      if (
        tierFilter !== 'all' &&
        tierFilter !== 'custom' &&
        tierFilter !== 'new' &&
        entry.tier !== tierFilter
      ) {
        return false
      }
      if (!q) {
        return true
      }
      return (
        entry.key.toLowerCase().includes(q) ||
        entry.displayName.toLowerCase().includes(q) ||
        (tuiAgentDisplayName(entry.agent) ?? entry.agent).toLowerCase().includes(q) ||
        (entry.note?.toLowerCase().includes(q) ?? false)
      )
    })
  }, [entries, effectiveAgentFilter, tierFilter, debouncedSearch])

  const filterKey = `${debouncedSearch}:${effectiveAgentFilter}:${tierFilter}`
  const [pageState, setPageState] = useState<{ key: string; limit: number }>({
    key: filterKey,
    limit: CATALOG_PAGE_SIZE
  })
  const visibleLimit = pageState.key === filterKey ? pageState.limit : CATALOG_PAGE_SIZE
  const visibleEntries = useMemo(
    () => filteredEntries.slice(0, visibleLimit),
    [filteredEntries, visibleLimit]
  )
  const remainingEntries = filteredEntries.length - visibleEntries.length

  const overridesDisplayPath = folder
    ? joinDisplayPath(folder, 'model-catalog-overrides.json')
    : null

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3 rounded-xl border border-border bg-card p-4 pelago-surface-card">
      {globRules.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-border/75 bg-muted/20 px-3 py-2 text-2xs pelago-inset-well">
          <span className="font-medium text-muted-foreground">
            {t('ztc.modelRegistry.globRules', 'Wildcard rules:')}
          </span>
          {globRules.map((rule) => (
            <Badge key={rule.pattern} variant="secondary" className="max-w-full">
              <span className="min-w-0 truncate font-mono text-3xs" title={rule.pattern}>
                {rule.pattern} →{' '}
                {rule.tier
                  ? pelagoTierLabel(t, rule.tier)
                  : t('ztc.modelRegistry.inheritTier', 'inherit')}
              </span>
              <button
                type="button"
                disabled={busy || Boolean(offline)}
                aria-label={t('ztc.modelRegistry.deleteRule', 'Delete rule {{pattern}}', {
                  pattern: rule.pattern
                })}
                className="ml-1 inline-flex shrink-0 text-muted-foreground hover:text-destructive"
                onClick={() => onResetPattern(rule.pattern)}
              >
                <Trash2 className="size-2.5" aria-hidden="true" />
              </button>
            </Badge>
          ))}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <div className="flex min-w-44 flex-1 items-center gap-1.5 sm:max-w-sm">
            <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <Input
              value={search}
              placeholder={t(
                'ztc.modelRegistry.searchPlaceholder',
                'Search model, provider, note…'
              )}
              aria-label={t('ztc.modelRegistry.searchPlaceholder', 'Search model, provider, note…')}
              className="h-7"
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <Select value={effectiveAgentFilter} onValueChange={setAgentFilter}>
            <SelectTrigger
              size="sm"
              className="min-w-36 w-auto"
              aria-label={t('ztc.modelRegistry.allHarnesses', 'All providers')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">
                {t('ztc.modelRegistry.allHarnesses', 'All providers')}
              </SelectItem>
              {presentAgents.map((agent) => (
                <SelectItem key={agent} value={agent}>
                  {tuiAgentDisplayName(agent) ?? agent}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={tierFilter} onValueChange={(v) => setTierFilter(v as TierFilter)}>
            <SelectTrigger
              size="sm"
              className="min-w-32 w-auto"
              aria-label={t('ztc.modelRegistry.allTiers', 'All tiers')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t('ztc.modelRegistry.allTiers', 'All tiers')}</SelectItem>
              {PELAGO_MODEL_TIERS.map((tier) => (
                <SelectItem key={tier} value={tier}>
                  {pelagoTierLabel(t, tier)}
                </SelectItem>
              ))}
              <SelectItem value="custom">
                {t('ztc.modelRegistry.filterCustom', 'Customized')}
              </SelectItem>
              <SelectItem value="new">
                {t('ztc.modelRegistry.filterNew', 'Newly discovered ({{count}})', {
                  count: newDiscoveryCount
                })}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={loading || busy || Boolean(offline)}
            onClick={onRefresh}
          >
            <RefreshCw className={loading ? 'size-3 animate-spin' : 'size-3'} aria-hidden="true" />
            {t('ztc.modelRegistry.refreshCatalog', 'Refresh')}
          </Button>
          <Button
            type="button"
            size="xs"
            disabled={busy || Boolean(offline)}
            onClick={onOpenAddCustom}
          >
            <Plus className="size-3" aria-hidden="true" />
            {t('ztc.modelRegistry.addCustom', 'Add custom / glob')}
          </Button>
        </div>
      </div>

      <div className="scrollbar-sleek min-h-[22rem] max-h-[clamp(28rem,68dvh,64rem)] flex-1 overflow-auto rounded-lg border border-border bg-card">
        <table className="w-full border-separate border-spacing-0 text-left">
          <thead className="sticky top-0 z-10 bg-muted text-3xs font-medium text-muted-foreground">
            <tr>
              <th scope="col" className="border-b border-border py-1.5 pr-2 pl-2.5">
                {t('ztc.modelRegistry.col.model', 'Model')}
              </th>
              <th scope="col" className="border-b border-border px-2 py-1.5">
                {t('ztc.modelRegistry.col.tier', 'Tier')}
              </th>
              <th scope="col" className="border-b border-border px-2 py-1.5">
                {t('ztc.modelRegistry.col.specialties', 'Specialties')}
              </th>
              <th scope="col" className="border-b border-border px-2 py-1.5">
                {t('ztc.modelRegistry.col.billing', 'Billing')}
              </th>
              <th scope="col" className="border-b border-border px-2 py-1.5">
                {t('ztc.modelRegistry.col.note', 'Bot note')}
              </th>
              <th scope="col" className="border-b border-border py-1.5 pr-2.5 pl-1 text-right">
                {t('ztc.modelRegistry.col.actions', 'Actions')}
              </th>
            </tr>
          </thead>
          <tbody>
            {filteredEntries.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-6 text-center text-xs text-muted-foreground">
                  {t(
                    'ztc.modelRegistry.emptyTable',
                    'No models match the current filters. Add a custom model or refresh discovery.'
                  )}
                </td>
              </tr>
            ) : (
              visibleEntries.map((entry) => (
                <PelagoModelCatalogRow
                  key={entry.key}
                  entry={entry}
                  busy={busy}
                  offline={offline}
                  onPatch={onPatchRow}
                  onReset={onResetPattern}
                />
              ))
            )}
          </tbody>
        </table>
      </div>
      {remainingEntries > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-muted-foreground">
          <span className="font-mono tabular-nums">
            {t('ztc.modelRegistry.showingCount', 'Showing {{shown}} / {{total}} models', {
              shown: visibleEntries.length,
              total: filteredEntries.length
            })}
          </span>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() =>
              setPageState({ key: filterKey, limit: visibleLimit + CATALOG_PAGE_SIZE })
            }
          >
            {t('ztc.modelRegistry.showMore', 'Show more ({{remaining}} remaining)', {
              remaining: remainingEntries
            })}
          </Button>
        </div>
      ) : null}
      <p className="max-w-[72ch] text-3xs leading-relaxed text-muted-foreground">
        {t(
          'ztc.modelRegistry.ownerOnlyFootnote',
          'Founder editable only. Employees can only inspect permitted models and cannot alter tiers.'
        )}
        {overridesDisplayPath ? (
          <span className="ml-1.5 break-all font-mono opacity-80">({overridesDisplayPath})</span>
        ) : null}
      </p>
    </section>
  )
}
