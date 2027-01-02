import type { KeyboardEvent, RefObject } from 'react'
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Server } from 'lucide-react'
import type { RepoIcon } from '../../../../../shared/repository/appearance/repo-icon'
import type {
  SettingsNavIcon,
  SettingsNavInstallStatus
} from '@/components/settings/navigation/settings-navigation-types'
import type { GitHubRepositoryIdentity } from '../../../../../shared/github/repositories/repository-identity'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { cn } from '@/lib/class-names'
import { RepoIconGlyph } from '../../repo/repo-icon'
import { RepoForkIndicator } from '../../repo/repo-fork-indicator'
import { Button } from '../../ui/button'

import { useTranslate } from '@/i18n/use-translate'
import { usePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { resolveLeftSidebarStyleVariables } from '@/app-shell/appearance/left-sidebar-appearance'
import { useAppStore } from '@/store/index'
import { BotAvatar } from '../../bots/BotAvatar'
import type { Bot } from '../../../../../shared/bot-types'
import {
  rankSettingsSearchResults,
  SETTINGS_SEARCH_RESULT_LIMIT,
  type SettingsSearchResult
} from './settings-search-results'
import { WorkspaceCleanupNavProgress } from '../../workspace-cleanup/removal/run/WorkspaceCleanupNavProgress'
import { scrollActiveSettingsNavItemIntoView } from './settings-navigation-foundations'
import { SettingsSearchField, SettingsSearchResultsList } from './SettingsSidebarSearch'
import { getMatchingPelagoDomainJumps } from './pelago-settings-domain-jumps'
import { PelagoSettingsSidebarDomainFooter } from './PelagoSettingsDomainJumps'
import { PelagoSettingsAdvancedToggle } from './PelagoSettingsAdvancedToggle'
import {
  filterPelagoSettingsSidebarGroups,
  getPelagoSettingsGroupTitleById
} from './pelago-settings-groups'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'

type NavSection = {
  id: string
  title: string
  icon: SettingsNavIcon
  badge?: string
  installStatus?: SettingsNavInstallStatus
  bot?: Pick<Bot, 'id' | 'name' | 'avatar' | 'hostId'>
}

type NavGroup = {
  id: string
  title: string
  sections: NavSection[]
}

type RepoNavSection = NavSection & {
  badgeColor?: string
  isRemote?: boolean
  repoIcon?: RepoIcon | null
  upstream?: GitHubRepositoryIdentity | null
}

type SettingsSidebarProps = {
  activeSectionId: string
  settings: GlobalSettings | null
  generalGroups: NavGroup[]
  repoSections: RepoNavSection[]
  searchCandidates: readonly SettingsSearchResult[]
  searchInputRef?: RefObject<HTMLInputElement | null>
  searchAutoFocus?: boolean
  onBack: () => void
  onSelectSection: (sectionId: string) => void
  onOpenSearchResult: (result: SettingsSearchResult) => void
}

type VisibleInstallStatus = Extract<
  SettingsNavInstallStatus,
  'update-available' | 'needs-attention'
>

function isVisibleInstallStatus(
  status: SettingsNavInstallStatus | undefined
): status is VisibleInstallStatus {
  return status === 'update-available' || status === 'needs-attention'
}

export function SettingsSidebar({
  activeSectionId,
  settings,
  generalGroups,
  repoSections,
  searchCandidates,
  searchInputRef,
  searchAutoFocus = false,
  onBack,
  onSelectSection,
  onOpenSearchResult
}: SettingsSidebarProps): React.JSX.Element {
  const t = useTranslate()
  const searchQuery = useAppStore((state) => state.settingsSearchInputQuery)
  const setSearchQuery = useAppStore((state) => state.setSettingsSearchQuery)
  const navScrollRef = useRef<HTMLDivElement>(null)
  const listboxId = useId()
  // Ranking follows the deferred query so a large catalog never blocks typing.
  const deferredSearchQuery = useDeferredValue(searchQuery)
  const rankedResults = useMemo(
    () => rankSettingsSearchResults(deferredSearchQuery, searchCandidates),
    [searchCandidates, deferredSearchQuery]
  )
  const searchResults = rankedResults.slice(0, SETTINGS_SEARCH_RESULT_LIMIT)
  const hiddenResultCount = rankedResults.length - searchResults.length
  const isSearching = searchQuery.trim() !== ''
  const webClient = isWebClientLocation()
  const cloudCompatEnabled = settings?.pelagoCloudCompatEnabled === true
  const domainJumps = useMemo(
    () =>
      isSearching
        ? getMatchingPelagoDomainJumps(deferredSearchQuery, webClient, t, cloudCompatEnabled)
        : [],
    [cloudCompatEnabled, deferredSearchQuery, isSearching, t, webClient]
  )
  const optionKeys = useMemo(
    () => [...domainJumps.map((j) => j.id), ...searchResults.map((r) => r.key)],
    [domainJumps, searchResults]
  )
  // The first result is highlighted until the user moves or picks, so Enter opens it.
  const [selectedResultKey, setSelectedResultKey] = useState<string | null>(null)
  const selectedResultIndex = Math.max(0, optionKeys.indexOf(selectedResultKey ?? ''))
  const hasActiveOption = isSearching && optionKeys.length > 0
  const repoSectionById = useMemo(
    () => new Map(repoSections.map((section) => [section.id, section] as const)),
    [repoSections]
  )
  const groupTitleById = useMemo(() => {
    const map = getPelagoSettingsGroupTitleById(t)
    for (const group of generalGroups) {
      map.set(group.id, group.title)
    }
    return map
  }, [generalGroups, t])
  const getOptionId = (index: number): string => `${listboxId}-option-${index}`

  const pickResult = (result: SettingsSearchResult): void => {
    setSelectedResultKey(result.key)
    onOpenSearchResult(result)
  }
  const changeSearchQuery = (query: string): void => {
    setSearchQuery(query)
    setSelectedResultKey(null)
  }
  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) {
      return
    }
    if (event.key === 'Escape' && searchQuery !== '') {
      // Keep the page-level Escape from closing Settings while clearing search.
      event.preventDefault()
      changeSearchQuery('')
      return
    }
    if (!hasActiveOption) {
      return
    }
    const count = optionKeys.length
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const nextIndex = (selectedResultIndex + (event.key === 'ArrowDown' ? 1 : -1) + count) % count
      setSelectedResultKey(optionKeys[nextIndex])
      document.getElementById(getOptionId(nextIndex))?.scrollIntoView({ block: 'nearest' })
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      if (selectedResultIndex < domainJumps.length) {
        domainJumps[selectedResultIndex].run()
      } else {
        pickResult(searchResults[selectedResultIndex - domainJumps.length])
      }
    }
  }
  const workspaceTier = usePelagoWorkspaceTier()
  const [advancedOverride, setAdvancedOverride] = useState<boolean | null>(null)
  const showAdvancedSections = advancedOverride ?? workspaceTier === 'pro'
  const { visibleGroups, hiddenSecondaryCount } = useMemo(
    () =>
      filterPelagoSettingsSidebarGroups(
        generalGroups,
        activeSectionId,
        showAdvancedSections,
        cloudCompatEnabled
      ),
    [activeSectionId, cloudCompatEnabled, generalGroups, showAdvancedSections]
  )
  const leftSidebarStyle = useMemo(() => resolveLeftSidebarStyleVariables(settings), [settings])
  const prevActiveSectionIdRef = useRef(activeSectionId)
  useEffect(() => {
    const sectionChanged = prevActiveSectionIdRef.current !== activeSectionId
    prevActiveSectionIdRef.current = activeSectionId
    if (isSearching) {
      return
    }
    const container = navScrollRef.current
    // Clear a stale focus ring only when activeSectionId itself changed (deep link);
    // background repoSections updates must never steal keyboard focus from the sidebar.
    if (sectionChanged && container) {
      const focused = document.activeElement
      if (
        focused instanceof HTMLElement &&
        container.contains(focused) &&
        focused.getAttribute('data-current') !== 'true'
      ) {
        focused.blur()
      }
    }
    scrollActiveSettingsNavItemIntoView(container)
    const frameId = requestAnimationFrame(() =>
      scrollActiveSettingsNavItemIntoView(navScrollRef.current)
    )
    return () => cancelAnimationFrame(frameId)
  }, [activeSectionId, isSearching, repoSections.length])
  const navItemClassName = (isActive: boolean): string =>
    cn(
      'flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-[13px] outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-worktree-sidebar-ring/50 motion-reduce:transition-none',
      isActive
        ? 'bg-worktree-sidebar-accent font-medium text-worktree-sidebar-accent-foreground ring-1 ring-worktree-sidebar-ring/25'
        : 'text-worktree-sidebar-foreground/75 hover:bg-worktree-sidebar-accent/60 hover:text-worktree-sidebar-foreground'
    )
  const installStatusLabel = (status: VisibleInstallStatus): string => {
    switch (status) {
      case 'update-available':
        return t(
          'auto.components.skills.SkillFreshnessStatusPill.updateAvailable',
          'Update available'
        )
      case 'needs-attention':
        return t('auto.components.skills.SkillFreshnessStatusPill.needsAttention', 'Review skill')
    }
  }
  const installStatusClassName =
    'ml-auto shrink-0 rounded-full border border-status-warning-border bg-status-warning-background px-1.5 py-0.5 text-3xs font-medium leading-none text-status-warning-text'

  return (
    <aside
      aria-label={t('pelago.nav.settings', 'Settings')}
      data-pelago-settings-sidebar=""
      className="flex w-[216px] shrink-0 flex-col border-r border-worktree-sidebar-border bg-worktree-sidebar xl:w-[252px] 2xl:w-[272px]"
      style={leftSidebarStyle}
    >
      {/* Same 48px height as SettingsHeader so both bottom borders meet in one line. */}
      <div className="box-border flex h-12 shrink-0 items-center border-b border-worktree-sidebar-divider px-3">
        <Button variant="ghost-muted" size="sm" onClick={onBack} className="w-full justify-start">
          <ArrowLeft className="size-4" />
          {t('auto.components.settings.SettingsSidebar.60f8a673a7', 'Back to app')}
        </Button>
      </div>

      <SettingsSearchField
        searchInputRef={searchInputRef}
        searchAutoFocus={searchAutoFocus}
        query={searchQuery}
        listboxId={listboxId}
        expanded={hasActiveOption}
        activeOptionId={hasActiveOption ? getOptionId(selectedResultIndex) : undefined}
        onQueryChange={changeSearchQuery}
        onKeyDown={handleSearchKeyDown}
      />

      {isSearching ? (
        <SettingsSearchResultsList
          results={searchResults}
          domainJumps={domainJumps}
          selectedIndex={selectedResultIndex}
          query={searchQuery}
          listboxId={listboxId}
          getOptionId={getOptionId}
          repoSectionById={repoSectionById}
          groupTitleById={groupTitleById}
          hiddenResultCount={hiddenResultCount}
          // The deferred ranking can trail typing by a frame; don't announce a false empty state.
          pending={deferredSearchQuery !== searchQuery}
          onSelect={pickResult}
        />
      ) : null}

      {/* Not rendered while searching so typing never re-renders every project row. */}
      {isSearching ? null : (
        <div
          ref={navScrollRef}
          className="min-h-0 flex-1 overflow-y-auto scrollbar-sleek px-3 py-4"
        >
          <div className="space-y-5">
            {visibleGroups.map((group) => (
              <div key={group.id} className="space-y-2">
                <p className="px-3 text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
                  {group.title}
                </p>
                <div className="space-y-1">
                  {group.sections.map((section) => {
                    const Icon = section.icon
                    const isActive = activeSectionId === section.id
                    return (
                      <button
                        key={section.id}
                        type="button"
                        aria-current={isActive ? 'page' : undefined}
                        data-current={isActive ? 'true' : undefined}
                        onClick={() => onSelectSection(section.id)}
                        className={navItemClassName(isActive)}
                      >
                        {section.bot ? (
                          <BotAvatar bot={section.bot} className="size-4 rounded-[4px] text-3xs" />
                        ) : (
                          <Icon className="size-4 shrink-0" aria-hidden />
                        )}
                        <span className="truncate">{section.title}</span>
                        {section.id === 'workspace-cleanup' ? (
                          <WorkspaceCleanupNavProgress />
                        ) : null}
                        {isVisibleInstallStatus(section.installStatus) ? (
                          <span className={installStatusClassName}>
                            {installStatusLabel(section.installStatus)}
                          </span>
                        ) : section.badge ? (
                          <span className="ml-auto rounded-full bg-muted px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-wider text-muted-foreground">
                            {section.badge}
                          </span>
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}

            <PelagoSettingsAdvancedToggle
              expanded={showAdvancedSections}
              hiddenCount={hiddenSecondaryCount}
              onToggle={() => setAdvancedOverride(!showAdvancedSections)}
            />

            <div className="space-y-2">
              <p className="px-3 text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
                {t('auto.components.settings.SettingsSidebar.5c9669ff9c', 'Projects')}
              </p>

              {repoSections.length > 0 ? (
                <div className="space-y-1">
                  {repoSections.map((section) => {
                    const isActive = activeSectionId === section.id

                    return (
                      <button
                        key={section.id}
                        type="button"
                        aria-current={isActive ? 'page' : undefined}
                        data-current={isActive ? 'true' : undefined}
                        onClick={() => onSelectSection(section.id)}
                        className={navItemClassName(isActive)}
                      >
                        <RepoIconGlyph
                          repoIcon={section.repoIcon}
                          color={section.badgeColor}
                          className="size-4 shrink-0 text-muted-foreground"
                          iconClassName="size-3.5"
                        />
                        <span className="truncate">{section.title}</span>
                        <RepoForkIndicator upstream={section.upstream} />
                        {section.isRemote && (
                          <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-[10px] text-muted-foreground">
                            <Server className="size-3" />
                            {t('auto.components.settings.SettingsSidebar.e0900f83e7', 'SSH')}
                          </span>
                        )}
                      </button>
                    )
                  })}
                </div>
              ) : (
                <p className="px-3 text-xs text-muted-foreground">
                  {t(
                    'auto.components.settings.SettingsSidebar.df38d612b7',
                    'No projects added yet.'
                  )}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
      {isSearching ? null : (
        <PelagoSettingsSidebarDomainFooter />
      )}
    </aside>
  )
}
