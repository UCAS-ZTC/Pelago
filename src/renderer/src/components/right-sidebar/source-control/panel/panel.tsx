import { memo } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { FolderSnapshotSourceControlPanel } from '../../folder-workspaces/FolderSnapshotSourceControlPanel'
import { SourceControlPanelReady } from './panel-ready'
import { useSourceControlPanelModel } from './use-panel-model'

export const SourceControlPanel = memo(function SourceControlPanel() {
  const t = useTranslate()
  useUiLanguageRevision()
  const model = useSourceControlPanelModel()
  const {
    activeConnectionId,
    activeRepo,
    activeRepoExecutionHostId,
    activeRepoRuntimeEnvironmentId,
    activeWorktree,
    isFolder,
    worktreePath
  } = model

  if (!activeWorktree || !activeRepo || !worktreePath) {
    return (
      <div className="flex items-center justify-center h-full text-xs text-muted-foreground px-4 text-center">
        {t(
          'auto.components.right.sidebar.SourceControl.c07b236287',
          'Select a workspace to view changes'
        )}
      </div>
    )
  }
  if (isFolder) {
    return (
      <FolderSnapshotSourceControlPanel
        workspaceId={activeWorktree.id}
        sourceDir={worktreePath}
        workspaceName={activeRepo.displayName}
        executionHostId={activeRepoExecutionHostId}
        runtimeEnvironmentId={activeRepoRuntimeEnvironmentId}
        connectionId={activeConnectionId}
      />
    )
  }

  return (
    <SourceControlPanelReady
      activeRepo={activeRepo}
      activeWorktree={activeWorktree}
      currentWorktreeId={activeWorktree.id}
      model={model}
      worktreePath={worktreePath}
    />
  )
})
