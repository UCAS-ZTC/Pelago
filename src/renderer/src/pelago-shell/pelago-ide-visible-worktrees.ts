// Which workspaces the engineering tree lists while sleeping ones are hidden, by the same rules as the sidebar.
import { computeVisibleWorktrees } from '@/components/sidebar/worktree-list/listing/compute-visible-worktrees'
import { buildVisibleWorktreeOptionsFromState } from '@/components/sidebar/worktree-list/listing/visible-worktree-options-from-state'
import { useAppStore } from '@/store/index'
import { getIndexedRepoMap } from '@/store/repos/repository-catalog-index'
import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'

export function readAwakeWorktreeIds(): ReadonlySet<string> {
  const state = useAppStore.getState()
  const options = buildVisibleWorktreeOptionsFromState(
    state,
    readRuntimeStatuses(),
    getIndexedRepoMap(state.repos)
  )
  return new Set(computeVisibleWorktrees(selectWorktreesByRepo(state), [], options).map((wt) => wt.id))
}
