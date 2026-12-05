// Dedicated full-height Team Org-Tree Sidebar (Org Tree / List toggle, Groups, Hidden-Active fold, and roomy Bot Config Sheet).
import React, { useMemo, useState } from 'react'
import {
  Bot as BotIcon,
  ChevronDown,
  ChevronRight,
  Compass,
  EyeOff,
  GitBranch,
  Layers,
  LayoutList,
  Plus,
  Search,
  Sparkles
} from 'lucide-react'
import { toast } from 'sonner'
import { BotSidebarNewMenu } from '@/components/bots/BotSidebarNewMenu'
import { setBotSettingsPlace } from '@/components/bots/settings-view/bot-settings-place'
import { openBotTemplates } from '@/components/bots/templates/bot-templates-open'
import { useBotGroupDelete } from '@/components/bots/use-bot-group-delete'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab, useBotHomeWorkspaces } from '@/lib/bot-catalog'
import { openBotGroup, selectActiveBotGroupRoomId } from '@/lib/bot-group-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { botRefKey } from '@/lib/bot-hosts'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store/index'
import type { ZtcDashboardSection } from '@/store/slices/ui/ui-slice-contract-core'
import type { Bot } from '../../../../shared/bot-types'
import { findBotGroupRoom, type BotGroup } from '../../../../shared/bots/bot-group'
import { isBotHome } from '../../../../shared/bots/bot-homes'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { buildOrgTreeNodes, type OrgTreeNode } from '../../../../shared/ztc-bots/pelago-org-tree'
import {
  isPelagoBotSidebarHidden,
  togglePelagoBotSidebarHidden,
  usePelagoHiddenBotKeys
} from './pelago-hidden-bots-store'
import type { PelagoOrgStateSnapshot } from './pelago-org-client'
import { PelagoBotConfigSheet } from './PelagoBotConfigSheet'
import { PelagoTeamOrgNodeRow } from './PelagoTeamOrgNodeRow'
import { PelagoTeamSidebarGroupsSection } from './PelagoTeamSidebarGroupsSection'

type TeamSidebarViewMode = 'tree' | 'list'
type FlattenedTreeRow = { bot: Bot; depth: number }

function botMatchesSidebarQuery(bot: Bot, normalizedQuery: string): boolean {
  if (!normalizedQuery) {
    return true
  }
  return (
    bot.name.toLowerCase().includes(normalizedQuery) ||
    (bot.org?.title ?? '').toLowerCase().includes(normalizedQuery) ||
    (bot.org?.department ?? '').toLowerCase().includes(normalizedQuery)
  )
}

function flattenOrgTree(
  nodes: readonly OrgTreeNode[],
  botById: ReadonlyMap<string, Bot>,
  out: FlattenedTreeRow[]
): void {
  for (const node of nodes) {
    const bot = botById.get(node.botId)
    if (bot) {
      // buildOrgTreeNodes uses 1-based depth (root = 1); normalize to 0-based for sidebar indentation.
      out.push({ bot, depth: Math.max(0, node.depth - 1) })
    }
    if (node.children.length > 0) {
      flattenOrgTree(node.children, botById, out)
    }
  }
}

