// Delete employee: one confirm and one delete for the sidebar menus and the employee's settings.
import { toast } from 'sonner'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { deleteFolderWorkspaceUnlessUnsaved } from '@/components/sidebar/workspace-actions/deletion/folder-workspace-delete'
import { useTranslate } from '@/i18n/use-translate'
import { deleteBot } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { selectFolderWorkspaceOnHost } from '@/store/folder-workspaces/folder-workspace-record-index'
import type { Bot } from '../../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { botErrorMessage, botFolderDisplay } from './bot-presentation'

/** Deletes without asking; false when unsaved files of theirs keep them. A refusal of their host is thrown. */
export async function removeEmployee(bot: Bot): Promise<boolean> {
  const home = selectFolderWorkspaceOnHost(
    useAppStore.getState(),
    bot.folderWorkspaceId,
    bot.hostId
  )
  if (!home) {
    // No home record here (its folder workspace isn't loaded): the bot alone is removed.
    await deleteBot(bot)
    return true
  }
  const { activeView, activeWorktreeId } = useAppStore.getState()
  const wasOnTheirPage =
    activeView === 'terminal' && activeWorktreeId === folderWorkspaceKey(home.id)
  // The folder-workspace path guards unsaved files and clears the home's tabs; the bot owns the removal.
  // It reports a failed removal only as false, so the host's refusal is kept for the caller.
  let removeError: unknown
  const deleted = await deleteFolderWorkspaceUnlessUnsaved(
    useAppStore.getState,
    home.id,
    bot.hostId,
    {
      remove: () =>
        deleteBot(bot).then(
          () => true,
          (error: unknown) => {
            removeError = error
            throw error
          }
        )
    }
  )
  if (deleted === false) {
    throw removeError
  }
  // Their page is gone, and what stands behind it is the empty page of the engineering side.
  if (deleted === true && wasOnTheirPage) {
    useAppStore.getState().openZtcDashboardPage('org')
  }
  return deleted === true
}

/** Asks, then deletes; resolves true once the employee is gone. The folder stays on disk. */
export function useDeleteBot(): (bot: Bot) => Promise<boolean> {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  return async (bot) => {
    const home = selectFolderWorkspaceOnHost(
      useAppStore.getState(),
      bot.folderWorkspaceId,
      bot.hostId
    )
    const confirmed = await confirm({
      title: t('bots.row.deleteTitle', 'Delete {{name}}?', { name: bot.name }),
      description: t(
        'bots.row.deleteDescription',
        'Their chats are closed and their scheduled tasks are deleted. Their files, role description and memory stay in {{path}}.',
        { path: home?.folderPath ?? botFolderDisplay(bot.folder) }
      ),
      confirmLabel: t('pelago.org.inspector.confirmDeleteBtn', 'Confirm Delete'),
      confirmVariant: 'destructive'
    })
    if (!confirmed) {
      return false
    }
    try {
      const deleted = await removeEmployee(bot)
      if (deleted) {
        toast.success(t('pelago.org.inspector.deleted', 'Employee removed.'))
      }
      return deleted
    } catch (error) {
      toast.error(botErrorMessage(error))
      return false
    }
  }
}
