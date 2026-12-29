// Inline session switcher (+ new chat/thread/terminal) and pane controls hosted in PelagoTopBar for Employee Desks and Channels.
import { useMemo, useState } from 'react'
import { ChevronDown, MessageSquarePlus, ShieldOff, SquareSplitVertical, Terminal } from 'lucide-react'
import { toast } from 'sonner'
import { useShallow } from 'zustand/react/shallow'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { useBotOwnChatTree } from '@/components/bots/use-bot-chat-tree'
import { useFinishedTaskFoldContext } from '@/components/bots/use-finished-task-chats'
import { useBotForChatTab } from '@/components/bots/bot-workspace'
import { NativeChatSettingsButton } from '@/components/native-chat/appearance/NativeChatSettingsButton'
import { useRevokeToolPermissions } from '@/components/native-chat/pane/actions/use-revoke-tool-permissions'
import { runNativeChatSplitTarget } from '@/components/native-chat/pane/routing/native-chat-layout-actions'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { openBotGroup, startBotGroupThread } from '@/lib/bot-group-catalog'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { useAppStore } from '@/store/index'
import type { Bot } from '../../../shared/bot-types'
import type { BotGroup } from '../../../shared/bots/bot-group'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import {
  countPelagoDeskVisibleTabs,
  PelagoDeskBotChatsMenuSection,
  PelagoDeskBotSessionActions
} from './PelagoDeskBotChatsMenuSection'
import { useIsSingleLeafBotDesk } from './use-pelago-desk-tab-strip'

