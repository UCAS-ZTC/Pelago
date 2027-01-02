// New employee, import and group dialogs opened from PelagoTeamOrgSidebar.
import React from 'react'
import {
  LazyBotGroupMembersDialog,
  LazyImportBotDialog,
  LazyNewBotDialog
} from '@/components/bots/lazy-bot-dialogs'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'

export function PelagoTeamSidebarDialogs({
  hostId,
  newBotOpen,
  onNewBotOpenChange,
  importOpen,
  onImportOpenChange,
  editingGroup,
  onCloseGroupDialog
}: {
  hostId: ExecutionHostId
  newBotOpen: boolean
  onNewBotOpenChange: (open: boolean) => void
  importOpen: boolean
  onImportOpenChange: (open: boolean) => void
  editingGroup: BotGroup | 'new' | null
  onCloseGroupDialog: () => void
}): React.JSX.Element {
  return (
    <>
      {newBotOpen ? (
        <React.Suspense fallback={null}>
          <LazyNewBotDialog
            open={newBotOpen}
            onOpenChange={onNewBotOpenChange}
            offerHostId={hostId}
            onCreated={() => onNewBotOpenChange(false)}
            onImport={() => onImportOpenChange(true)}
          />
        </React.Suspense>
      ) : null}
      {importOpen ? (
        <React.Suspense fallback={null}>
          <LazyImportBotDialog
            open={importOpen}
            onOpenChange={onImportOpenChange}
            onCreated={() => onImportOpenChange(false)}
          />
        </React.Suspense>
      ) : null}
      {editingGroup ? (
        <React.Suspense fallback={null}>
          <LazyBotGroupMembersDialog
            group={editingGroup === 'new' ? undefined : editingGroup}
            scopeHostId={hostId}
            onClose={onCloseGroupDialog}
          />
        </React.Suspense>
      ) : null}
    </>
  )
}
