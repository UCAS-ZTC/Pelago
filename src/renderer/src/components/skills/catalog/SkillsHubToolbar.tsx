// Unified borderless Company Desk hub toolbar for SkillsPage matching Tools & Integrations visual rhythm.
import { useRef } from 'react'
import { Download, History, Link2, Plus, Search, Share2, Trash2 } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  RailPageMoreMenu,
  RailPagePrimaryButton,
  RailPageRefreshButton,
  RailPageSecondaryButton
} from '@/components/rail-page/RailPageHeader'
import { RailPageFilterButton } from '@/components/rail-page/RailPageToolbar'
import { RailPageSearch } from '@/components/rail-page/RailPageSearch'
import { useTranslate } from '@/i18n/use-translate'
import type { SkillSourceKind } from '../../../../../shared/skills/discovery/skills'
import {
  resultCountLabel,
  shareLinkCountLabel,
  sourceKindLabel
} from '../presentation/skill-display-labels'
import type { SkillAgentOption } from './skill-agent-filter'
import type { SkillSourceInventoryEntry } from './skill-source-inventory'
import type { SkillsFilterState } from './skills-filter'
import type { SkillsPageView } from './skills-page-view'
import { SkillsSourcesPopover } from './SkillsSourcesPopover'

const SOURCE_KINDS: SkillSourceKind[] = ['home', 'repo', 'bundled', 'plugin']

