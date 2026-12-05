// O(1)-scoped session rows for a single worktree or folder workspace inside Pelago Simple Mode.
import { useMemo } from 'react'
import { FileCode2, GitBranch, Globe, MessageSquare, Terminal } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { activateStructuredAgentSessionTab } from '@/lib/agent-session/structured-agent-session-tab-activation'
import { cn } from '@/lib/class-names'
import {
  activateWorktreeFromSidebar,
  resumeEphemeralVmWorkspace
} from '@/lib/workspace/activation/sidebar-worktree-activation'
import {
  activateAndRevealFolderWorkspaceWithOutcome,
  activateAndRevealWorktreeWithOutcome
} from '@/lib/workspace/activation/worktree-activation'
import { isExecutionHostAliasForWorktree } from '@/lib/workspace/ownership/worktree-execution-host-alias'
import { clearClientHostedBrowserRowSelection } from '@/runtime/browser/client-hosting/client-hosted-browser-row-state'
import { useAppStore } from '@/store/index'
import { isEditorTabContentType } from '@/store/slices/editor/tabs/editor-tab-content-type'
import { selectActiveTabForWorktree } from '@/store/slices/tabs/active-tab-selection'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { isActiveSidebarWorkspace } from '../../../../shared/sidebar-list/selection/active-workspace'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'

const DEFAULT_BRANCH_NAMES = new Set(['main', 'master', 'HEAD', ''])

