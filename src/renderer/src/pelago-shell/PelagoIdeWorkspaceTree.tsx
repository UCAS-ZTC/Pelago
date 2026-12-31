// Native lightweight Host -> Project -> Main Branch / Isolated Worktrees tree for Engineering IDE left sidebar.
import { useContext, useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Folder,
  FolderGit2,
  FolderOpen,
  GitBranch,
  GitBranchPlus,
  GitMerge,
  Laptop,
  Plus,
  Server,
  Terminal,
  Trash2
} from 'lucide-react'
import { toast } from 'sonner'
import { ConfirmationDialogContext } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { openHeaderCreateComposer } from '@/components/sidebar/worktree-list/rows/header-create-workspace-target'
import { deleteFolderWorkspaceUnlessUnsaved } from '@/components/sidebar/workspace-actions/deletion/folder-workspace-delete'
import { runWorktreeDelete } from '@/components/sidebar/workspace-actions/deletion/delete-worktree-flow'
import { openWorktreePath } from '@/components/sidebar/workspace-actions/open/WorktreeOpenInMenu'
import { Button } from '@/components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import { cn } from '@/lib/class-names'
import { isRevealOrEditorOpenBlocked } from '@/lib/files/os-open/local-path-open-guard'
import { activateWorktreeFromSidebar } from '@/lib/workspace/activation/sidebar-worktree-activation'
import { getRepoWorkspaceCreationTargetHint } from '@/lib/workspace/creation/project-host-workspace-target'
import { useAppStore } from '@/store/index'
import { computeVisibleWorktrees } from '@/components/sidebar/worktree-list/listing/compute-visible-worktrees'
import { buildVisibleWorktreeOptionsFromState } from '@/components/sidebar/worktree-list/listing/visible-worktree-options-from-state'
import { getIndexedRepoMap } from '@/store/repos/repository-catalog-index'
import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { useAllWorktrees } from '@/store/slices/worktrees/listing/use-worktree-catalog'
import {
  selectFolderWorkspaces,
  selectWorktreesByRepo
} from '@/store/workspaces/catalog/workspace-record-fields'
import {
  LOCAL_EXECUTION_HOST_ID,
  parseExecutionHostId,
  type ExecutionHostId
} from '../../../shared/execution-host/execution-host'
import { openLocalFolderWithOneStepPicker } from './PelagoIdeWelcomeHub'
import { PelagoLocalBranchMergeDialog } from './PelagoLocalBranchMergeDialog'
import {
  buildWorkspaceTreeSections,
  resolveRuntimeTargetFor,
  stripBranchPrefix,
  type BranchSwitchTarget
} from './pelago-ide-workspace-tree-data'
import { usePelagoIdeWorkspaceRename } from './use-pelago-ide-workspace-rename'
import { WorkspaceTreeBranchDialog } from './WorkspaceTreeBranchDialog'

