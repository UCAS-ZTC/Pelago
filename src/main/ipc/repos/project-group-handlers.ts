import { ProjectGroupHooksCheck } from '../../../shared/rpc-contract/projects/repo-params'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { type BrowserWindow, ipcMain } from 'electron'
import { createTrustedIpcRegistrar } from '../renderer-requests/main-renderer-sender-trust'
import type { Store } from '../../persistence/loading-store/store'
import type { Repo } from '../../../shared/repository/repo-types'
import type { RepoHostTarget } from '../../../shared/repository/repo-host-identity'
import type {
  NestedRepoScanResult,
  ProjectGroup
} from '../../../shared/project/groups/project-group-types'
import { notifyReposChanged } from './repos-changed-notification'
import {
  ProjectGroupCancelNestedScanArgs,
  ProjectGroupCreateArgs,
  ProjectGroupMoveProjectArgs,
  ProjectGroupScanNestedArgs,
  ProjectGroupSelectorArgs,
  ProjectGroupUpdateArgs,
  ProjectGroupUpdateManyArgs,
  parseProjectGroupIpcArgs
} from './repo-ipc-arg-schemas'
import {
  assertWslMoveProjectWritable,
  assertWslMoveRepoWritable
} from '../../persistence/moving-wsl-projects/quiescence/wsl-move-scope-guard'
import type { activeNestedRepoScans, runNestedRepoScanForIpc } from './nested-repo-scan-ipc'
import { runtimeVisibleProjectGroups } from '../../runtime/workspaces/catalog/runtime-visible-catalog'

type NestedRepoScanIpcModule = {
  activeNestedRepoScans: typeof activeNestedRepoScans
  runNestedRepoScanForIpc: typeof runNestedRepoScanForIpc
}

let nestedRepoScanModulePromise: Promise<NestedRepoScanIpcModule> | null = null

function loadNestedRepoScanModule(): Promise<NestedRepoScanIpcModule> {
  if (!nestedRepoScanModulePromise) {
    nestedRepoScanModulePromise = import('./nested-repo-scan-ipc')
  }
  return nestedRepoScanModulePromise
}

export function registerProjectGroupHandlers(
  mainWindow: BrowserWindow,
  store: Store,
  runtime: Pick<OrcaRuntimeService, 'checkProjectGroupHooks'>
): void {
  const trustedIpc = createTrustedIpcRegistrar(ipcMain)
  trustedIpc.handle('projectGroups:checkHooks', 'main-only', (_event, rawArgs: unknown) => {
    const args = parseProjectGroupIpcArgs(
      ProjectGroupHooksCheck,
      rawArgs,
      'invalid_project_group_hooks_check_args'
    )
    return runtime.checkProjectGroupHooks(args.groupId, { background: args.background })
  })
  trustedIpc.handle('projectGroups:list', 'main-only', () => runtimeVisibleProjectGroups(store))

  trustedIpc.handle(
    'projectGroups:create',
    'main-only',
    (_event, rawArgs: unknown): ProjectGroup => {
    const args = parseProjectGroupIpcArgs(
      ProjectGroupCreateArgs,
      rawArgs,
      'invalid_project_group_create_args'
    )
    const group = store.createProjectGroup({
      name: args.name,
      parentPath: args.parentPath ?? null,
      connectionId: args.connectionId ?? null,
      parentGroupId: args.parentGroupId ?? null,
      createdFrom: args.createdFrom ?? 'manual'
    })
    notifyReposChanged(mainWindow)
    return group
  })

  trustedIpc.handle(
    'projectGroups:update',
    'main-only',
    (_event, rawArgs: unknown): ProjectGroup | null => {
    const args = parseProjectGroupIpcArgs(
      ProjectGroupUpdateArgs,
      rawArgs,
      'invalid_project_group_update_args'
    )
    const updated = store.updateProjectGroup(args.groupId, args.updates)
    if (updated) {
      notifyReposChanged(mainWindow)
    }
    return updated
  })

  trustedIpc.handle(
    'projectGroups:updateMany',
    'main-only',
    (_event, rawArgs: unknown): ProjectGroup[] | null => {
    const args = parseProjectGroupIpcArgs(
      ProjectGroupUpdateManyArgs,
      rawArgs,
      'invalid_project_group_update_many_args'
    )
    const updated = store.updateProjectGroups(args.mutations)
    if (updated?.length) {
      notifyReposChanged(mainWindow)
    }
    return updated
  })

  trustedIpc.handle('projectGroups:delete', 'main-only', (_event, rawArgs: unknown): boolean => {
    const args = parseProjectGroupIpcArgs(
      ProjectGroupSelectorArgs,
      rawArgs,
      'invalid_project_group_delete_args'
    )
    const deleted = store.deleteProjectGroup(args.groupId)
    if (deleted) {
      notifyReposChanged(mainWindow)
    }
    return deleted
  })

  trustedIpc.handle(
    'projectGroups:moveProject',
    'main-only',
    (_event, rawArgs: unknown): Repo | null => {
    const args = parseProjectGroupIpcArgs(
      ProjectGroupMoveProjectArgs,
      rawArgs,
      'invalid_project_group_move_repo_args'
    )
    const target: RepoHostTarget | undefined = args.hostId
      ? { id: args.projectId, executionHostId: args.hostId }
      : store.getRepo(args.projectId)
    if (!target) {
      assertWslMoveProjectWritable(store, { repoId: args.projectId })
      return null
    }
    // Fence the selected host only; a WSL move must not block its SSH sibling.
    assertWslMoveRepoWritable(store, target)
    const moved = store.moveProjectToGroup(target, args.groupId, args.order)
    if (moved) {
      notifyReposChanged(mainWindow)
    }
    return moved
  })

  trustedIpc.handle(
    'projectGroups:scanNested',
    'main-only',
    async (event, rawArgs: unknown): Promise<NestedRepoScanResult> => {
      const args = parseProjectGroupIpcArgs(
        ProjectGroupScanNestedArgs,
        rawArgs,
        'invalid_project_group_scan_nested_args'
      )
      const { runNestedRepoScanForIpc: runScan } = await loadNestedRepoScanModule()
      return runScan(event, args)
    }
  )

  trustedIpc.handle(
    'projectGroups:cancelNestedScan',
    'main-only',
    async (_event, rawArgs: unknown): Promise<boolean> => {
      const args = parseProjectGroupIpcArgs(
        ProjectGroupCancelNestedScanArgs,
        rawArgs,
        'invalid_project_group_cancel_nested_scan_args'
      )
      if (!nestedRepoScanModulePromise) {
        return false
      }
      const { activeNestedRepoScans: activeScans } = await nestedRepoScanModulePromise
      const controller = activeScans.get(args.scanId)
      if (!controller) {
        return false
      }
      controller.abort()
      return true
    }
  )
}
