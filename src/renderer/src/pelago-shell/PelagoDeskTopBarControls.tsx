// Inline session switcher (+ new chat/thread/terminal) and pane controls hosted in PelagoTopBar for Employee Desks and Channels.
import {
  ChevronDown,
  FileText,
  MessageSquarePlus,
  Plus,
  ShieldOff,
  SquareSplitVertical,
  Terminal
} from 'lucide-react'
import { toast } from 'sonner'
import { useShallow } from 'zustand/react/shallow'
import { botErrorMessage } from '@/components/bots/bot-presentation'
import { useBotForChatTab } from '@/components/bots/bot-workspace'
import { useBotNewChatLaunch } from '@/components/bots/use-bot-new-chat-launch'
import { NativeChatSettingsButton } from '@/components/native-chat/appearance/NativeChatSettingsButton'
import { useRevokeToolPermissions } from '@/components/native-chat/pane/actions/use-revoke-tool-permissions'
import { runNativeChatSplitTarget } from '@/components/native-chat/pane/routing/native-chat-layout-actions'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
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
import { useIsSingleLeafBotDesk } from './use-pelago-desk-tab-strip'

function BotSessionActions({
  bot,
  groupId,
  activeSession
}: {
  bot: Bot
  groupId: string | undefined
  activeSession: { sessionId: string; agent: string; executionHostId?: ExecutionHostId } | null
}) {
  const t = useTranslate()
  const offline = useBotHostOffline(bot.hostId)
  const { newHomeChat, startSideChat } = useBotNewChatLaunch(bot)
  const openNewTerminal = useAppStore((s) => s.openNewTerminalTabInActiveWorkspace)
  const openNewMarkdown = useAppStore((s) => s.openNewMarkdownInActiveWorkspace)
  const revokePermissions = useRevokeToolPermissions(
    activeSession?.sessionId ?? '',
    activeSession?.executionHostId,
    activeSession?.agent
  )

  return (
    <>
      <DropdownMenuLabel>
        {t('pelago.desk.sessionMenuLabel', 'Desk conversations')}
      </DropdownMenuLabel>
      <DropdownMenuItem disabled={offline} onSelect={() => void newHomeChat()}>
        <MessageSquarePlus className="size-3.5" aria-hidden />
        <span>{t('bots.newHomeChat.action', 'New Home Chat')}</span>
      </DropdownMenuItem>
      <DropdownMenuItem disabled={offline} onSelect={() => startSideChat(bot.agent)}>
        <Plus className="size-3.5" aria-hidden />
        <span>{t('pelago.desk.newSideChat', 'New side chat')}</span>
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
      <DropdownMenuItem
        disabled={offline || !groupId}
        onSelect={() => {
          if (!groupId) {
            return
          }
          void openNewMarkdown(groupId).catch((err: unknown) =>
            toast.error(err instanceof Error ? err.message : String(err))
          )
        }}
      >
        <FileText className="size-3.5" aria-hidden />
        <span>{t('pelago.desk.newNote', 'New Markdown note')}</span>
      </DropdownMenuItem>
      {activeSession && revokePermissions.supported ? (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            disabled={offline || revokePermissions.pending}
            onSelect={() => void revokePermissions.revoke()}
          >
            <ShieldOff className="size-3.5" aria-hidden />
            <span>
              {t('components.native-chat.revokeToolPermissions', 'Revoke Tool Permissions')}
            </span>
          </DropdownMenuItem>
        </>
      ) : null}
    </>
  )
}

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
  const { groupId, tabCount, activeSessionId, activeSessionAgent, activeSessionHostId } =
    useAppStore(
      useShallow((state) => {
        if (!worktreeId) {
          return {
            groupId: undefined,
            tabCount: 0,
            activeSessionId: null,
            activeSessionAgent: undefined,
            activeSessionHostId: undefined
          }
        }
        const groups = state.groupsByWorktree[worktreeId]
        const activeGroupId = state.activeGroupIdByWorktree[worktreeId] ?? groups?.[0]?.id
        const activeGroup = groups?.find((g) => g.id === activeGroupId) ?? groups?.[0]
        const tabs = state.unifiedTabsByWorktree[worktreeId]
        const activeTabId = activeGroup?.activeTabId
        const activeTab =
          (activeTabId ? tabs?.find((entry) => entry.id === activeTabId) : undefined) ??
          (activeGroupId
            ? tabs?.find(
                (entry) => entry.groupId === activeGroupId && entry.contentType === 'agent-session'
              )
            : undefined)
        const sessionTab = activeTab?.contentType === 'agent-session' ? activeTab : undefined
        return {
          groupId: activeGroupId,
          tabCount: tabs?.length ?? 0,
          activeSessionId: sessionTab?.entityId ?? activeBot?.chatSessionId ?? null,
          activeSessionAgent: sessionTab?.agentSessionAgent ?? activeBot?.agent,
          activeSessionHostId: sessionTab?.executionHostId
        }
      })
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
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-pelago-desk-session-pill=""
          aria-label={label}
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full border border-border/80 bg-card/75 px-2 text-3xs font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="hidden sm:inline">{label}</span>
          {tabCount > 1 ? (
            <span className="rounded-full bg-muted px-1 font-mono text-3xs text-muted-foreground tabular-nums">
              {tabCount}
            </span>
          ) : null}
          <ChevronDown className="size-3 text-muted-foreground" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {activeBot ? (
          <BotSessionActions bot={activeBot} groupId={groupId} activeSession={activeSession} />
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