export function PelagoTeamOrgSidebar({
  hostId,
  bots,
  orgState,
  variant = 'embedded',
  headerAccessory,
  onNavigateTeamSection
}: {
  hostId: ExecutionHostId
  bots: readonly Bot[]
  orgState?: PelagoOrgStateSnapshot | null
  /** 'embedded' renders beside ZtcDashboardPage Team tabs; 'sidebar' fills the left sidebar column during Bot chat. */
  variant?: 'embedded' | 'sidebar'
  headerAccessory?: React.ReactNode
  onNavigateTeamSection?: (section: ZtcDashboardSection) => void
}): React.JSX.Element {
  const t = useTranslate()
  const allGroups = useBotGroups()
  const deleteGroup = useBotGroupDelete()
  const hiddenKeys = usePelagoHiddenBotKeys()
  const activeWorktreeId = useAppStore((s) => s.activeWorktreeId)
  const activeWorkspaceHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId ?? null)
  const activeView = useAppStore((s) => s.activeView)
  const activeRoomId = useAppStore(selectActiveBotGroupRoomId)

  const [viewMode, setViewMode] = useState<TeamSidebarViewMode>('tree')
  const [query, setQuery] = useState('')
  const [hiddenExpanded, setHiddenExpanded] = useState(false)
  const [configBotKey, setConfigBotKey] = useState<string | null>(null)
  const [newMenuOpen, setNewMenuOpen] = useState(false)
  const [newBotOpen, setNewBotOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [editingGroup, setEditingGroup] = useState<BotGroup | 'new' | null>(null)

  const hostGroups = useMemo(
    () => allGroups.filter((group) => group.hostId === hostId),
    [allGroups, hostId]
  )
  const botHomes = useBotHomeWorkspaces(bots, hostGroups)
  const unreadByBotKey = useMemo(() => {
    const map = new Map<string, boolean>()
    for (const bot of bots) {
      if (botHomes.find((entry) => isBotHome(entry, bot))?.isUnread) {
        map.set(botRefKey(bot), true)
      }
    }
    return map
  }, [botHomes, bots])

  const activeGroupId =
    activeView === 'terminal' && activeRoomId
      ? (findBotGroupRoom(hostGroups, activeRoomId)?.group.id ?? null)
      : null

  const normalizedQuery = query.trim().toLowerCase()
  const visibleBots = useMemo(
    () =>
      bots.filter(
        (bot) =>
          !isPelagoBotSidebarHidden(bot, hiddenKeys) && botMatchesSidebarQuery(bot, normalizedQuery)
      ),
    [bots, hiddenKeys, normalizedQuery]
  )
  const hiddenBots = useMemo(
    () =>
      bots.filter(
        (bot) =>
          isPelagoBotSidebarHidden(bot, hiddenKeys) && botMatchesSidebarQuery(bot, normalizedQuery)
      ),
    [bots, hiddenKeys, normalizedQuery]
  )
  const filteredGroups = useMemo(
    () =>
      normalizedQuery
        ? hostGroups.filter((group) => group.name.toLowerCase().includes(normalizedQuery))
        : hostGroups,
    [hostGroups, normalizedQuery]
  )
  const showHiddenList = hiddenExpanded || normalizedQuery.length > 0

  const rows = useMemo<FlattenedTreeRow[]>(() => {
    if (viewMode === 'list' || normalizedQuery) {
      return visibleBots.map((bot) => ({ bot, depth: 0 }))
    }
    const botById = new Map(visibleBots.map((bot) => [bot.id, bot]))
    const out: FlattenedTreeRow[] = []
    flattenOrgTree(buildOrgTreeNodes(visibleBots, orgState?.departments), botById, out)
    return out
  }, [normalizedQuery, orgState?.departments, viewMode, visibleBots])

  const configBot = useMemo(
    () => (configBotKey ? (bots.find((b) => botRefKey(b) === configBotKey) ?? null) : null),
    [bots, configBotKey]
  )

  const isBotRowActive = (bot: Bot): boolean =>
    activeView === 'terminal' &&
    activeWorktreeId === folderWorkspaceKey(bot.folderWorkspaceId) &&
    (activeWorkspaceHostId === null || activeWorkspaceHostId === bot.hostId)

  const openBotChat = async (bot: Bot) => {
    try {
      const opened = await openBotHomeTab(bot)
      if (!opened) {
        toast.error(
          t('ztc.home.askChief.openChatFailed', 'Could not open {{name}}’s chat right now.', {
            name: bot.name
          })
        )
      }
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : t('ztc.home.askChief.openChatFailed', 'Could not open {{name}}’s chat right now.', {
              name: bot.name
            })
      )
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

  const openBotConfig = (bot: Bot) => {
    setBotSettingsPlace('sheet', { botId: bot.id, page: null })
    setConfigBotKey(botRefKey(bot))
  }

  const openNewBot = () => {
    setNewMenuOpen(false)
    setNewBotOpen(true)
  }

  const jumpTeamSection = (section: ZtcDashboardSection) => {
    if (onNavigateTeamSection) {
      onNavigateTeamSection(section)
      return
    }
    useAppStore.getState().openZtcDashboardPage(section)
  }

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
      <div className="flex flex-col gap-2 border-b border-worktree-sidebar-border px-2.5 pt-2.5 pb-2">
        <div className="flex items-center justify-between gap-1">
          <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-worktree-sidebar-foreground">
            <BotIcon className="size-3.5 shrink-0 text-primary" />
            <span className="truncate">{t('ztc.team.sidebar.title', 'Bot Team')}</span>
            <span className="text-3xs font-normal text-muted-foreground tabular-nums">
              {bots.length}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            <Button
              size="icon-xs"
              variant={viewMode === 'tree' ? 'secondary' : 'ghost'}
              aria-pressed={viewMode === 'tree'}
              aria-label={t('ztc.team.sidebar.viewTree', 'Org tree view')}
              title={t('ztc.team.sidebar.viewTree', 'Org tree view')}
              onClick={() => setViewMode('tree')}
            >
              <GitBranch className="size-3" />
            </Button>
            <Button
              size="icon-xs"
              variant={viewMode === 'list' ? 'secondary' : 'ghost'}
              aria-pressed={viewMode === 'list'}
              aria-label={t('ztc.team.sidebar.viewList', 'Flat list view')}
              title={t('ztc.team.sidebar.viewList', 'Flat list view')}
              onClick={() => setViewMode('list')}
            >
              <LayoutList className="size-3" />
            </Button>
            <BotSidebarNewMenu
              open={newMenuOpen}
              onOpenChange={setNewMenuOpen}
              canCreateGroup={bots.length >= 2}
              onNewBot={openNewBot}
              onImport={() => setImportOpen(true)}
              onNewGroup={() => setEditingGroup('new')}
            />
          </div>
        </div>

        {headerAccessory}

        {variant === 'sidebar' ? (
          <div className="flex flex-wrap items-center gap-1">
            <Button size="xs" variant="ghost" onClick={() => jumpTeamSection('org')}>
              <GitBranch className="size-3" />
              <span>{t('ztc.team.sidebar.quickOrg', 'Org')}</span>
            </Button>
            <Button size="xs" variant="ghost" onClick={() => jumpTeamSection('shared')}>
              <Layers className="size-3" />
              <span>{t('ztc.team.sidebar.quickShared', 'Shared')}</span>
            </Button>
            <Button size="xs" variant="ghost" onClick={() => jumpTeamSection('guide')}>
              <Compass className="size-3" />
              <span>{t('ztc.team.sidebar.quickPlaybooks', 'Playbooks')}</span>
            </Button>
          </div>
        ) : null}

        {bots.length > 0 || hostGroups.length > 0 ? (
          <div className="flex items-center gap-1.5 rounded-md border border-worktree-sidebar-border/80 bg-background/60 px-2 py-1 focus-within:ring-2 focus-within:ring-worktree-sidebar-ring">
            <Search className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('ztc.team.sidebar.searchPlaceholder', 'Filter bots or groups…')}
              aria-label={t('ztc.team.sidebar.searchPlaceholder', 'Filter bots or groups…')}
              className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
          </div>
        ) : null}
      </div>

      <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 py-2">
        {bots.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed border-worktree-sidebar-border px-3 py-5 text-center">
            <BotIcon className="size-5 text-muted-foreground" />
            <div className="text-xs font-medium text-foreground">
              {t('ztc.team.sidebar.emptyTitle', 'No bots yet')}
            </div>
            <div className="text-3xs text-muted-foreground">
              {t(
                'ztc.team.sidebar.emptyDesc',
                'Create your Chief of Staff or pick a ready-made template.'
              )}
            </div>
            <div className="flex flex-wrap justify-center gap-1.5 pt-1">
              <Button size="xs" onClick={openNewBot}>
                <Plus className="size-3" />
                <span>{t('ztc.team.sidebar.newBot', 'New Bot')}</span>
              </Button>
              <Button size="xs" variant="outline" onClick={() => openBotTemplates()}>
                <Sparkles className="size-3" />
                <span>{t('ztc.home.askChief.browseTemplates', 'Bot Templates')}</span>
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-0.5">
            {rows.map(({ bot, depth }) => (
              <PelagoTeamOrgNodeRow
                key={botRefKey(bot)}
                bot={bot}
                depth={depth}
                active={isBotRowActive(bot)}
                hidden={false}
                isUnread={unreadByBotKey.get(botRefKey(bot)) === true}
                onOpenChat={() => void openBotChat(bot)}
                onOpenSettings={() => openBotConfig(bot)}
                onToggleHidden={() => togglePelagoBotSidebarHidden(bot)}
              />
            ))}
            {rows.length === 0 &&
            hiddenBots.length === 0 &&
            filteredGroups.length === 0 &&
            normalizedQuery ? (
              <div className="px-2 py-3 text-center text-2xs text-muted-foreground">
                {t('ztc.team.sidebar.noMatches', 'No matching bots')}
              </div>
            ) : null}
          </div>
        )}

        <PelagoTeamSidebarGroupsSection
          groups={filteredGroups}
          bots={bots}
          activeGroupId={activeGroupId}
          onOpenGroup={(group) => void openGroupChat(group)}
          onCreateGroup={() => setEditingGroup('new')}
          onEditGroup={(group) => setEditingGroup(group)}
          onDeleteGroup={(group) => void deleteGroup(group)}
        />

        {hiddenBots.length > 0 ? (
          <div className="flex flex-col gap-0.5 border-t border-worktree-sidebar-border/80 pt-2">
            <button
              type="button"
              aria-expanded={showHiddenList}
              onClick={() => setHiddenExpanded((v) => !v)}
              className="flex items-center gap-1.5 rounded px-1.5 py-1 text-left text-3xs font-medium text-muted-foreground outline-none hover:text-worktree-sidebar-foreground focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring"
            >
              {showHiddenList ? (
                <ChevronDown className="size-3 shrink-0" />
              ) : (
                <ChevronRight className="size-3 shrink-0" />
              )}
              <EyeOff className="size-3 shrink-0" />
              <span className="flex-1 truncate">
                {t('ztc.team.sidebar.hiddenActive', 'Hidden but Active ({{count}})', {
                  count: hiddenBots.length
                })}
              </span>
            </button>
            {showHiddenList
              ? hiddenBots.map((bot) => (
                  <PelagoTeamOrgNodeRow
                    key={botRefKey(bot)}
                    bot={bot}
                    depth={0}
                    active={isBotRowActive(bot)}
                    hidden
                    isUnread={unreadByBotKey.get(botRefKey(bot)) === true}
                    onOpenChat={() => void openBotChat(bot)}
                    onOpenSettings={() => openBotConfig(bot)}
                    onToggleHidden={() => togglePelagoBotSidebarHidden(bot)}
                  />
                ))
              : null}
          </div>
        ) : null}
      </div>

      <PelagoBotConfigSheet
        hostId={hostId}
        configBot={configBot}
        onCloseConfig={() => setConfigBotKey(null)}
        newBotOpen={newBotOpen}
        onNewBotOpenChange={setNewBotOpen}
        importOpen={importOpen}
        onImportOpenChange={setImportOpen}
        editingGroup={editingGroup}
        onCloseGroupDialog={() => setEditingGroup(null)}
      />
    </aside>
  )
}
