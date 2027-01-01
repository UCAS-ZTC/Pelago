// Branch switcher command palette dialog invoked from PelagoIdeWorkspaceTree rows.
import { useEffect, useMemo } from 'react'
import { GitBranch } from 'lucide-react'
import { useBranchPicker } from '@/components/right-sidebar/source-control/branches/use-branch-picker'
import {
  CommandDialog,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'
import { useTranslate } from '@/i18n/use-translate'
import { activateAndRevealWorktree } from '@/lib/workspace/activation/worktree-activation'
import { useAppStore } from '@/store/index'
import { getIndexedWorktreeMap } from '@/store/slices/worktrees/listing/worktree-catalog-index'
import { selectWorktreesByRepo } from '@/store/workspaces/catalog/workspace-record-fields'
import { getExecutionHostLabel } from '../../../shared/execution-host/execution-host'
import type { BranchSwitchTarget } from './pelago-ide-workspace-tree-data'

export function WorkspaceTreeBranchDialog({
  target,
  onClose
}: {
  target: BranchSwitchTarget
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  // oxlint-disable-next-line app-store-performance/no-whole-hot-map-selector -- a branch may be checked out in any workspace; the dialog is open for a moment only.
  const worktreesByRepo = useAppStore(selectWorktreesByRepo)
  const workspacesMap = useMemo(() => getIndexedWorktreeMap(worktreesByRepo), [worktreesByRepo])
  const picker = useBranchPicker({
    context: {
      target: target.clientTarget,
      worktreeId: target.worktree.id,
      worktreePath: target.worktree.path
    },
    repoId: target.repo.id,
    hostId: target.hostId,
    hostLabel: getExecutionHostLabel(target.hostId),
    workspaceLabel: target.repo.displayName || target.worktree.displayName,
    workspaces: workspacesMap,
    onOpenWorkspace: (ws) => {
      activateAndRevealWorktree(ws.id, { navigationIntent: 'user-open', executionHostId: ws.hostId })
      onClose()
    },
    onSwitched: () => {
      void useAppStore
        .getState()
        .fetchWorktrees(target.repo.id, { forceFresh: true, executionHostId: target.hostId })
      onClose()
    },
    onOpenChange: (next) => {
      if (!next) {
        onClose()
      }
    }
  })

  const setPickerOpen = picker.setOpen
  useEffect(() => {
    setPickerOpen(true)
  }, [setPickerOpen])

  return (
    <CommandDialog
      open={picker.open}
      onOpenChange={(next) => {
        picker.setOpen(next)
        if (!next) {
          onClose()
        }
      }}
      shouldFilter={false}
      title={t('pelago.workspaceTree.switchBranchTitle', 'Switch Branch')}
      description={target.branchLabel || target.repo.displayName}
    >
      <CommandInput
        value={picker.query}
        onValueChange={picker.setQuery}
        placeholder={t('sourceControl.branchPicker.search', 'Search branches')}
      />
      <CommandList>
        {picker.error ? (
          <div className="px-3 py-2 text-xs text-destructive">{picker.error}</div>
        ) : null}
        {picker.rows.length === 0 ? (
          <CommandEmpty>
            {t('pelago.workspaceTree.noBranches', 'No matching branches.')}
          </CommandEmpty>
        ) : (
          picker.rows.map((row) => (
            <CommandItem
              key={`${row.target.kind}:${row.target.name}`}
              value={`${row.target.kind}:${row.target.name}`}
              selection="palette"
              density="menu"
              disabled={picker.pending || Boolean(row.occupiedPath)}
              onSelect={() => void picker.select(row)}
            >
              <div className="flex w-full min-w-0 items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                  <GitBranch className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="truncate font-mono text-xs">{row.label}</span>
                </span>
                {row.current ? (
                  <span className="text-3xs font-medium text-primary">
                    {t('pelago.workspaceTree.currentBranch', 'Current')}
                  </span>
                ) : row.occupiedPath ? (
                  <span className="truncate text-3xs text-muted-foreground">
                    {t('pelago.workspaceTree.occupiedBranch', 'Checked out elsewhere')}
                  </span>
                ) : null}
              </div>
            </CommandItem>
          ))
        )}
      </CommandList>
    </CommandDialog>
  )
}
