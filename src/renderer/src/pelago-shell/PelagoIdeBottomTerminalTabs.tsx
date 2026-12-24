// Inline terminal session tabs strip with double-click rename and + / shell-profile dropdown for PelagoIdeBottomDock.
import { useMemo, useState } from 'react'
import { ChevronDown, Plus, TerminalSquare, X } from 'lucide-react'
import { createNonSecureContextUuid as createBrowserUuid } from '../../../shared/identifiers/non-secure-context-uuid'
import type { Tab } from '../../../shared/workspace-layout/tab-groups/tab-types'
import type { TerminalTab } from '../../../shared/workspace-layout/terminal-tab-types'
import { buildWindowsShellMenuEntries } from '@/components/tab-bar/create-menu/tab-bar-windows-shell-options'
import { resolveWindowsShellLaunchTarget } from '@/components/tab-bar/create-menu/windows-shell-launch'
import { shouldShowWindowsShellMenu } from '@/components/tab-bar/create-menu/windows-shell-menu-visibility'
import { closeTerminalTab } from '@/components/terminal/tab-lifecycle/terminal-tab-actions'
import { getActiveWorktreeRuntimeEnvironmentId } from '@/components/terminal/workbench/terminal-workspace-model'
import { focusTerminalTabSurface } from '@/components/terminal-pane/input/focus/focus-terminal-tab-surface'
import { ShellIcon } from '@/components/terminal/shells/ShellIcon'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { keepPaneFocusPressProps } from '@/lib/overlay-interaction/focus-keeping-press'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import { getConnectionIdFromState } from '@/lib/workspace/ownership/connection-owner-resolution'
import { runtimeEnvironmentIdOrLocalUnlessTwin } from '@/lib/workspace/ownership/worktree-runtime-owner'
import {
  getWindowsTerminalCapabilityOwnerKey,
  useWindowsTerminalCapabilities
} from '@/runtime/hosts/capabilities/windows-terminal-capabilities'
import { createWebRuntimeSessionTerminal } from '@/runtime/hosted-terminals/creation/web-runtime-terminal-creation'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { activateWebRuntimeSessionTab } from '@/runtime/web-session-tabs-sync/actions/web-runtime-session-tab-lifecycle'
import { isWebRuntimeSessionActive } from '@/runtime/web-session-tabs-sync/identity/web-runtime-session-environment'
import { useAppStore } from '@/store/index'

const EMPTY_TERMINAL_TABS: TerminalTab[] = []
const EMPTY_UNIFIED_TABS: Tab[] = []
const isWindowsClient = typeof navigator !== 'undefined' && navigator.userAgent.includes('Windows')

function activateBottomTerminalTab(worktreeId: string, tabId: string): void {
  const s = useAppStore.getState()
  const runtimeEnvironmentId = getActiveWorktreeRuntimeEnvironmentId(worktreeId)
  if (isWebRuntimeSessionActive(runtimeEnvironmentId)) {
    void activateWebRuntimeSessionTab({ worktreeId, tabId, environmentId: runtimeEnvironmentId })
  }
  const unifiedTab = (s.unifiedTabsByWorktree[worktreeId] ?? EMPTY_UNIFIED_TABS).find(
    (item) => item.contentType === 'terminal' && item.entityId === tabId
  )
  if (unifiedTab) {
    s.activateTab(unifiedTab.id, { worktreeId })
  }
  s.setActiveTab(tabId)
  s.setActiveTabType('terminal', worktreeId)
  focusTerminalTabSurface(tabId)
}

function createNewBottomTerminalTab(worktreeId: string, shellOverride?: string): void {
  const s = useAppStore.getState()
  const gid = s.activeGroupIdByWorktree[worktreeId] ?? s.groupsByWorktree[worktreeId]?.[0]?.id ?? worktreeId
  const runtimeEnvironmentId = getActiveWorktreeRuntimeEnvironmentId(worktreeId)
  if (isWebRuntimeSessionActive(runtimeEnvironmentId)) {
    void createWebRuntimeSessionTerminal(
      { worktreeId, environmentId: runtimeEnvironmentId, targetGroupId: gid, shell: shellOverride, activate: true },
      { userAct: true }
    )
    return
  }
  if (!shellOverride) {
    void s.openNewTerminalTabInActiveWorkspace(gid)
    return
  }
  const tabId = createBrowserUuid()
  s.createTab(worktreeId, gid, shellOverride, { id: tabId })
  s.setActiveTabType('terminal', worktreeId)
  focusTerminalTabSurface(tabId)
}