export function SkillsHubToolbar({
  view,
  filters,
  agentOptions,
  sourceCounts,
  sourceEntries,
  scannedSourceCount,
  hostLabel,
  totalCount,
  resultCount,
  linkCount,
  linkCountKnown,
  refreshing,
  deleteSupported,
  deleteUnsupportedReason,
  cloudCompatEnabled,
  onRefresh,
  onStartShare,
  onStartDelete,
  onInstallFromLink,
  onCreateLocalSkill,
  onManageInstalls,
  onOpenSharedLinks,
  onSelectSource,
  onFiltersChange
}: {
  view: SkillsPageView
  filters: SkillsFilterState
  agentOptions: readonly SkillAgentOption[]
  sourceCounts: Record<SkillSourceKind, number>
  sourceEntries: readonly SkillSourceInventoryEntry[]
  scannedSourceCount: number
  hostLabel: string | null
  totalCount: number | null
  resultCount: number
  linkCount: number
  linkCountKnown: boolean
  refreshing: boolean
  deleteSupported: boolean
  deleteUnsupportedReason: string | null
  cloudCompatEnabled: boolean
  onRefresh: () => void
  onStartShare: () => void
  onStartDelete: () => void
  onInstallFromLink: () => void
  onCreateLocalSkill?: () => void
  onManageInstalls: () => void
  onOpenSharedLinks: () => void
  onSelectSource: (next: SkillsFilterState['sourceKind']) => void
  onFiltersChange: (next: SkillsFilterState) => void
}): React.JSX.Element {
  const t = useTranslate()
  const inputRef = useRef<HTMLInputElement>(null)
  const sharedView = view === 'shared'
  const agentFiltered = filters.agent !== 'all'
  const showResultCount = filters.query.trim() !== '' || agentFiltered
  const filtered = showResultCount || filters.sourceKind !== 'all'
  const searchLabel = sharedView
    ? t('auto.components.skills.SkillsPage.searchLinks', 'Search links')
    : t('auto.components.skills.SkillsPage.a68dee6a32', 'Search skills')
  const installLabel = t('auto.components.skills.SkillsPage.aee7b99cc6', 'Install from link')
  const createLocalLabel = t('pelago.skills.createLocalSkill', 'New Skill')
  const shareLabel = t(
    'auto.components.skills.SkillShareSelectionControls.01c5a15e02',
    'Share skills'
  )

  return (
    <div className="flex flex-col gap-2" data-skills-hub-toolbar="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Tabs
            value={sharedView ? 'shared' : filters.sourceKind}
            onValueChange={(next) => {
              if (next === 'shared') {
                onOpenSharedLinks()
                return
              }
              if (
                next === 'all' ||
                next === 'home' ||
                next === 'repo' ||
                next === 'bundled' ||
                next === 'plugin'
              ) {
                onSelectSource(next)
              }
            }}
          >
            <TabsList
              variant="default"
              size="segmented"
              aria-label={t('auto.components.skills.SkillsPage.viewSwitch', 'Show')}
            >
              <TabsTrigger value="all">
                <span>{t('auto.components.skills.SkillsPage.allSources', 'All')}</span>
                {totalCount !== null ? (
                  <span className="ml-1 text-2xs tabular-nums text-muted-foreground">
                    {totalCount}
                  </span>
                ) : null}
              </TabsTrigger>
              {SOURCE_KINDS.map((kind) => (
                <TabsTrigger key={kind} value={kind}>
                  <span>{sourceKindLabel(kind, t)}</span>
                  {totalCount !== null ? (
                    <span className="ml-1 text-2xs tabular-nums text-muted-foreground">
                      {sourceCounts[kind]}
                    </span>
                  ) : null}
                </TabsTrigger>
              ))}
              {cloudCompatEnabled ? (
                <TabsTrigger value="shared">
                  <span>{t('auto.components.skills.SkillsPage.sharedLinks', 'Shared links')}</span>
                  {linkCountKnown ? (
                    <span className="ml-1 text-2xs tabular-nums text-muted-foreground">
                      {linkCount}
                    </span>
                  ) : null}
                </TabsTrigger>
              ) : null}
            </TabsList>
          </Tabs>

          {sourceEntries.length > 0 ? (
            <SkillsSourcesPopover entries={sourceEntries} scannedCount={scannedSourceCount} />
          ) : null}
          {hostLabel ? (
            <span className="min-w-0 truncate text-xs text-muted-foreground" title={hostLabel}>
              {hostLabel}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <RailPageSearch
            inputRef={inputRef}
            hasValue={filters.query !== ''}
            focusTarget="page"
          >
            <div className="relative w-full sm:w-52">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                ref={inputRef}
                value={filters.query}
                onChange={(event) => onFiltersChange({ ...filters, query: event.target.value })}
                placeholder={searchLabel}
                aria-label={searchLabel}
                density="compact"
                surface="background"
                inset="leadingIcon"
                adornment={filters.query === '' ? 'shortcut' : 'none'}
              />
            </div>
          </RailPageSearch>

          {!sharedView ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <RailPageFilterButton activeCount={Number(agentFiltered)} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>
                  {t('auto.components.skills.SkillsPage.filterProvider', 'Filter by tool')}
                </DropdownMenuLabel>
                <DropdownMenuRadioGroup
                  value={filters.agent}
                  onValueChange={(agent) => onFiltersChange({ ...filters, agent })}
                >
                  <DropdownMenuRadioItem value="all">
                    {t('auto.components.skills.filter.allAgents', 'All')}
                  </DropdownMenuRadioItem>
                  {agentOptions.map((option) => (
                    <DropdownMenuRadioItem key={option.id} value={option.id}>
                      {option.label} <span className="text-muted-foreground">{option.count}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                {filtered ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onSelect={() =>
                        onFiltersChange({ query: '', sourceKind: 'all', agent: 'all' })
                      }
                    >
                      {t('auto.components.skills.SkillsPage.clearFilters', 'Clear filters')}
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}

          <RailPageRefreshButton
            label={t('auto.components.skills.SkillsPage.cb142070b4', 'Refresh')}
            busy={refreshing}
            onRefresh={onRefresh}
          />

          {cloudCompatEnabled ? (
            <RailPageSecondaryButton
              icon={<Share2 className="size-3.5" />}
              label={shareLabel}
              aria-label={shareLabel}
              onClick={onStartShare}
            />
          ) : null}

          <RailPageMoreMenu>
            {cloudCompatEnabled ? (
              <DropdownMenuItem onSelect={onManageInstalls}>
                <History />
                {t('auto.components.skills.SkillsPage.c13b82793c', 'Manage installs')}
              </DropdownMenuItem>
            ) : null}
            {cloudCompatEnabled ? (
              <DropdownMenuItem onSelect={onOpenSharedLinks}>
                <Link2 />
                {t('auto.components.skills.SkillsPage.sharedLinks', 'Shared links')}
              </DropdownMenuItem>
            ) : null}
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="pointer-events-auto block">
                  <DropdownMenuItem
                    variant="destructive"
                    disabled={!deleteSupported}
                    onSelect={onStartDelete}
                  >
                    <Trash2 />
                    {t('auto.components.skills.SkillsPage.deleteSkills', 'Delete skills…')}
                  </DropdownMenuItem>
                </span>
              </TooltipTrigger>
              {deleteSupported || !deleteUnsupportedReason ? null : (
                <TooltipContent side="left" sideOffset={4}>
                  {deleteUnsupportedReason}
                </TooltipContent>
              )}
            </Tooltip>
          </RailPageMoreMenu>

          {cloudCompatEnabled ? (
            <RailPagePrimaryButton
              icon={<Download className="size-3.5" />}
              label={installLabel}
              aria-label={installLabel}
              onClick={onInstallFromLink}
            />
          ) : null}
          {onCreateLocalSkill ? (
            cloudCompatEnabled ? (
              <RailPageSecondaryButton
                icon={<Plus className="size-3.5" />}
                label={createLocalLabel}
                aria-label={createLocalLabel}
                onClick={onCreateLocalSkill}
              />
            ) : (
              <RailPagePrimaryButton
                icon={<Plus className="size-3.5" />}
                label={createLocalLabel}
                aria-label={createLocalLabel}
                onClick={onCreateLocalSkill}
              />
            )
          ) : null}
        </div>
      </div>

      <div
        className={
          !sharedView && showResultCount
            ? 'text-right text-xs text-muted-foreground'
            : 'sr-only'
        }
        role="status"
        aria-live="polite"
      >
        {sharedView
          ? linkCountKnown
            ? shareLinkCountLabel(linkCount, t)
            : ''
          : resultCountLabel(resultCount, t)}
      </div>
    </div>
  )
}
