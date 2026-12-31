// Inline workspace rename state for PelagoIdeWorkspaceTree triggered by workspace.rename shortcut.
import { useCallback, useEffect, useState } from 'react'
import {
  registerScrollToCurrentWorkspaceRevealListener,
  type ScrollToCurrentWorkspaceRevealRequestDetail
} from '@/lib/workspace/navigation/scroll-to-current-workspace-status'
import { useAppStore } from '@/store/index'
import type { ExecutionHostId } from '../../../shared/execution-host/execution-host'
import type { EnvSection } from './pelago-ide-workspace-tree-data'

export type PelagoIdeWorkspaceRenameState = {
  renamingKey: string | null
  draftName: string
  setDraftName: (next: string) => void
  commitRename: () => void
  cancelRename: () => void
}

type RenameTarget = {
  key: string
  worktreeId: string
  hostId: ExecutionHostId
  nameBefore: string
}

export function usePelagoIdeWorkspaceRename(
  sections: readonly EnvSection[],
  activeWorktreeId: string | null,
  activeExecutionHostId: ExecutionHostId | null
): PelagoIdeWorkspaceRenameState {
  const [target, setTarget] = useState<RenameTarget | null>(null)
  const [draftName, setDraftName] = useState('')

  const cancelRename = useCallback(() => {
    setTarget(null)
    setDraftName('')
  }, [])

  const commitRename = useCallback(() => {
    if (!target) {
      return
    }
    const trimmed = draftName.trim()
    const currentTarget = target
    setTarget(null)
    setDraftName('')
    if (!trimmed || trimmed === currentTarget.nameBefore) {
      return
    }
    void useAppStore
      .getState()
      .updateWorktreeMeta(
        currentTarget.worktreeId,
        { displayName: trimmed },
        { executionHostId: currentTarget.hostId }
      )
  }, [draftName, target])

  useEffect(() => {
    return registerScrollToCurrentWorkspaceRevealListener((event) => {
      const detail = (event as CustomEvent<ScrollToCurrentWorkspaceRevealRequestDetail | undefined>)
        .detail
      if (!detail || !('beginRename' in detail) || !detail.beginRename || !activeWorktreeId) {
        return
      }
      for (const section of sections) {
        for (const project of section.projects) {
          if (project.kind !== 'repo') {
            continue
          }
          const matched = project.items.find(
            (item) =>
              item.wt.id === activeWorktreeId &&
              (!activeExecutionHostId || item.hostId === activeExecutionHostId)
          )
          if (matched) {
            const nameBefore = matched.wt.displayName || matched.branchLabel
            setTarget({
              key: `${matched.hostId}:${matched.wt.id}`,
              worktreeId: matched.wt.id,
              hostId: matched.hostId,
              nameBefore
            })
            setDraftName(nameBefore)
            return
          }
        }
      }
    })
  }, [activeExecutionHostId, activeWorktreeId, sections])

  return {
    renamingKey: target?.key ?? null,
    draftName,
    setDraftName,
    commitRename,
    cancelRename
  }
}