function GroupSessionActions({
  group,
  threadId,
  groupId
}: {
  group: BotGroup
  threadId: string | null
  groupId: string | undefined
}) {
  const t = useTranslate()
  const offline = useBotHostOffline(group.hostId)
  const openNewTerminal = useAppStore((s) => s.openNewTerminalTabInActiveWorkspace)

  return (
    <>
      {threadId ? (
        <DropdownMenuItem onSelect={() => void openBotGroup(group)}>
          <MessageSquarePlus className="size-3.5" aria-hidden />
          <span>{t('pelago.desk.channelMain', 'Main channel')}</span>
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem
        disabled={offline || group.members.length === 0}
        onSelect={() =>
          void startBotGroupThread(group).catch((error: unknown) =>
            toast.error(botErrorMessage(error))
          )
        }
      >
        <MessageSquarePlus className="size-3.5" aria-hidden />
        <span>{t('bots.groups.newThread', 'New thread in {{name}}', { name: group.name })}</span>
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        disabled={offline || !groupId}
        onSelect={() => {
          if (!groupId) {
            return
          }
          void openNewTerminal(groupId).catch((err: unknown) =>
            toast.error(err instanceof Error ? err.message : String(err))
          )
        }}
      >
        <Terminal className="size-3.5" aria-hidden />
        <span>{t('pelago.desk.openTerminal', 'Open terminal')}</span>
      </DropdownMenuItem>
    </>
  )
}

export function PelagoDeskSessionPill({
  activeBot,
  activeGroup,
  activeGroupThreadId = null,
  worktreeId
}: {
  activeBot: Bot | null
  activeGroup: BotGroup | null
  activeGroupThreadId?: string | null
  worktreeId: string | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const [menuOpen, setMenuOpen] = useState(false)
  const [showFinished, setShowFinished] = useState(false)
  const botChatTree = useBotOwnChatTree(activeBot)
  const { groupId, tabs, activeSessionId, activeSessionAgent, activeSessionHostId } = useAppStore(
    useShallow((state) => {
      if (!worktreeId) {
        return {
          groupId: undefined,
          tabs: undefined,
          activeSessionId: null,
          activeSessionAgent: undefined,
          activeSessionHostId: undefined
        }
      }
      const groups = state.groupsByWorktree[worktreeId]
      const activeGroupId = state.activeGroupIdByWorktree[worktreeId] ?? groups?.[0]?.id
      const activeGroupObj = groups?.find((g) => g.id === activeGroupId) ?? groups?.[0]
      const worktreeTabs = state.unifiedTabsByWorktree[worktreeId]
      const activeTabId = activeGroupObj?.activeTabId
      const activeTab =
        (activeTabId ? worktreeTabs?.find((entry) => entry.id === activeTabId) : undefined) ??
        (activeGroupId
          ? worktreeTabs?.find(
              (entry) => entry.groupId === activeGroupId && entry.contentType === 'agent-session'
            )
          : undefined)
      const sessionTab = activeTab?.contentType === 'agent-session' ? activeTab : undefined
      return {
        groupId: activeGroupId,
        tabs: worktreeTabs,
        activeSessionId: sessionTab?.entityId ?? activeBot?.chatSessionId ?? null,
        activeSessionAgent: sessionTab?.agentSessionAgent ?? activeBot?.agent,
        activeSessionHostId: sessionTab?.executionHostId
      }
    })
  )
  const extraActive = useMemo(
    () => (activeSessionId ? [activeSessionId] : []),
    [activeSessionId]
  )
  const foldCtx = useFinishedTaskFoldContext(activeBot, botChatTree.chats, {
    alwaysTrackWorkspaceActiveTabs: true,
    extraActiveSessionIds: extraActive
  })
  const tabCount = useMemo(
    () => (activeBot ? countPelagoDeskVisibleTabs(tabs, botChatTree.chats, foldCtx) : (tabs?.length ?? 0)),
    [tabs, activeBot, botChatTree.chats, foldCtx]
  )
  const activeSession =
    activeBot && activeSessionId && activeSessionAgent
      ? {
          sessionId: activeSessionId,
          agent: activeSessionAgent,
          executionHostId: activeSessionHostId
        }
      : null

  if (!activeBot && !activeGroup) {
    return null
  }

  const label = activeBot
    ? t('bots.tabs.homeTitle', 'Home')
    : activeGroupThreadId
      ? t('pelago.desk.channelThread', 'Thread')
      : t('pelago.desk.channelMain', 'Main channel')

  return (
    <DropdownMenu
      open={menuOpen}
      onOpenChange={(next) => {
        setMenuOpen(next)
        if (!next) {
          setShowFinished(false)
        }
      }}
      modal={false}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-pelago-desk-session-pill=""
          aria-label={label}
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-border/80 bg-card/75 px-2 text-3xs font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="hidden sm:inline">{label}</span>
          {tabCount > 1 ? (
            <span
              data-pelago-desk-session-count=""
              className="rounded-full bg-muted px-1 font-mono text-3xs text-muted-foreground tabular-nums"
            >
              {tabCount}
            </span>
          ) : null}
          <ChevronDown className="size-3 text-muted-foreground" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64 max-w-[calc(100vw-2rem)]">
        {activeBot ? (
          <>
            <PelagoDeskBotChatsMenuSection
              bot={activeBot}
              chats={botChatTree.chats}
              foldCtx={foldCtx}
              activeSessionId={activeSessionId}
              showFinished={showFinished}
              onToggleFinished={() => setShowFinished((open) => !open)}
            />
            <PelagoDeskBotSessionActions
              bot={activeBot}
              groupId={groupId}
              activeSession={activeSession}
            />
          </>
        ) : null}
        {!activeBot && activeGroup ? (
          <GroupSessionActions
            group={activeGroup}
            threadId={activeGroupThreadId}
            groupId={groupId}
          />
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function PelagoDeskPaneActions({
  activeBot,
  worktreeId
}: {
  activeBot: Bot | null
  worktreeId: string | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const singleLeafDesk = useIsSingleLeafBotDesk(activeBot ? worktreeId : null)
  const target = useAppStore(
    useShallow(
      (
        state
      ): {
        tabId: string | null
        groupId: string | null
        sessionId: string | null
        agent: string | undefined
        tabHostId: ExecutionHostId | undefined
      } => {
        if (!worktreeId || !activeBot) {
          return {
            tabId: null,
            groupId: null,
            sessionId: null,
            agent: undefined,
            tabHostId: undefined
          }
        }
        const group = state.groupsByWorktree[worktreeId]?.[0]
        const tabs = state.unifiedTabsByWorktree[worktreeId]
        const sole = group ? tabs?.find((entry) => entry.groupId === group.id) : undefined
        const isAgentTab = sole?.contentType === 'agent-session'
        return {
          tabId: isAgentTab ? sole.id : null,
          groupId: group?.id ?? null,
          sessionId: isAgentTab ? sole.entityId : null,
          agent: isAgentTab ? (sole.agentSessionAgent ?? activeBot.agent) : undefined,
          tabHostId: sole?.executionHostId
        }
      }
    )
  )
  const ownerBot = useBotForChatTab(target.tabId ? worktreeId : null, target.tabHostId)
  const revokePermissions = useRevokeToolPermissions(
    target.sessionId ?? '',
    target.tabHostId,
    target.agent
  )

  if (
    !activeBot ||
    !singleLeafDesk ||
    !target.tabId ||
    !target.groupId ||
    ownerBot === null ||
    ownerBot.id !== activeBot.id ||
    ownerBot.hostId !== activeBot.hostId
  ) {
    return null
  }

  const splitLabel = t('components.native-chat.splitRight', 'Split Right')
  const revokePermissionsLabel = t(
    'components.native-chat.revokeToolPermissions',
    'Revoke Tool Permissions'
  )
  const { tabId, groupId } = target

  return (
    <div data-pelago-desk-actions="" className="flex items-center gap-0.5">
      {target.sessionId && revokePermissions.supported ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={revokePermissionsLabel}
              data-pelago-desk-revoke-permissions=""
              disabled={revokePermissions.pending}
              onClick={() => void revokePermissions.revoke()}
            >
              <ShieldOff className="size-3.5" aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {revokePermissionsLabel}
          </TooltipContent>
        </Tooltip>
      ) : null}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            aria-label={splitLabel}
            data-contextual-tour-target="chat-pane-split-target"
            onClick={() =>
              runNativeChatSplitTarget(
                { kind: 'workspace-tab', unifiedTabId: tabId, groupId },
                'right'
              )
            }
          >
            <SquareSplitVertical className="size-3.5" aria-hidden />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={4}>
          {splitLabel}
        </TooltipContent>
      </Tooltip>
      <NativeChatSettingsButton variant="ghost" />
    </div>
  )
}
