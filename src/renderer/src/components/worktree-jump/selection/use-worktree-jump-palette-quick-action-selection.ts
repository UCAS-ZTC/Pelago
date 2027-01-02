// Runs an action chosen in the palette; who found a page by its former name is told where it is now.
import { useCallback } from 'react'
import { toast } from 'sonner'
import { getUnavailableQuickActionMessage } from '@/components/cmd-j/quick-action-context'
import type { CmdJActionResult } from '@/components/cmd-j/palette-results'
import { translate } from '@/i18n/i18n'
import { noteFormerName } from '@/pelago-shell/pelago-former-names'
import type { WorktreeJumpPaletteLocalState } from '../state/use-worktree-jump-palette-local-state'
import type { WorktreeJumpPaletteQuickActions } from '../workspaces/use-worktree-jump-palette-quick-actions'
import type { WorktreeJumpPaletteStoreState } from '../state/use-worktree-jump-palette-store-state'

export function useWorktreeJumpPaletteQuickActionSelection({
  buildQuickActionContext,
  dismissForSelection,
  liveQueryRef,
  recordFeatureInteraction
}: Pick<WorktreeJumpPaletteQuickActions, 'buildQuickActionContext'> &
  Pick<WorktreeJumpPaletteLocalState, 'liveQueryRef'> &
  Pick<WorktreeJumpPaletteStoreState, 'recordFeatureInteraction'> & {
    dismissForSelection: () => void
  }): (action: CmdJActionResult) => void {
  return useCallback(
    (action: CmdJActionResult) => {
      if (action.disabled) {
        return
      }
      if (action.sourceQuery !== undefined && liveQueryRef.current.trim() !== action.sourceQuery) {
        return
      }
      if (action.place) {
        noteFormerName(liveQueryRef.current, action.place, translate)
      }
      dismissForSelection()
      const context = buildQuickActionContext()
      void action
        .run(context)
        .then((result) => {
          if (result.status === 'unavailable') {
            toast.error(getUnavailableQuickActionMessage(action.title, result.reason))
            return
          }
          if (action.id === 'create-workspace') {
            recordFeatureInteraction('cmd-j-create-workspace')
            return
          }
          recordFeatureInteraction('cmd-j-quick-action')
        })
        .catch((error: unknown) => {
          if (!action.id.startsWith('plugin:')) {
            toast.error(error instanceof Error ? error.message : String(error))
            return
          }
          toast.error(
            translate(
              'auto.components.WorktreeJumpPalette.pluginCommandFailed',
              'Could not run the plugin command.'
            )
          )
        })
    },
    [buildQuickActionContext, dismissForSelection, liveQueryRef, recordFeatureInteraction]
  )
}
