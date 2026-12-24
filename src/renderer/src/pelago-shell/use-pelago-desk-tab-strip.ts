// Decides when Pelago's single-pane Employee Desk or Group Channel hides Orca's IDE tab strip (host-qualified).
import { useShallow } from 'zustand/react/shallow'
import { useBotForChatTab } from '@/components/bots/bot-workspace'
import { useIsQuickCommandEditorOpen } from '@/components/tab-bar/quick-commands/quick-command-editor-presence'
import { useBotGroups } from '@/lib/bot-group-list'
import { useClientHostedBrowserRows } from '@/runtime/browser/client-hosting/client-hosted-browser-row-state'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { TabGroupLayoutNode } from '../../../shared/workspace-layout/tab-groups/tab-types'
import { findBotGroupRoom } from '../../../shared/bots/bot-group'
import { folderWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import { usePelagoIdeDedicatedEditorActive } from './pelago-ide-layout-store'
import { usePelagoTopBarMounted } from './pelago-topbar-context'

type SoleTabSummary = {
  single: boolean
  contentType: string | null
  executionHostId: ExecutionHostId | undefined
  entityId: string | null
}

const NOT_SINGLE: SoleTabSummary = {
  single: false,
  contentType: null,
  executionHostId: undefined,
  entityId: null
}

function summarizeSoleTab(
  tabs:
    | readonly {
        groupId: string
        contentType: string
        executionHostId?: ExecutionHostId
        entityId: string
      }[]
    | undefined,
  groupId: string
): SoleTabSummary {
  if (!tabs || tabs.length === 0) {
    return NOT_SINGLE
  }
  let match: (typeof tabs)[number] | null = null
  for (const tab of tabs) {
    if (tab.groupId === groupId) {
      if (match !== null) {
        return NOT_SINGLE
      }
      match = tab
    }
  }
  if (!match) {
    return NOT_SINGLE
  }
  return {
    single: true,
    contentType: match.contentType,
    executionHostId: match.executionHostId,
    entityId: match.entityId
  }
}

export function usePelagoSuppressDeskTabStrip(
  worktreeId: string,
  layout: TabGroupLayoutNode
): boolean {
  const topbarMounted = usePelagoTopBarMounted()
  const ideDedicatedEditorActive = usePelagoIdeDedicatedEditorActive(worktreeId)
  const quickCommandEditorOpen = useIsQuickCommandEditorOpen(worktreeId)
  const clientHostedRows = useClientHostedBrowserRows(worktreeId)
  const leafGroupId = layout.type === 'leaf' ? layout.groupId : null

  const sole = useAppStore(
    useShallow((state): SoleTabSummary => {
      if (!topbarMounted || !leafGroupId) {
        return NOT_SINGLE
      }
      return summarizeSoleTab(state.unifiedTabsByWorktree[worktreeId], leafGroupId)
    })
  )

  const checkBot = topbarMounted && sole.single && sole.contentType === 'agent-session'
  const matchedBot = useBotForChatTab(checkBot ? worktreeId : null, sole.executionHostId)

  const checkRoom =
    topbarMounted && sole.single && sole.contentType === 'room' && sole.entityId !== null
  const allGroups = useBotGroups(checkRoom)
  const matchedGroup =
    checkRoom && sole.entityId !== null
      ? findBotGroupRoom(
          allGroups.filter(
            (group) =>
              folderWorkspaceKey(group.folderWorkspaceId) === worktreeId &&
              (!sole.executionHostId || group.hostId === sole.executionHostId)
          ),
          sole.entityId
        ) !== undefined
      : false

  return (
    ideDedicatedEditorActive ||
    (topbarMounted &&
      leafGroupId !== null &&
      !quickCommandEditorOpen &&
      clientHostedRows.length === 0 &&
      sole.single &&
      ((sole.contentType === 'agent-session' && matchedBot !== null) ||
        (sole.contentType === 'room' && matchedGroup)))
  )
}

export function useIsSingleLeafBotDesk(worktreeId: string | null): boolean {
  return useAppStore((state) => {
    if (!worktreeId) {
      return false
    }
    const groups = state.groupsByWorktree[worktreeId]
    if (!groups || groups.length !== 1) {
      return false
    }
    const groupId = groups[0]?.id
    if (!groupId) {
      return false
    }
    const summary = summarizeSoleTab(state.unifiedTabsByWorktree[worktreeId], groupId)
    return summary.single && summary.contentType === 'agent-session'
  })
}