export function PelagoIdeWorkspaceTree({
  activeWorktreeId
}: {
  activeWorktreeId: string | null
}): React.JSX.Element {
  const t = useTranslate()
  const confirmDialog = useContext(ConfirmationDialogContext)
  const activeExecutionHostId = useAppStore((s) => s.activeWorkspaceExecutionHostId)
  const repos = useAppStore((s) => s.repos)
  const worktrees = useAllWorktrees()
  const folders = useAppStore(selectFolderWorkspaces)
  const projectGroups = useAppStore((s) => s.projectGroups)
  const runtimeEnvironments = useAppStore((s) => s.runtimeEnvironments)
  const sshTargetLabels = useAppStore((s) => s.sshTargetLabels)
  const showSleepingWorkspaces = useAppStore((s) => s.showSleepingWorkspaces)
  const collapsedGroups = useAppStore((s) => s.collapsedGroups)
  const worktreeLineageById = useAppStore((s) => s.worktreeLineageById)
  const botsEnabled = useBotsEnabled()
  const bots = useBots(botsEnabled && folders.length > 0)
  const groups = useBotGroups(botsEnabled && folders.length > 0)

  const [collapsedEnvs, setCollapsedEnvs] = useState<Set<string>>(() => new Set())
  const [collapsedRepos, setCollapsedRepos] = useState<Set<string>>(() => new Set())
  const [branchSwitchTarget, setBranchSwitchTarget] = useState<BranchSwitchTarget | null>(null)
  const [mergeTarget, setMergeTarget] = useState<{
    worktreeId: string
    repoId: string
    defaultTargetBranch: string
  } | null>(null)

  const sections = useMemo(() => {
    const botHomeKeys = new Set<string>()
    for (const bot of bots) {
      botHomeKeys.add(`${bot.hostId}\0${bot.folderWorkspaceId}`)
    }
    for (const group of groups) {
      botHomeKeys.add(`${group.hostId}\0${group.folderWorkspaceId}`)
    }
    const visibleWorktreeIds = showSleepingWorkspaces
      ? null
      : new Set(
          computeVisibleWorktrees(
            selectWorktreesByRepo(useAppStore.getState()),
            [],
            buildVisibleWorktreeOptionsFromState(
              useAppStore.getState(),
              readRuntimeStatuses(),
              getIndexedRepoMap(repos)
            )
          ).map((wt) => wt.id)
        )
    return buildWorkspaceTreeSections({
      repos,
      worktrees,
      folders,
      projectGroups: projectGroups ?? [],
      runtimeEnvironments,
      sshTargetLabels,
      botHomeKeys,
      activeWorktreeId,
      activeExecutionHostId,
      visibleWorktreeIds,
      collapsedGroups,
      worktreeLineageById,
      hostLabels: {
        local: t('pelago.welcomeHub.hostLocal', 'Local'),
        wsl: t('pelago.welcomeHub.hostWsl', 'WSL'),
        ssh: t('pelago.welcomeHub.hostSsh', 'SSH'),
        server: t('pelago.welcomeHub.hostServer', 'Server')
      }
    })
  }, [activeExecutionHostId, activeWorktreeId, bots, collapsedGroups, folders, groups, projectGroups, repos, runtimeEnvironments, showSleepingWorkspaces, sshTargetLabels, t, worktreeLineageById, worktrees])
  const rename = usePelagoIdeWorkspaceRename(sections, activeWorktreeId, activeExecutionHostId)

  const copyPath = (fsPath: string): void => {
    window.api?.ui?.writeClipboardText(fsPath)
    toast.success(t('pelago.workspaceTree.pathCopied', 'Path copied'))
  }

  const revealInExplorer = (fsPath: string, ownerEnvId: ExecutionHostId, wsId: string, connectionId?: string | null): void => {
    const parsed = parseExecutionHostId(ownerEnvId)
    void openWorktreePath({
      target: 'file-manager',
      worktreePath: fsPath,
      connectionId,
      runtimeEnvironmentId: parsed?.kind === 'runtime' ? parsed.environmentId : null,
      workspace: { workspaceId: wsId, hostId: ownerEnvId }
    })
  }

  const cleanupWorktree = async (wtId: string, hostId: ExecutionHostId, instanceId?: string, branchName?: string): Promise<void> => {
    if (hostId === LOCAL_EXECUTION_HOST_ID) {
      runWorktreeDelete(wtId, { expectedHostId: hostId, expectedInstanceId: instanceId })
      return
    }
    const ok = confirmDialog
      ? await confirmDialog({
          title: t('pelago.workspaceTree.cleanupConfirmTitle', 'Clean Up Remote Worktree'),
          description: t('pelago.workspaceTree.cleanupConfirmDesc', 'Removes workspace entry "{{name}}" without affecting the remote main branch.', {
            name: branchName || wtId
          }),
          confirmLabel: t('pelago.workspaceTree.cleanupWorktree', 'Clean Up Worktree'),
          confirmVariant: 'destructive'
        })
      : true
    if (ok) {
      await useAppStore.getState().removeWorktree({ id: wtId, executionHostId: hostId }, false)
    }
  }

  const toggleSetEntry = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, key: string): void => {
    setter((prev) => {
      const next = new Set(prev)
      if (next.has(key)) { next.delete(key) } else { next.add(key) }
      return next
    })
  }

  return (
    <div data-pelago-ide-workspace-tree="" className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-sidebar-border/80 px-2.5">
        <span className="truncate text-3xs font-semibold tracking-wider text-sidebar-foreground/70 uppercase">
          {t('pelago.topbar.openWorktreeTree', 'Git & Worktree tree')}
        </span>
        <div className="flex items-center gap-0.5">
          <Button type="button" size="icon-xs" variant="ghost" title={t('pelago.welcomeHub.openLocalFolder', 'Open Local Folder')} aria-label={t('pelago.welcomeHub.openLocalFolder', 'Open Local Folder')} onClick={() => void openLocalFolderWithOneStepPicker()}>
            <FolderOpen className="size-3.5" aria-hidden />
          </Button>
          <Button type="button" size="icon-xs" variant="ghost" title={t('pelago.workspaceHub.newWorktreeMenu', 'New Isolated Worktree…')} aria-label={t('pelago.workspaceHub.newWorktreeMenu', 'New Isolated Worktree…')} onClick={() => useAppStore.getState().openModal('new-workspace-composer')}>
            <GitBranchPlus className="size-3.5" aria-hidden />
          </Button>
        </div>
      </div>

      {sections.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-8 text-center">
          <FolderGit2 className="size-7 text-sidebar-foreground/45" aria-hidden />
          <div className="space-y-1">
            <p className="text-xs font-medium text-sidebar-foreground">{t('pelago.workspaceTree.emptyTitle', 'No Open Workspaces')}</p>
            <p className="text-3xs text-sidebar-foreground/65">{t('pelago.workspaceTree.emptyDesc', 'Open a local folder or connect via SSH / WSL to start coding')}</p>
          </div>
          <div className="flex w-full max-w-48 flex-col gap-1.5">
            <Button type="button" size="xs" variant="default" onClick={() => void openLocalFolderWithOneStepPicker()} className="w-full justify-center">
              <FolderOpen className="size-3.5" aria-hidden />
              <span>{t('pelago.welcomeHub.openLocalFolder', 'Open Local Folder')}</span>
            </Button>
            <Button type="button" size="xs" variant="outline" onClick={() => useAppStore.getState().openModal('add-repo', { entryRequest: { id: Date.now(), kind: 'remote', hostId: LOCAL_EXECUTION_HOST_ID } })} className="w-full justify-center">
              <Server className="size-3.5" aria-hidden />
              <span>{t('pelago.welcomeHub.connectRemote', 'Connect SSH / WSL')}</span>
            </Button>
          </div>
        </div>
      ) : (
        <div className="scrollbar-sleek flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-1.5">
          {sections.map((section) => {
            const sectionCollapsed = collapsedEnvs.has(section.hostId)
            const EnvIcon = section.envKind === 'local' ? Laptop : section.envKind === 'wsl' ? Terminal : Server
            return (
              <div key={section.hostId} data-pelago-tree-host={section.hostId} className="space-y-0.5">
                <button type="button" onClick={() => toggleSetEntry(setCollapsedEnvs, section.hostId)} className="flex w-full cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-left text-3xs font-semibold tracking-wide text-sidebar-foreground/65 hover:bg-sidebar-accent/45 hover:text-sidebar-foreground">
                  {sectionCollapsed ? <ChevronRight className="size-3 shrink-0" aria-hidden /> : <ChevronDown className="size-3 shrink-0" aria-hidden />}
                  <EnvIcon className="size-3 shrink-0" aria-hidden />
                  <span className="truncate">{section.title}</span>
                </button>
                {!sectionCollapsed ? (
                  <div className="space-y-1 pl-1">
                    {section.projects.map((project) => {
                      if (project.kind === 'folder') {
                        const blockedReveal = isRevealOrEditorOpenBlocked(project.hostId)
                        return (
                          <ContextMenu key={project.key}>
                            <ContextMenuTrigger asChild>
                              <button type="button" data-pelago-tree-workspace={project.workspaceId} onClick={() => void activateWorktreeFromSidebar(project.workspaceId, project.hostId)} className={cn('flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs transition-colors', project.active ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground' : 'text-sidebar-foreground/85 hover:bg-sidebar-accent/55')}>
                                <Folder className="size-3.5 shrink-0 text-sidebar-foreground/65" aria-hidden />
                                <span className="min-w-0 flex-1 truncate">{project.name}</span>
                                <span className="rounded bg-sidebar-foreground/10 px-1 py-0.2 text-3xs text-sidebar-foreground/70">{t('pelago.welcomeHub.kindFolder', 'Folder')}</span>
                              </button>
                            </ContextMenuTrigger>
                            <ContextMenuContent>
                              {!blockedReveal ? <ContextMenuItem onSelect={() => revealInExplorer(project.folder.folderPath, project.hostId, project.workspaceId)}><FolderOpen className="size-3.5" aria-hidden /><span>{t('pelago.workspaceTree.revealInExplorer', 'Reveal in File Manager')}</span></ContextMenuItem> : null}
                              <ContextMenuItem onSelect={() => copyPath(project.folder.folderPath)}><Copy className="size-3.5" aria-hidden /><span>{t('pelago.workspaceTree.copyPath', 'Copy Path')}</span></ContextMenuItem>
                              <ContextMenuSeparator />
                              <ContextMenuItem variant="destructive" onSelect={() => void deleteFolderWorkspaceUnlessUnsaved(useAppStore.getState, project.folder.id, project.hostId)}><Trash2 className="size-3.5" aria-hidden /><span>{t('pelago.workspaceTree.removeFolder', 'Remove Folder')}</span></ContextMenuItem>
                            </ContextMenuContent>
                          </ContextMenu>
                        )
                      }
                      const repoCollapsed = collapsedRepos.has(project.key)
                      const mainWt = project.items.find((i) => i.wt.isMainWorktree)
                      const defaultTargetBranch = mainWt?.branchLabel || stripBranchPrefix(project.repo.worktreeBaseRef) || 'main'
                      return (
                        <div key={project.key} className="space-y-0.5">
                          <div className="group flex items-center gap-1 rounded-md pr-1 hover:bg-sidebar-accent/40">
                            <button type="button" onClick={() => toggleSetEntry(setCollapsedRepos, project.key)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 px-1.5 py-1 text-left text-xs font-medium text-sidebar-foreground/90">
                              {repoCollapsed ? <ChevronRight className="size-3 shrink-0 text-sidebar-foreground/60" aria-hidden /> : <ChevronDown className="size-3 shrink-0 text-sidebar-foreground/60" aria-hidden />}
                              <FolderGit2 className="size-3.5 shrink-0 text-sidebar-foreground/70" aria-hidden />
                              <span className="truncate">{project.name}</span>
                            </button>
                            <button type="button" title={t('pelago.workspaceTree.newWorktree', 'New Isolated Worktree')} aria-label={t('pelago.workspaceTree.newWorktree', 'New Isolated Worktree')} onClick={() => openHeaderCreateComposer(project.repo, { pinHost: true })} className="inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-sidebar-foreground/60 opacity-0 transition-opacity hover:bg-sidebar-accent hover:text-sidebar-foreground group-hover:opacity-100 focus-visible:opacity-100">
                              <Plus className="size-3" aria-hidden />
                            </button>
                          </div>
                          {!repoCollapsed ? (
                            <div className="space-y-0.5 pl-4">
                              {project.items.map((node) => {
                                const nodeKey = `${node.hostId}:${node.wt.id}`
                                const isRenaming = rename.renamingKey === nodeKey
                                const canMerge = !node.wt.isMainWorktree && node.hostId === LOCAL_EXECUTION_HOST_ID && Boolean(node.wt.branch?.trim())
                                const blockedReveal = isRevealOrEditorOpenBlocked(node.hostId)
                                return (
                                  <ContextMenu key={nodeKey}>
                                    <ContextMenuTrigger asChild>
                                      {isRenaming ? (
                                        <div data-pelago-tree-workspace={node.wt.id} className="flex w-full items-center gap-1.5 rounded-md bg-sidebar-accent px-2 py-0.5">
                                          <GitBranch className="size-3 shrink-0 text-primary" aria-hidden />
                                          <input
                                            type="text"
                                            autoFocus
                                            value={rename.draftName}
                                            onChange={(e) => rename.setDraftName(e.target.value)}
                                            onBlur={rename.commitRename}
                                            onKeyDown={(e) => {
                                              if (e.nativeEvent.isComposing) {
                                                return
                                              }
                                              if (e.key === 'Enter') {
                                                e.preventDefault()
                                                rename.commitRename()
                                              } else if (e.key === 'Escape') {
                                                e.preventDefault()
                                                rename.cancelRename()
                                              }
                                            }}
                                            aria-label={t(
                                              'auto.components.sidebar.WorktreeTitleInlineRename.bff3bdd00c',
                                              'Rename workspace'
                                            )}
                                            className="min-w-0 flex-1 bg-transparent font-mono text-2xs text-sidebar-accent-foreground outline-none"
                                          />
                                        </div>
                                      ) : (
                                        <button type="button" data-pelago-tree-workspace={node.wt.id} onClick={() => void activateWorktreeFromSidebar(node.wt.id, node.hostId)} className={cn('flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-left text-xs transition-colors', node.active ? 'bg-sidebar-accent font-medium text-sidebar-accent-foreground' : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/55 hover:text-sidebar-foreground')}>
                                          <GitBranch className={cn('size-3 shrink-0', node.active ? 'text-primary' : 'text-sidebar-foreground/55')} aria-hidden />
                                          <span className="min-w-0 flex-1 truncate font-mono text-2xs">{node.branchLabel}{node.ownName ? <span className="ml-1.5 font-sans text-sidebar-foreground/60">{node.ownName}</span> : null}</span>
                                          {node.wt.isMainWorktree ? <span className="shrink-0 rounded bg-sidebar-foreground/10 px-1 py-0.2 text-3xs text-sidebar-foreground/65">{t('pelago.workspaceTree.mainBranch', 'Main')}</span> : null}
                                        </button>
                                      )}
                                    </ContextMenuTrigger>
                                    <ContextMenuContent>
                                      <ContextMenuItem onSelect={() => { const s = useAppStore.getState(); s.openModal('new-workspace-composer', { initialRepoId: project.repo.id, initialWorkspaceTarget: getRepoWorkspaceCreationTargetHint(project.repo, s.projectHostSetups), initialParentWorktreeId: node.wt.id, telemetrySource: 'sidebar' }) }}>
                                        <GitBranchPlus className="size-3.5" aria-hidden /><span>{t('pelago.workspaceTree.newWorktree', 'New Isolated Worktree')}</span>
                                      </ContextMenuItem>
                                      <ContextMenuItem onSelect={() => setBranchSwitchTarget({ worktree: node.wt, repo: project.repo, hostId: node.hostId, branchLabel: node.branchLabel, clientTarget: resolveRuntimeTargetFor(node.hostId, node.wt.id) })}>
                                        <GitBranch className="size-3.5" aria-hidden /><span>{t('pelago.workspaceTree.switchBranch', 'Switch Branch')}</span>
                                      </ContextMenuItem>
                                      {canMerge ? <ContextMenuItem onSelect={() => setMergeTarget({ worktreeId: node.wt.id, repoId: project.repo.id, defaultTargetBranch })}><GitMerge className="size-3.5" aria-hidden /><span>{t('pelago.workspaceTree.mergeBackToMain', 'Merge Back to Main')}</span></ContextMenuItem> : null}
                                      {!node.wt.isMainWorktree ? <ContextMenuItem variant="destructive" onSelect={() => void cleanupWorktree(node.wt.id, node.hostId, node.wt.instanceId, node.branchLabel)}><Trash2 className="size-3.5" aria-hidden /><span>{t('pelago.workspaceTree.cleanupWorktree', 'Clean Up Worktree')}</span></ContextMenuItem> : null}
                                      <ContextMenuSeparator />
                                      {!blockedReveal ? <ContextMenuItem onSelect={() => revealInExplorer(node.wt.path, node.hostId, node.wt.id, project.repo.connectionId)}><FolderOpen className="size-3.5" aria-hidden /><span>{t('pelago.workspaceTree.revealInExplorer', 'Reveal in File Manager')}</span></ContextMenuItem> : null}
                                      <ContextMenuItem onSelect={() => copyPath(node.wt.path)}><Copy className="size-3.5" aria-hidden /><span>{t('pelago.workspaceTree.copyPath', 'Copy Path')}</span></ContextMenuItem>
                                    </ContextMenuContent>
                                  </ContextMenu>
                                )
                              })}
                            </div>
                          ) : null}
                        </div>
                      )
                    })}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>
      )}

      {branchSwitchTarget ? <WorkspaceTreeBranchDialog target={branchSwitchTarget} onClose={() => setBranchSwitchTarget(null)} /> : null}
      {mergeTarget ? <PelagoLocalBranchMergeDialog open worktreeId={mergeTarget.worktreeId} repoId={mergeTarget.repoId} defaultTargetBranch={mergeTarget.defaultTargetBranch} onOpenChange={(next) => { if (!next) { setMergeTarget(null) } }} /> : null}
    </div>
  )
}
