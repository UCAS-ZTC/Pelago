import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Share2, Trash2 } from 'lucide-react'
import { useAppStore } from '@/store/index'
import { useActiveSkillDiscoveryRuntimeTarget } from '@/hooks/skills/discovery/use-active-skill-discovery-runtime-target'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { UNRESOLVED_OWNER_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { DiscoveredSkill } from '../../../../shared/skills/discovery/skills'
import { MAX_SKILL_DELETE_BATCH } from '../../../../shared/skills/deletion/skill-delete-contract'
import { SkillsList } from './catalog/SkillsList'
import { SkillsHubToolbar } from './catalog/SkillsHubToolbar'
import { SkillsPageHeader } from './catalog/SkillsPageHeader'
import { SkillsFilterToolbar } from './catalog/SkillsFilterToolbar'
import { SkillsSelectionHeader } from './catalog/SkillsSelectionHeader'
import {
  PelagoSharedSkillsCard,
  SkillsEmptyState,
  SkillsListSkeleton,
  SkillsNoMatchesState,
  SkillsRemoteShareNotice,
  SkillsScanErrorBand
} from './catalog/skills-page-states'
import { SkillsPageDialogs } from './SkillsPageDialogs'
import { useSkillsPageScan } from './use-skills-page-scan'
import { RAIL_PAGE_GUTTER_X, RailPage, RailPageScroll } from '@/components/rail-page/RailPage'
import { RailPageRefreshButton } from '@/components/rail-page/RailPageHeader'
import { cn } from '@/lib/class-names'
import { usePelagoTopBarMounted } from '@/pelago-shell/pelago-topbar-context'
import { scannedSkillSourceCount, summarizeSkillSources } from './catalog/skill-source-inventory'
import { useSkillDiscoveryHostLabel } from './catalog/use-skill-discovery-host-label'
import { countSkillsBySource, filterSkills, type SkillsFilterState } from './catalog/skills-filter'
import { skillAgentByRootPath, skillAgentOptions } from './catalog/skill-agent-filter'
import { SkillSharedLinksView } from './sharing/SkillSharedLinksView'
import { useOwnedSkillShares } from './sharing/use-owned-skill-shares'
import { useSkillsPageCloudDeepLinks } from './sharing/use-skills-page-cloud-deep-links'
import type { SkillsPageView } from './catalog/skills-page-view'
import { useSkillsPageKeyboardNavigation } from './catalog/use-skills-page-keyboard-navigation'
import { useTranslate } from '@/i18n/use-translate'
import { INSTALLED_AGENT_SKILLS_REFRESHED_EVENT } from '@/hooks/skills/discovery/installed-agent-skills-change-event'
import {
  addShareableSkillResults,
  eligibleShareSkillCount,
  retainedShareableSkillSelection,
  updatedSkillSelection
} from './sharing/skill-share-selection'
import {
  addDeletableSkillResults,
  eligibleDeleteSkillCount,
  retainedDeletableSkillSelection
} from './deletion/skill-delete-selection'
import { skillDeleteActionLabel } from './deletion/skill-delete-copy'
import { shareSelectionActionLabel } from './presentation/skill-display-labels'
import { SkillDeleteResultBand } from './deletion/SkillDeleteResultBand'
import { useSkillDeleteFlow } from './deletion/use-skill-delete-flow'

const EMPTY_SKILLS: DiscoveredSkill[] = []
const NO_FILTERS: SkillsFilterState = {
  query: '',
  sourceKind: 'all',
  agent: 'all'
}

export default function SkillsPage(): React.JSX.Element {
  const t = useTranslate()
  const isHubCanvas = usePelagoTopBarMounted()
  const cloudCompatEnabled = useAppStore((s) => s.settings?.pelagoCloudCompatEnabled === true)
  const closeSkillsPage = useAppStore((s) => s.closeSkillsPage)
  const runtimeTarget = useActiveSkillDiscoveryRuntimeTarget()
  const hostLabel = useSkillDiscoveryHostLabel(runtimeTarget)
  const [shareSkills, setShareSkills] = useState<DiscoveredSkill[]>([])
  const [selectionMode, setSelectionMode] = useState<'share' | 'delete' | null>(null)
  const [selectedSkillIds, setSelectedSkillIds] = useState<Set<string>>(() => new Set())
  const [installOpen, setInstallOpen] = useState(false)
  const [installLink, setInstallLink] = useState('')
  const [managementOpen, setManagementOpen] = useState(false)
  const [createSkillOpen, setCreateSkillOpen] = useState(false)
  const [createSkillDefaultScope, setCreateSkillDefaultScope] = useState<'project' | 'shared'>('project')
  const [sharedSkillsDir, setSharedSkillsDir] = useState<string | null>(null)
  const [sharedSkillsRefreshNonce, setSharedSkillsRefreshNonce] = useState(0)
  const [filters, setFilters] = useState<SkillsFilterState>(NO_FILTERS)
  const [view, setView] = useState<SkillsPageView>('skills')
  const ownedShares = useOwnedSkillShares(cloudCompatEnabled)
  const effectiveView: SkillsPageView = cloudCompatEnabled ? view : 'skills'
  const effectiveSelectionMode =
    !cloudCompatEnabled && selectionMode === 'share' ? null : selectionMode
  // Keep selection mode in a ref so changing modes cannot trigger discovery; mode changes already clear selection.
  const selectionModeRef = useRef(selectionMode)
  useEffect(() => {
    selectionModeRef.current = selectionMode
  }, [selectionMode])

  const { result, loading, scanError, loadSkills } = useSkillsPageScan({
    runtimeTarget,
    onDiscovered: (discovered, isLocal) => {
      setSelectedSkillIds((current) =>
        selectionModeRef.current === 'delete'
          ? retainedDeletableSkillSelection(current, discovered)
          : retainedShareableSkillSelection(current, discovered, isLocal)
      )
    }
  })

  const handleDeepLinkSharedView = useCallback((nextView: SkillsPageView, nextFilters: SkillsFilterState): void => {
    setView(nextView); setFilters(nextFilters)
  }, [])
  const handleDeepLinkInstall = useCallback((link: string): void => {
    setInstallLink(link); setInstallOpen(true)
  }, [])
  useSkillsPageCloudDeepLinks({
    cloudCompatEnabled, resetFilters: NO_FILTERS,
    onOpenSharedView: handleDeepLinkSharedView, onOpenInstallLink: handleDeepLinkInstall
  })

  const exitSelection = useCallback((): void => { setSelectionMode(null); setSelectedSkillIds(new Set()) }, [])

  const deleteFlow = useSkillDeleteFlow(runtimeTarget, hostLabel, () => {
    exitSelection()
    void loadSkills(true)
    window.dispatchEvent(new Event(INSTALLED_AGENT_SKILLS_REFRESHED_EVENT))
  })

  const switchSkillsView = useCallback((next: SkillsPageView): void => {
    setView(next); setFilters((current) => ({ ...NO_FILTERS, sourceKind: current.sourceKind }))
  }, [])
  const exitSharedLinks = useCallback((): void => switchSkillsView('skills'), [switchSkillsView])
  const openSharedLinks = useCallback((): void => switchSkillsView('shared'), [switchSkillsView])

  useSkillsPageKeyboardNavigation({
    closeSkillsPage, exitSelection, exitSharedLinks,
    selectionMode: effectiveSelectionMode, view: effectiveView
  })

  const skills = result?.skills ?? EMPTY_SKILLS
  const local = runtimeTarget?.kind === 'local'
  const agentByRootPath = useMemo(() => skillAgentByRootPath(result), [result])
  const agentOptions = useMemo(() => skillAgentOptions(result), [result])
  const visibleSkills = useMemo(() => filterSkills(skills, filters, agentByRootPath), [agentByRootPath, filters, skills])
  const sourceCounts = useMemo(() => countSkillsBySource(skills), [skills])
  const sourceEntries = useMemo(() => summarizeSkillSources(result), [result])
  const deleting = effectiveSelectionMode === 'delete'
  const eligibleCount = deleting ? eligibleDeleteSkillCount(visibleSkills) : eligibleShareSkillCount(visibleSkills, local)
  const addSelected = (current: ReadonlySet<string>, results: readonly DiscoveredSkill[]): Set<string> =>
    deleting ? addDeletableSkillResults(current, skills, results) : addShareableSkillResults(current, skills, results, local)
  const openInstallDialog = (): void => { setInstallLink(''); setInstallOpen(true) }
  const openCreateLocalSkill = (scope: 'project' | 'shared' = 'project'): void => {
    setCreateSkillDefaultScope(scope); setCreateSkillOpen(true)
  }
  const closeShare = (): void => { setShareSkills([]); exitSelection() }
  const changeInstallOpen = (next: boolean): void => { setInstallOpen(next); if (!next) { setInstallLink('') } }
  const totalCount =
    result && !loading && !scanError && sourceEntries.every(({ status }) => status !== 'unavailable')
      ? skills.length : null
  const refreshing = effectiveView === 'shared' ? ownedShares.loading : loading
  const refreshSkills = (): void => { deleteFlow.reprobe(); setSharedSkillsRefreshNonce((n) => n + 1); void loadSkills() }
  const refresh = effectiveView === 'shared' ? ownedShares.refresh : refreshSkills
  const startSelection = (mode: 'share' | 'delete'): void => {
    if (mode === 'share' && !cloudCompatEnabled) { return }
    setSelectionMode(mode); setSelectedSkillIds(new Set())
  }

  const selectSource = (sourceKind: SkillsFilterState['sourceKind']): void => {
    if (effectiveView === 'shared') {
      exitSharedLinks()
    }
    setFilters((current) => ({ ...current, sourceKind }))
  }

  const selectionHeader = effectiveSelectionMode ? (
    <SkillsSelectionHeader
      embedded={isHubCanvas}
      refresh={
        <RailPageRefreshButton
          label={t('auto.components.skills.SkillsPage.cb142070b4', 'Refresh')}
          busy={refreshing}
          onRefresh={refresh}
        />
      }
      title={
        deleting
          ? t('auto.components.skills.SkillsSelectionHeader.deleteTitle', 'Select skills to delete')
          : t('auto.components.skills.SkillsSelectionHeader.title', 'Select skills to share')
      }
      icon={
        deleting ? (
          <Trash2 className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <Share2 className="size-4 shrink-0 text-muted-foreground" />
        )
      }
      actionIcon={deleting ? <Trash2 className="size-3.5" /> : <Share2 className="size-3.5" />}
      actionLabel={
        deleting
          ? skillDeleteActionLabel(selectedSkillIds.size, t)
          : shareSelectionActionLabel(selectedSkillIds.size, t)
      }
      destructive={deleting}
      busy={deleting && deleteFlow.running}
      selectedCount={selectedSkillIds.size}
      eligibleCount={eligibleCount}
      onSelectAll={() => setSelectedSkillIds((current) => addSelected(current, visibleSkills))}
      onClear={() => setSelectedSkillIds(new Set())}
      onCancel={exitSelection}
      onSubmit={() => {
        const selected = skills.filter((skill) => selectedSkillIds.has(skill.id))
        if (deleting) {
          void deleteFlow.requestDelete(selected)
          return
        }
        setShareSkills(selected)
      }}
    />
  ) : null

  const statusBands = (
    <>
      {scanError ? (
        <SkillsScanErrorBand
          detail={scanError.detail}
          disabled={loading}
          embedded={isHubCanvas}
          onRetry={refreshSkills}
        />
      ) : null}
      {deleteFlow.result ? (
        <SkillDeleteResultBand
          result={deleteFlow.result}
          embedded={isHubCanvas}
          onDismiss={deleteFlow.dismissResult}
        />
      ) : null}
      {cloudCompatEnabled && effectiveView === 'skills' && hostLabel && !local ? (
        <SkillsRemoteShareNotice hostLabel={hostLabel} embedded={isHubCanvas} />
      ) : null}
    </>
  )

  const listBody =
    effectiveView === 'shared' ? (
      <div className={isHubCanvas ? 'w-full' : 'rail-page-row-gutter'}>
        <SkillSharedLinksView query={filters.query} shares={ownedShares} />
      </div>
    ) : (
      <>
        <PelagoSharedSkillsCard
          runtimeTarget={runtimeTarget}
          refreshNonce={sharedSkillsRefreshNonce}
          embedded={isHubCanvas}
          onSharedSkillsDirResolved={setSharedSkillsDir}
          onCreateLocalSkill={local ? () => openCreateLocalSkill('shared') : undefined}
        />
        {loading && skills.length === 0 ? (
          <SkillsListSkeleton />
        ) : visibleSkills.length > 0 ? (
          <SkillsList
            skills={visibleSkills}
            allSkills={skills}
            local={local}
            embedded={isHubCanvas}
            ownerHostId={
              runtimeTarget ? getRuntimeTargetHostId(runtimeTarget) : UNRESOLVED_OWNER_HOST_ID
            }
            agentByRootPath={agentByRootPath}
            selectedIds={selectedSkillIds}
            selectionMode={effectiveSelectionMode}
            deleteSupported={deleteFlow.supported}
            deleteUnsupportedReason={deleteFlow.unsupportedReason}
            onSelectedChange={(skillId, selected) =>
              setSelectedSkillIds((current) =>
                updatedSkillSelection(
                  current,
                  skillId,
                  selected,
                  effectiveSelectionMode === 'delete' ? MAX_SKILL_DELETE_BATCH : undefined
                )
              )
            }
            onSelectResults={(results) =>
              setSelectedSkillIds((current) => addSelected(current, results))
            }
            onShare={cloudCompatEnabled ? (skill) => setShareSkills([skill]) : undefined}
            onDelete={(skill) => void deleteFlow.requestDelete([skill])}
            onSkillSaved={() => {
              setSharedSkillsRefreshNonce((n) => n + 1)
              void loadSkills(true)
            }}
          />
        ) : skills.length > 0 ? (
          <SkillsNoMatchesState onClearFilters={() => setFilters(NO_FILTERS)} />
        ) : result ? (
          <SkillsEmptyState
            onRefresh={refreshSkills}
            onInstallFromLink={cloudCompatEnabled ? openInstallDialog : undefined}
            onCreateLocalSkill={local ? () => openCreateLocalSkill('project') : undefined}
          />
        ) : null}
      </>
    )

  const dialogs = (
    <SkillsPageDialogs
      shareSkills={cloudCompatEnabled ? shareSkills : EMPTY_SKILLS}
      installLink={cloudCompatEnabled ? installLink : ''}
      installOpen={cloudCompatEnabled && installOpen}
      managementOpen={cloudCompatEnabled && managementOpen}
      createSkillOpen={createSkillOpen}
      createSkillDefaultScope={createSkillDefaultScope}
      sharedSkillsDir={sharedSkillsDir}
      onCloseShare={closeShare}
      onInstallOpenChange={changeInstallOpen}
      onManagementOpenChange={setManagementOpen}
      onCreateSkillOpenChange={setCreateSkillOpen}
      onSkillCreated={() => {
        setSharedSkillsRefreshNonce((n) => n + 1)
        void loadSkills(true)
      }}
    />
  )

  if (isHubCanvas) {
    return (
      <main
        data-skills-page-hub-canvas="true"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background text-foreground [--rail-page-gutter:24px] @max-[40rem]/rail-page:[--rail-page-gutter:16px]"
      >
        <RailPageScroll as="section" className="scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div
            className={cn(
              'mx-auto flex min-h-full w-full max-w-[min(108rem,100%)] min-w-0 shrink-0 grow flex-col gap-3.5 py-4',
              RAIL_PAGE_GUTTER_X
            )}
            data-skills-page-list="true"
          >
            {selectionHeader ?? (
              <SkillsHubToolbar
                view={effectiveView}
                filters={filters}
                agentOptions={agentOptions}
                sourceCounts={sourceCounts}
                sourceEntries={sourceEntries}
                scannedSourceCount={scannedSkillSourceCount(sourceEntries)}
                hostLabel={local ? null : hostLabel}
                totalCount={totalCount}
                resultCount={visibleSkills.length}
                linkCount={ownedShares.shares.length}
                linkCountKnown={!ownedShares.loading && !ownedShares.error}
                refreshing={refreshing}
                deleteSupported={deleteFlow.supported}
                deleteUnsupportedReason={deleteFlow.unsupportedReason}
                cloudCompatEnabled={cloudCompatEnabled}
                onRefresh={refresh}
                onStartShare={() => startSelection('share')}
                onStartDelete={() => startSelection('delete')}
                onInstallFromLink={openInstallDialog}
                onCreateLocalSkill={local ? () => openCreateLocalSkill('project') : undefined}
                onManageInstalls={() => setManagementOpen(true)}
                onOpenSharedLinks={openSharedLinks}
                onSelectSource={selectSource}
                onFiltersChange={setFilters}
              />
            )}
            {statusBands}
            {listBody}
          </div>
        </RailPageScroll>
        {dialogs}
      </main>
    )
  }

  return (
    <RailPage as="main">
      {selectionHeader ?? (
        <SkillsPageHeader
          skillCount={totalCount}
          refreshing={refreshing}
          onRefresh={refresh}
          sourceEntries={sourceEntries}
          scannedSourceCount={scannedSkillSourceCount(sourceEntries)}
          hostLabel={local ? null : hostLabel}
          onClose={closeSkillsPage}
          onStartShare={() => startSelection('share')}
          deleteSupported={deleteFlow.supported}
          deleteUnsupportedReason={deleteFlow.unsupportedReason}
          onStartDelete={() => startSelection('delete')}
          onInstallFromLink={openInstallDialog}
          onCreateLocalSkill={local ? () => openCreateLocalSkill('project') : undefined}
          onManageInstalls={() => setManagementOpen(true)}
          onOpenSharedLinks={openSharedLinks}
          cloudCompatEnabled={cloudCompatEnabled}
        />
      )}
      <SkillsFilterToolbar
        view={effectiveView}
        filters={filters}
        agentOptions={agentOptions}
        sourceCounts={sourceCounts}
        totalCount={totalCount}
        resultCount={visibleSkills.length}
        linkCount={ownedShares.shares.length}
        linkCountKnown={!ownedShares.loading && !ownedShares.error}
        showSharedLinks={cloudCompatEnabled}
        onOpenSharedLinks={openSharedLinks}
        onSelectSource={selectSource}
        onFiltersChange={setFilters}
      />
      {statusBands}

      <RailPageScroll as="section" className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto">
        <div className="py-2" data-skills-page-list="true">
          {listBody}
        </div>
      </RailPageScroll>

      {dialogs}
    </RailPage>
  )
}