export function PelagoIdeBottomTerminalTabs({ worktreeId }: { worktreeId: string }): React.JSX.Element {
  const t = useTranslate()
  const terminalTabs = useAppStore((s) => s.tabsByWorktree[worktreeId] ?? EMPTY_TERMINAL_TABS)
  const activeTabId = useAppStore((s) => s.activeTabIdByWorktree[worktreeId] ?? s.activeTabId ?? null)
  const defaultWindowsShell = useAppStore((s) => s.settings?.terminalWindowsShell ?? 'powershell.exe')
  const pwshImpl = useAppStore((s) => s.settings?.terminalWindowsPowerShellImplementation ?? 'auto')
  const activeRuntimeEnvId = useAppStore((s) => runtimeEnvironmentIdOrLocalUnlessTwin(s, worktreeId))
  const worktreeConnectionId = useAppStore((s) => getConnectionIdFromState(s, worktreeId)?.trim() || null)
  const remotePlatform = useAppStore((s) =>
    worktreeConnectionId ? (s.sshConnectionStates.get(worktreeConnectionId)?.remotePlatform ?? null) : null
  )

  const [editingTabId, setEditingTabId] = useState<string | null>(null)
  const [editingDraft, setEditingDraft] = useState('')
  const [shellMenuOpen, setShellMenuOpen] = useState(false)

  const runtimeTarget = useMemo(() => runtimeTargetForOwnerEnvironment(activeRuntimeEnvId), [activeRuntimeEnvId])
  const caps = useWindowsTerminalCapabilities(
    shellMenuOpen && (isWindowsClient || Boolean(activeRuntimeEnvId) || Boolean(worktreeConnectionId)),
    false,
    getWindowsTerminalCapabilityOwnerKey(activeRuntimeEnvId, worktreeConnectionId),
    runtimeTarget,
    worktreeConnectionId,
    false
  )
  const showWindowsMenu = shouldShowWindowsShellMenu({
    activeRuntimeEnvironmentId: activeRuntimeEnvId,
    hostPlatform: worktreeConnectionId ? (remotePlatform ?? caps.hostPlatform) : caps.hostPlatform,
    isWindowsClient,
    worktreeHasRemoteConnection: Boolean(worktreeConnectionId)
  })
  const windowsShellEntries = useMemo(
    () =>
      buildWindowsShellMenuEntries(
        {
          showWindowsShellMenu: showWindowsMenu,
          hasShellLauncher: true,
          projectRuntimeShellMenuMode: null,
          defaultWindowsShell,
          gitBashAvailable: caps.gitBashAvailable,
          wslAvailable: caps.wslAvailable
        },
        t
      ),
    [caps.gitBashAvailable, caps.wslAvailable, defaultWindowsShell, showWindowsMenu, t]
  )

  const commitRename = (tabId: string): void => {
    const trimmed = editingDraft.trim()
    setEditingTabId(null)
    useAppStore.getState().setTabCustomTitle(tabId, trimmed || null)
    focusTerminalTabSurface(tabId)
  }

  return (
    <div
      data-pelago-ide-bottom-terminal-tabs=""
      className="scrollbar-none flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto px-2"
    >
      {terminalTabs.map((tab) => {
        const isCurrent = tab.id === activeTabId
        const isEditing = editingTabId === tab.id
        const label = tab.customTitle || tab.title || t('pelago.ide.tabTerminal', 'Terminal')
        return (
          <div
            key={tab.id}
            data-pelago-ide-bottom-terminal-tab={tab.id}
            className={cn(
              'group/term-pill flex h-[22px] max-w-44 shrink-0 items-center gap-1 rounded border pr-1 pl-1.5 text-2xs transition-colors',
              isCurrent
                ? 'border-border bg-background text-foreground shadow-2xs'
                : 'border-transparent text-muted-foreground hover:border-border/60 hover:bg-background/50 hover:text-foreground'
            )}
          >
            {isEditing ? (
              <input
                type="text"
                autoFocus
                data-pelago-ide-terminal-rename-input={tab.id}
                aria-label={t('pelago.ide.renameTerminalAria', 'Rename terminal tab')}
                value={editingDraft}
                onChange={(e) => setEditingDraft(e.target.value)}
                onBlur={() => commitRename(tab.id)}
                onKeyDown={(e) => {
                  if (isImeOwnedKeyboardEvent(e.nativeEvent)) {
                    return
                  }
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commitRename(tab.id)
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    setEditingTabId(null)
                  }
                }}
                className="h-4 w-24 rounded bg-muted px-1 text-2xs text-foreground outline-none ring-1 ring-ring"
              />
            ) : (
              <button
                type="button"
                {...keepPaneFocusPressProps}
                onClick={() => activateBottomTerminalTab(worktreeId, tab.id)}
                onDoubleClick={(event) => {
                  event.stopPropagation()
                  setEditingTabId(tab.id)
                  setEditingDraft(label)
                }}
                title={`${label} — ${t('pelago.ide.doubleClickRename', 'Double-click to rename')}`}
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 text-left focus-visible:outline-none"
              >
                <TerminalSquare className="size-3 shrink-0 opacity-75" aria-hidden />
                <span className="truncate">{label}</span>
              </button>
            )}
            <button
              type="button"
              aria-label={t('pelago.ide.closeTerminalTab', 'Close {{name}}', { name: label })}
              {...keepPaneFocusPressProps}
              onClick={(event) => {
                event.stopPropagation()
                closeTerminalTab(tab.id, { reason: 'user' })
              }}
              className={cn(
                'inline-flex size-3.5 shrink-0 cursor-pointer items-center justify-center rounded transition-opacity hover:bg-accent hover:text-accent-foreground focus-visible:opacity-100 focus-visible:outline-none',
                isCurrent ? 'opacity-70 hover:opacity-100' : 'opacity-0 group-hover/term-pill:opacity-80'
              )}
            >
              <X className="size-2.5" aria-hidden />
            </button>
          </div>
        )
      })}

      <div className="flex shrink-0 items-center">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={t('pelago.ide.newTerminal', 'New terminal')}
              data-pelago-ide-new-terminal=""
              {...keepPaneFocusPressProps}
              onClick={() => createNewBottomTerminalTab(worktreeId)}
            >
              <Plus className="size-3.5" aria-hidden />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {t('pelago.ide.newTerminal', 'New terminal')}
          </TooltipContent>
        </Tooltip>

        <DropdownMenu modal={false} open={shellMenuOpen} onOpenChange={setShellMenuOpen}>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={t('pelago.ide.newTerminalShellMenu', 'Select terminal profile')}
              data-pelago-ide-new-terminal-shell-menu=""
              {...keepPaneFocusPressProps}
              className="inline-flex h-5 w-3.5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ChevronDown className="size-2.5" aria-hidden />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" align="start" sideOffset={4} className="w-48">
            <DropdownMenuItem onSelect={() => createNewBottomTerminalTab(worktreeId)}>
              <TerminalSquare className="size-3.5 shrink-0" aria-hidden />
              <span>{t('pelago.ide.defaultShellProfile', 'Default Terminal')}</span>
            </DropdownMenuItem>
            {windowsShellEntries
              ? windowsShellEntries.map((entry) => (
                  <DropdownMenuItem
                    key={entry.shell}
                    onSelect={() =>
                      createNewBottomTerminalTab(
                        worktreeId,
                        resolveWindowsShellLaunchTarget(entry.shell, pwshImpl, caps.pwshAvailable)
                      )
                    }
                  >
                    <ShellIcon shell={entry.shell} size={14} />
                    <span>{entry.label}</span>
                  </DropdownMenuItem>
                ))
              : (['zsh', 'bash', 'sh'] as const).map((shellName) => (
                  <DropdownMenuItem
                    key={shellName}
                    onSelect={() => createNewBottomTerminalTab(worktreeId, shellName)}
                  >
                    <TerminalSquare className="size-3.5 shrink-0" aria-hidden />
                    <span>{shellName}</span>
                  </DropdownMenuItem>
                ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}