function isNonDefaultBranch(
  branch: string | null | undefined,
  isPrimaryWorktree: boolean
): boolean {
  if (isPrimaryWorktree || !branch) {
    return false
  }
  const short = branch.replace(/^refs\/heads\//, '').trim()
  return !DEFAULT_BRANCH_NAMES.has(short)
}

function sessionIcon(contentType: Tab['contentType']): React.JSX.Element {
  if (contentType === 'agent-session' || contentType === 'room') {
    return <MessageSquare className="size-3 shrink-0 text-primary" aria-hidden />
  }
  if (contentType === 'terminal') {
    return <Terminal className="size-3 shrink-0 text-muted-foreground" aria-hidden />
  }
  if (contentType === 'browser' || contentType === 'simulator') {
    return <Globe className="size-3 shrink-0 text-muted-foreground" aria-hidden />
  }
  return <FileCode2 className="size-3 shrink-0 text-muted-foreground" aria-hidden />
}

export function PelagoSimpleWorktreeSessions({
  worktreeId,
  executionHostId,
  runtimeOwnerEnvironmentId,
  branch,
  isPrimaryWorktree,
  showFallbackWhenEmpty,
  onSelectSession
}: {
  worktreeId: string
  executionHostId: ExecutionHostId
  runtimeOwnerEnvironmentId?: string | null
  branch?: string | null
  isPrimaryWorktree: boolean
  showFallbackWhenEmpty: boolean
  onSelectSession?: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const rawTabs = useAppStore((s) => s.unifiedTabsByWorktree[worktreeId])
  const terminalTabs = useAppStore((s) => s.tabsByWorktree[worktreeId])
  const browserTabs = useAppStore((s) => s.browserTabsByWorktree[worktreeId])
  // Scalar join keeps unrelated file edits in other worktrees from re-rendering this row.
  const openFileIdsKey = useAppStore((s) =>
    s.openFiles
      .filter((f) => f.worktreeId === worktreeId)
      .map((f) => f.id)
      .join('\0')
  )
  const isWorktreeActive = useAppStore(
    (s) =>
      s.activeView === 'terminal' &&
      isActiveSidebarWorkspace(
        {
          id: worktreeId,
          hostId: executionHostId,
          runtimeOwnerEnvironmentId: runtimeOwnerEnvironmentId ?? undefined
        },
        { worktreeId: s.activeWorktreeId, hostId: s.activeWorkspaceExecutionHostId ?? null }
      )
  )
  const activeTabId = useAppStore((s) =>
    s.activeView === 'terminal' &&
    isActiveSidebarWorkspace(
      {
        id: worktreeId,
        hostId: executionHostId,
        runtimeOwnerEnvironmentId: runtimeOwnerEnvironmentId ?? undefined
      },
      { worktreeId: s.activeWorktreeId, hostId: s.activeWorkspaceExecutionHostId ?? null }
    )
      ? (selectActiveTabForWorktree(s, worktreeId)?.id ?? null)
      : null
  )

  const tabs = useMemo(() => {
    if (!rawTabs || rawTabs.length === 0) {
      return []
    }
    const terminalIds = new Set((terminalTabs ?? []).map((entry) => entry.id))
    const browserIds = new Set((browserTabs ?? []).map((entry) => entry.id))
    const openFileIds = new Set(openFileIdsKey ? openFileIdsKey.split('\0') : [])
    const worktreeRef = {
      id: worktreeId,
      hostId: executionHostId,
      runtimeOwnerEnvironmentId: runtimeOwnerEnvironmentId ?? undefined
    }
    return rawTabs.filter((tab) => {
      if (
        tab.executionHostId &&
        !isExecutionHostAliasForWorktree(tab.executionHostId, worktreeRef)
      ) {
        return false
      }
      if (tab.contentType === 'terminal') {
        return terminalIds.has(tab.entityId)
      }
      if (tab.contentType === 'browser') {
        return browserIds.has(tab.entityId)
      }
      if (isEditorTabContentType(tab.contentType)) {
        return openFileIds.has(tab.entityId)
      }
      return true
    })
  }, [
    browserTabs,
    executionHostId,
    openFileIdsKey,
    rawTabs,
    runtimeOwnerEnvironmentId,
    terminalTabs,
    worktreeId
  ])

  const branchLabel = isNonDefaultBranch(branch, isPrimaryWorktree)
    ? (branch ?? '').replace(/^refs\/heads\//, '')
    : null

  const openSession = (tab: Tab) => {
    onSelectSession?.()
    const scope = parseWorkspaceKey(worktreeId)
    const outcome =
      scope?.type === 'folder'
        ? activateAndRevealFolderWorkspaceWithOutcome(scope.folderWorkspaceId, {
            navigationIntent: 'user-open',
            showWorkspaceList: true,
            executionHostId,
            providesInitialSurface: true
          })
        : activateAndRevealWorktreeWithOutcome(worktreeId, {
            navigationIntent: 'user-open',
            showWorkspaceList: true,
            revealInSidebar: false,
            executionHostId,
            providesInitialSurface: true
          })
    if (!('opened' in outcome)) {
      return
    }
    const state = useAppStore.getState()
    if (state.activeView !== 'terminal' || state.activeWorktreeId !== worktreeId) {
      return
    }
    if (tab.contentType === 'agent-session') {
      clearClientHostedBrowserRowSelection()
      activateStructuredAgentSessionTab({ worktreeId, tabId: tab.id })
    } else {
      if (tab.groupId) {
        state.focusGroup(worktreeId, tab.groupId)
      }
      if (tab.contentType === 'terminal') {
        state.setActiveTab(tab.entityId)
        state.activateTab(tab.id, { worktreeId, preservePreview: true })
        state.setActiveTabType('terminal', worktreeId)
      } else if (tab.contentType === 'browser') {
        state.setActiveBrowserTab(tab.entityId)
        state.activateTab(tab.id, { worktreeId, preservePreview: true })
        state.setActiveTabType('browser', worktreeId)
      } else if (tab.contentType === 'simulator') {
        state.setActiveTab(tab.id)
        state.activateTab(tab.id, { worktreeId, preservePreview: true })
        state.setActiveTabType('simulator', worktreeId)
      } else if (isEditorTabContentType(tab.contentType)) {
        state.setActiveFile(tab.entityId)
        state.activateTab(tab.id, { worktreeId, preservePreview: true })
        state.setActiveTabType('editor', worktreeId)
      } else {
        state.activateTab(tab.id, { worktreeId, preservePreview: true })
      }
    }
    if (scope?.type !== 'folder') {
      void resumeEphemeralVmWorkspace(worktreeId)
    }
  }

  const openWorkspace = () => {
    onSelectSession?.()
    void activateWorktreeFromSidebar(worktreeId, executionHostId)
  }

  if (tabs.length === 0) {
    if (!showFallbackWhenEmpty) {
      return null
    }
    return (
      <button
        type="button"
        aria-current={isWorktreeActive ? 'page' : undefined}
        onClick={openWorkspace}
        className={cn(
          'flex w-full items-center gap-2 rounded-md py-1 pr-2 pl-6 text-left text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring',
          isWorktreeActive
            ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
            : 'text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground'
        )}
      >
        <Terminal className="size-3 shrink-0 opacity-70" aria-hidden />
        <span className="min-w-0 flex-1 truncate">
          {branchLabel ?? t('ztc.code.simple.openWorkspace', 'Open workspace')}
        </span>
      </button>
    )
  }

  return (
    <>
      {tabs.map((tab) => {
        const active = isWorktreeActive && activeTabId === tab.id
        const label =
          tab.customLabel?.trim() ||
          tab.generatedLabel?.trim() ||
          tab.aiVaultTitle?.title?.trim() ||
          tab.label?.trim() ||
          (tab.contentType === 'agent-session'
            ? t('ztc.code.simple.untitledChat', 'Agent Chat')
            : t('ztc.code.simple.untitledTerminal', 'Terminal'))
        return (
          <button
            key={tab.id}
            type="button"
            aria-current={active ? 'page' : undefined}
            onClick={() => openSession(tab)}
            className={cn(
              'flex w-full items-center gap-2 rounded-md py-1 pr-2 pl-6 text-left text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-worktree-sidebar-ring',
              active
                ? 'bg-worktree-sidebar-accent font-medium text-worktree-sidebar-accent-foreground'
                : 'text-worktree-sidebar-foreground/75 hover:bg-worktree-sidebar-foreground/8 hover:text-worktree-sidebar-foreground'
            )}
          >
            {sessionIcon(tab.contentType)}
            <span className="min-w-0 flex-1 truncate">{label}</span>
            {branchLabel ? (
              <span
                title={branchLabel}
                className="inline-flex max-w-20 shrink-0 items-center gap-0.5 truncate rounded bg-worktree-sidebar-foreground/8 px-1 py-0.5 text-3xs text-muted-foreground"
              >
                <GitBranch className="size-2.5 shrink-0" aria-hidden />
                <span className="truncate">{branchLabel}</span>
              </span>
            ) : null}
          </button>
        )
      })}
    </>
  )
}
