// Full-height 3-mode Team Sidebar (Departments tree | Executive-only w/ anti-miss Needs You | All Bots flat list), channels & Bot Config Sheet.
import React, { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { setBotSettingsPlace } from '@/components/bots/settings-view/bot-settings-place'
import { useBotGroupDelete } from '@/components/bots/use-bot-group-delete'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab, useBotHomeWorkspaces } from '@/lib/bot-catalog'
import { openBotGroup, selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { botRefKey } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import { findBotGroupRoom, type BotGroup } from '../../../../shared/bots/bot-group'
import { isBotHome } from '../../../../shared/bots/bot-homes'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { buildDepartmentTreeNodes } from '../../../../shared/ztc-bots/pelago-department-tree'
import { buildOrgTreeNodes, normalizeBotOrg } from '../../../../shared/ztc-bots/pelago-org-tree'
import {
  isPelagoBotSidebarHidden,
  togglePelagoBotSidebarHidden,
  usePelagoHiddenBotKeys
} from './pelago-hidden-bots-store'
import type { PelagoOrgRpcTarget, PelagoOrgStateSnapshot } from './pelago-org-client'
import { usePelagoOrgTerminology } from './pelago-org-display'
import { computePyramidTaskStats } from './pelago-org-pyramid-metrics'
import {
  setPelagoTeamSidebarMode,
  toggleCollapsedSidebarDept,
  useCollapsedSidebarDepts,
  usePelagoTeamSidebarMode
} from './pelago-team-sidebar-mode'
import {
  botMatchesTeamSidebarQuery,
  buildDepartmentLookupMaps,
  flattenSidebarOrgTree,
  selectUrgentSubordinates,
  sortTeamSidebarBots,
  useHostBotNeedsYouMap
} from './pelago-team-sidebar-sorting'
import { PelagoBotConfigSheet } from './PelagoBotConfigSheet'
import { PelagoChannelMetaDialog } from './PelagoChannelMetaDialog'
import { PelagoTeamChiefFocusView } from './PelagoTeamChiefFocusView'
import {
  PelagoTeamHiddenBotsFold,
  PelagoTeamSidebarEmptyState,
  PelagoTeamSidebarFlatList,
  PelagoTeamSidebarIndentedList
} from './PelagoTeamHiddenBotsFold'
import { PelagoTeamDeptTreeView, type SidebarRowCallbacks } from './PelagoTeamSidebarDeptTree'
import { PelagoTeamSidebarGroupsSection } from './PelagoTeamSidebarGroupsSection'
import { PelagoTeamSidebarHeader } from './PelagoTeamSidebarHeader'

export function PelagoTeamOrgSidebar({
  hostId,
  target,
  bots,
  orgState,
  onRefreshOrg,
  variant = 'embedded',
  headerAccessory,
  onNavigateTeamSection
}: {
  hostId: ExecutionHostId
  target?: PelagoOrgRpcTarget
  bots: readonly Bot[]
  orgState?: PelagoOrgStateSnapshot | null
  onRefreshOrg?: () => Promise<void>
  variant?: 'embedded' | 'sidebar'
  headerAccessory?: React.ReactNode
  onNavigateTeamSection?: (section: ZtcDashboardSection) => void
}): React.JSX.Element {
  const t = useTranslate()
  const terms = usePelagoOrgTerminology(orgState?.orgTerminology, hostId)
  const hostOffline = useBotHostOffline(hostId)
  const viewMode = usePelagoTeamSidebarMode()
  const collapsedDepts = useCollapsedSidebarDepts(hostId)
  const needsYouByBotId = useHostBotNeedsYouMap(bots)
  const allGroups = useBotGroups()
  const deleteGroup = useBotGroupDelete()
  const hiddenKeys = usePelagoHiddenBotKeys()
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const activeWorkspaceHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId ?? null)
  const activeView = useAppStore((s) => s.activeView)
  const activeRoomId = useAppStore(selectActiveBotGroupRoomId)

  const [query, setQuery] = useState('')
  const [hiddenExpanded, setHiddenExpanded] = useState(false)
  const [configBotKey, setConfigBotKey] = useState<string | null>(null)
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const [newBotOpen, setNewBotOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [editingGroup, setEditingGroup] = useState<BotGroup | 'new' | null>(null)
  const [metaGroupId, setMetaGroupId] = useState<string | null>(null)

  const departments = useMemo(() => orgState?.departments ?? [], [orgState?.departments])
  const delegations = useMemo(() => orgState?.delegations ?? [], [orgState?.delegations])
  const { deptNameById, ledDeptNameByBotId, linkedDeptByGroupId } = useMemo(
    () => buildDepartmentLookupMaps(departments),
    [departments]
  )
  const groupMetaById = useMemo(
    () => new Map((orgState?.groupMeta ?? []).map((m) => [m.groupId, m])),
    [orgState?.groupMeta]
  )
  const taskStatsByBotId = useMemo(() => computePyramidTaskStats(delegations), [delegations])
  const hostGroups = useMemo(
    () => allGroups.filter((group) => group.hostId === hostId),
    [allGroups, hostId]
  )
  const groupById = useMemo(() => new Map(hostGroups.map((g) => [g.id, g])), [hostGroups])
  const botHomes = useBotHomeWorkspaces(bots, hostGroups)
  const unreadByBotKey = useMemo(
    () =>
      new Map(
        bots
          .filter((bot) => botHomes.find((entry) => isBotHome(entry, bot))?.isUnread)
          .map((bot) => [botRefKey(bot), true] as const)
      ),
    [botHomes, bots]
  )

  const activeGroupId =
    activeView === 'terminal' && activeRoomId
      ? (findBotGroupRoom(hostGroups, activeRoomId)?.group.id ?? null)
      : null
  const normalizedQuery = query.trim().toLowerCase()
  const visibleBots = useMemo(
    () =>
      bots.filter(
        (bot) =>
          !isPelagoBotSidebarHidden(bot, hiddenKeys) &&
          botMatchesTeamSidebarQuery(bot, normalizedQuery, deptNameById, departments)
      ),
    [bots, departments, deptNameById, hiddenKeys, normalizedQuery]
  )
  const hiddenBots = useMemo(
    () =>
      bots.filter(
        (bot) =>
          isPelagoBotSidebarHidden(bot, hiddenKeys) &&
          botMatchesTeamSidebarQuery(bot, normalizedQuery, deptNameById, departments)
      ),
    [bots, departments, deptNameById, hiddenKeys, normalizedQuery]
  )
  const visibleBotById = useMemo(() => new Map(visibleBots.map((b) => [b.id, b])), [visibleBots])
  const chiefBots = useMemo(
    () =>
      bots
        .filter((b) => normalizeBotOrg(b).role === 'chief')
        .toSorted((a, b) => Number(a.paused) - Number(b.paused) || a.name.localeCompare(b.name)),
    [bots]
  )
  const chiefBotIds = useMemo(() => new Set(chiefBots.map((b) => b.id)), [chiefBots])
  const deptTree = useMemo(
    () => buildDepartmentTreeNodes(departments, visibleBots),
    [departments, visibleBots]
  )
  const unassignedVisibleBots = useMemo(
    () =>
      deptTree.unassignedBotIds
        .map((id) => visibleBotById.get(id))
        .filter((b): b is Bot => b !== undefined),
    [deptTree.unassignedBotIds, visibleBotById]
  )
  const fallbackOrgRows = useMemo(
    () => flattenSidebarOrgTree(buildOrgTreeNodes(visibleBots, departments), visibleBotById),
    [departments, visibleBotById, visibleBots]
  )
  const sortedAllBots = useMemo(
    () => sortTeamSidebarBots(visibleBots, needsYouByBotId, unreadByBotKey, taskStatsByBotId),
    [needsYouByBotId, taskStatsByBotId, unreadByBotKey, visibleBots]
  )
  const urgentSubordinates = useMemo(
    () =>
      selectUrgentSubordinates(
        bots,
        chiefBotIds,
        needsYouByBotId,
        taskStatsByBotId,
        delegations,
        hostOffline
      ),
    [bots, chiefBotIds, delegations, hostOffline, needsYouByBotId, taskStatsByBotId]
  )
  const isStandaloneSquads = !normalizedQuery && viewMode === 'dept' && departments.length > 0
  const filteredGroups = useMemo(() => {
    const pool = isStandaloneSquads
      ? hostGroups.filter((g) => !linkedDeptByGroupId.has(g.id))
      : hostGroups
    return normalizedQuery
      ? pool.filter((group) => group.name.toLowerCase().includes(normalizedQuery))
      : pool
  }, [hostGroups, isStandaloneSquads, linkedDeptByGroupId, normalizedQuery])

  const configBot = configBotKey ? (bots.find((b) => botRefKey(b) === configBotKey) ?? null) : null
  useEffect(() => {
    if (configBotKey && !configBot) {
      setBotSettingsPlace('sheet', null)
    }
  }, [configBot, configBotKey])

  const isBotRowActive = (bot: Bot): boolean =>
    activeView === 'terminal' &&
    activeWorktreeId === folderWorkspaceKey(bot.folderWorkspaceId) &&
    (activeWorkspaceHostId === null || activeWorkspaceHostId === bot.hostId)

  const openBotChat = async (bot: Bot) => {
    const fallback = t(
      'ztc.home.askChief.openChatFailed',
      'Could not open {{name}}’s chat right now.',
      { name: bot.name }
    )
    try {
      if (!(await openBotHomeTab(bot))) {
        toast.error(fallback)
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : fallback)
    }
  }

  const openGroupChat = async (group: BotGroup) => {
    try {
      await openBotGroup(group)
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : t('ztc.team.sidebar.openGroupFailed', 'Could not open group chat right now.')
      )
    }
  }

  const jumpTeamSection = (section: ZtcDashboardSection) => {
    if (onNavigateTeamSection) {
      onNavigateTeamSection(section)
      return
    }
    useAppStore.getState().openZtcDashboardPage(section)
  }

  const rowCb: SidebarRowCallbacks = {
    hostId,
    terms,
    hostOffline,
    needsYouByBotId,
    unreadByBotKey,
    taskStatsByBotId,
    deptNameById,
    ledDeptNameByBotId,
    isBotActive: isBotRowActive,
    onOpenChat: (bot) => void openBotChat(bot),
    onOpenSettings: (bot) => {
      setBotSettingsPlace('sheet', { botId: bot.id, page: null })
      setConfigBotKey(botRefKey(bot))
    },
    onToggleHidden: togglePelagoBotSidebarHidden
  }

  const liveMetaGroup = metaGroupId ? (groupById.get(metaGroupId) ?? null) : null
  const showSecondarySections = viewMode !== 'chief' || normalizedQuery.length > 0

  return (
    <aside
      aria-label={t('ztc.team.sidebar.aria', 'Bot Team Org Tree')}
      data-pelago-team-sidebar={variant}
      className={cn(
        'flex min-h-0 flex-col bg-worktree-sidebar',
        variant === 'embedded'
          ? 'w-60 shrink-0 border-r border-border/80 @max-[60rem]/rail-page:w-52 @max-[46rem]/rail-page:hidden'
          : 'w-full flex-1 overflow-hidden'
      )}
    >
      <PelagoTeamSidebarHeader
        botCount={bots.length}
        hasGroups={hostGroups.length > 0}
        offline={hostOffline}
        terms={terms}
        variant={variant}
        viewMode={viewMode}
        query={query}
        newMenuOpen={newMenuOpen}
        headerAccessory={headerAccessory}
        onNewMenuOpenChange={setNewMenuOpen}
        onNewBot={() => {
          setNewMenuOpen(false)
          setNewBotOpen(true)
        }}
        onImport={() => setImportOpen(true)}
        onNewGroup={() => setEditingGroup('new')}
        onViewModeChange={setPelagoTeamSidebarMode}
        onQueryChange={setQuery}
        onJumpSection={jumpTeamSection}
      />

      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 py-2">
        {bots.length === 0 ? (
          <PelagoTeamSidebarEmptyState
            chiefLabel={terms.chiefLabel}
            onNewBot={() => setNewBotOpen(true)}
          />
        ) : normalizedQuery ? (
          <div className="flex flex-col gap-0.5">
            <PelagoTeamSidebarFlatList bots={sortedAllBots} rowCb={rowCb} />
            {sortedAllBots.length === 0 &&
            hiddenBots.length === 0 &&
            filteredGroups.length === 0 ? (
              <div className="px-2 py-3 text-center text-2xs text-muted-foreground">
                {t('ztc.team.sidebar.noMatches', 'No matching bots')}
              </div>
            ) : null}
          </div>
        ) : viewMode === 'chief' ? (
          <PelagoTeamChiefFocusView
            chiefBots={chiefBots}
            urgentSubordinates={urgentSubordinates}
            pendingProposalCount={hostOffline ? 0 : (orgState?.pendingProposals.length ?? 0)}
            otherBotCount={Math.max(0, bots.length - chiefBots.length - urgentSubordinates.length)}
            deptCount={departments.length}
            isBotHidden={(b) => isPelagoBotSidebarHidden(b, hiddenKeys)}
            onOpenOrgChart={() => jumpTeamSection('org')}
            onShowAll={() => setPelagoTeamSidebarMode(departments.length > 0 ? 'dept' : 'all')}
            rowCb={rowCb}
          />
        ) : viewMode === 'dept' && departments.length > 0 ? (
          <PelagoTeamDeptTreeView
            chiefBots={chiefBots}
            deptRoots={deptTree.roots}
            unassignedBots={unassignedVisibleBots}
            visibleBotById={visibleBotById}
            groupById={groupById}
            activeGroupId={activeGroupId}
            collapsedIds={collapsedDepts}
            onToggleCollapse={(deptId) => toggleCollapsedSidebarDept(hostId, deptId)}
            onOpenGroup={(group) => void openGroupChat(group)}
            onOpenOrgChart={() => jumpTeamSection('org')}
            rowCb={rowCb}
          />
        ) : viewMode === 'dept' ? (
          <PelagoTeamSidebarIndentedList rows={fallbackOrgRows} rowCb={rowCb} />
        ) : (
          <PelagoTeamSidebarFlatList bots={sortedAllBots} rowCb={rowCb} />
        )}

        {showSecondarySections ? (
          <PelagoTeamSidebarGroupsSection
            standaloneSquads={isStandaloneSquads}
            groups={filteredGroups}
            bots={bots}
            terms={terms}
            groupMetaById={groupMetaById}
            linkedDeptByGroupId={linkedDeptByGroupId}
            activeGroupId={activeGroupId}
            canEditMeta={target !== undefined && !hostOffline}
            offline={hostOffline}
            onOpenGroup={(group) => void openGroupChat(group)}
            onCreateGroup={() => setEditingGroup('new')}
            onEditGroup={(group) => setEditingGroup(group)}
            onConfigureMeta={target && !hostOffline ? (g) => setMetaGroupId(g.id) : undefined}
            onDeleteGroup={(group) => void deleteGroup(group)}
          />
        ) : null}

        {hiddenBots.length > 0 && showSecondarySections ? (
          <PelagoTeamHiddenBotsFold
            hiddenBots={hiddenBots}
            expanded={hiddenExpanded || normalizedQuery.length > 0}
            onToggle={() => setHiddenExpanded((v) => !v)}
            rowCb={rowCb}
          />
        ) : null}
      </div>

      <PelagoBotConfigSheet
        hostId={hostId}
        configBot={configBot}
        onCloseConfig={() => {
          setBotSettingsPlace('sheet', null)
          setConfigBotKey(null)
        }}
        newBotOpen={newBotOpen}
        onNewBotOpenChange={setNewBotOpen}
        importOpen={importOpen}
        onImportOpenChange={setImportOpen}
        editingGroup={editingGroup}
        onCloseGroupDialog={() => setEditingGroup(null)}
      />

      {target ? (
        <PelagoChannelMetaDialog
          group={liveMetaGroup}
          meta={liveMetaGroup ? (groupMetaById.get(liveMetaGroup.id) ?? null) : null}
          linkedDepartment={
            liveMetaGroup ? (linkedDeptByGroupId.get(liveMetaGroup.id) ?? null) : null
          }
          departments={departments}
          bots={bots}
          terms={terms}
          target={target}
          onClose={() => setMetaGroupId(null)}
          onSaved={async () => {
            await onRefreshOrg?.()
          }}
        />
      ) : null}
    </aside>
  )
}
