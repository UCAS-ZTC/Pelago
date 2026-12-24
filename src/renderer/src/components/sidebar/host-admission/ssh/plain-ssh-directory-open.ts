import { toast } from 'sonner'
import { translate as t } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { activateAndRevealFolderWorkspaceWithOutcome } from '@/lib/workspace/activation/worktree-activation'
import { openProjectDefaultCheckout } from '../../project-admission/completion/project-added-default-checkout'
import {
  toRuntimeExecutionHostId,
  toSshExecutionHostId
} from '../../../../../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../../../../../shared/folder-workspaces/folder-workspace-types'
import type { NestedRepoScanResult } from '../../../../../../shared/project/groups/project-group-types'
import { parseHostAccessLink } from '../../../../../../shared/remote-runtime/pairing/remote-pairing-address'
import {
  translateHostAccessLinkError,
  translateRemotePairingFailureDescription
} from '@/lib/remote-pairing/remote-pairing-copy'
import { remoteServerPairingFailureMessage } from '@/lib/remote-pairing/remote-server-pairing-error-copy'

function posixFolderName(remotePath: string): string {
  const parts = remotePath.split('/').filter(Boolean)
  return parts.at(-1) ?? remotePath
}

export async function openRemoteDirectoryInWorkspace({
  path,
  runtimeEnvironmentId,
  onMultiRepo
}: {
  path: string
  runtimeEnvironmentId: string
  onMultiRepo?: (scan: NestedRepoScanResult) => void
}): Promise<'opened' | 'multi-repo' | 'failed'> {
  const store = useAppStore.getState()
  const scan = await store.scanNestedRepos(path, undefined, { runtimeEnvironmentId })
  if (scan?.selectedPathKind === 'non_git_folder') {
    if (scan.repos.length > 0 && onMultiRepo) {
      onMultiRepo(scan)
      return 'multi-repo'
    }
    return (await store.addNonGitFolder(path, { runtimeEnvironmentId })) ? 'opened' : 'failed'
  }
  const repo = await store.addRepoPath(path, 'git', { runtimeEnvironmentId })
  if (!repo) {
    return 'failed'
  }
  const executionHostId = toRuntimeExecutionHostId(runtimeEnvironmentId)
  await store.fetchWorktrees(repo.id, { requireAuthoritative: true, executionHostId })
  await openProjectDefaultCheckout({
    repoId: repo.id,
    source: 'runtime_server_path',
    executionHostId
  })
  return 'opened'
}

export async function openPlainSshDirectoryInWorkspace({
  targetId,
  targetLabel,
  path
}: {
  targetId: string
  targetLabel: string
  path: string
}): Promise<boolean> {
  const store = useAppStore.getState()
  const executionHostId = toSshExecutionHostId(targetId)
  const existing = store.folderWorkspaces.find(
    (fw) =>
      (fw.connectionId === targetId || fw.executionHostId === executionHostId) &&
      fw.folderPath === path
  )
  let workspace: FolderWorkspace | null = existing ?? null
  if (!workspace) {
    const name = posixFolderName(path)
    try {
      const group =
        store.projectGroups.find((g) => g.connectionId === targetId) ??
        (await window.api.projectGroups.create({
          name: targetLabel || name,
          parentPath: path,
          connectionId: targetId,
          createdFrom: 'manual'
        }))
      const created = await window.api.folderWorkspaces.create({
        projectGroupId: group.id,
        name,
        folderPath: path,
        connectionId: targetId
      })
      const ownedGroup = { ...group, connectionId: targetId, executionHostId }
      const ownedWorkspace: FolderWorkspace = {
        ...created.folderWorkspace,
        connectionId: targetId,
        executionHostId
      }
      useAppStore.setState((s) => ({
        projectGroups: s.projectGroups.some((g) => g.id === ownedGroup.id)
          ? s.projectGroups
          : [...s.projectGroups, ownedGroup],
        folderWorkspaces: s.folderWorkspaces.some((fw) => fw.id === ownedWorkspace.id)
          ? s.folderWorkspaces
          : [...s.folderWorkspaces, ownedWorkspace],
        folderWorkspacePathStatuses: {}
      }))
      workspace = ownedWorkspace
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
      return false
    }
  }

  const outcome = activateAndRevealFolderWorkspaceWithOutcome(workspace.id, {
    executionHostId,
    showWorkspaceList: true,
    providesInitialSurface: true
  })
  if (outcome && 'refused' in outcome) {
    return false
  }
  toast.info(
    t(
      'pelago.workspaceHub.plainSshOpenedNotice',
      'Opened {{path}} in Plain SSH mode (SFTP file operations, Pelago Direct, and plain SSH terminal active; managed Git worktrees are unavailable).',
      { path }
    )
  )
  return true
}

export async function saveRemoteServerFromForm({
  serverName,
  pairingCode,
  allowLoopback
}: {
  serverName: string
  pairingCode: string
  allowLoopback: boolean
}): Promise<boolean> {
  const trimmedName = serverName.trim()
  const trimmedCode = pairingCode.trim()
  if (!trimmedName || !trimmedCode) {
    toast.error(
      t(
        'auto.components.sidebar.AddRemoteHostDialog.serverFieldsRequired',
        'Server name and pairing code are required.'
      )
    )
    return false
  }
  const parsedLink = parseHostAccessLink(trimmedCode)
  if (!parsedLink.ok) {
    toast.error(translateHostAccessLinkError(parsedLink.kind))
    return false
  }
  if (parsedLink.value.endpointKind === 'loopback' && !allowLoopback) {
    toast.error(
      t(
        'auto.components.sidebar.AddRemoteHostDialog.loopbackBlocked',
        'Enable the SSH tunnel override or create a new link using the other host’s Tailscale or LAN address.'
      )
    )
    return false
  }
  try {
    const result = await window.api.runtimeEnvironments.verifyAndAddFromPairingCode({
      name: trimmedName,
      pairingCode: trimmedCode,
      allowLoopback
    })
    if (!result.ok) {
      toast.error(
        result.kind === 'environment-save-failed'
          ? remoteServerPairingFailureMessage(result)
          : translateRemotePairingFailureDescription(result.kind, parsedLink.value.displayEndpoint)
      )
      return false
    }
    const store = useAppStore.getState()
    store.setRuntimeEnvironments(await window.api.runtimeEnvironments.list())
    await store.readRuntimeHostStatusSnapshots()
    toast.success(
      result.updatedExisting
        ? t(
            'auto.components.sidebar.AddRemoteHostDialog.serverAlreadyPaired',
            'This server is already paired as {{value0}}; updated its connection.',
            { value0: result.environment.name }
          )
        : t('auto.components.sidebar.AddRemoteHostDialog.serverSaved', 'Remote server added.')
    )
    return true
  } catch (error) {
    toast.error(
      error instanceof Error
        ? error.message
        : t(
            'auto.components.sidebar.AddRemoteHostDialog.serverSaveFailed',
            'Failed to add remote server.'
          )
    )
    return false
  }
}
