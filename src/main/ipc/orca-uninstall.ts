import { once } from 'node:events'
import { lstat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { win32 } from 'node:path'
import { app, ipcMain, shell } from 'electron'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
import { spawnDetachedWithoutInheritance } from '@orca/process-host/isolated-detached-spawn'
import {
  ORCA_UNINSTALL_STEPS,
  type OrcaUninstallFinishAction,
  type OrcaUninstallPlan,
  type OrcaUninstallRunStepArgs
} from '../../shared/uninstall/orca-uninstall-types'
import { getClaudeAgentViewService } from '../claude/agent-view/agent-view-service'
import type { Store } from '../persistence/loading-store/store'
import { getLinuxRootPackageType } from '../updater/linux-package/linux-update-package-type'
import {
  findWindowsUninstaller,
  resolveOrcaInstallIdentity
} from '../uninstall/orca-install-identity'
import {
  buildOrcaUninstallPlan,
  runOrcaUninstallStep,
  type OrcaUninstallHost
} from '../uninstall/orca-uninstall-cleanup'
import {
  listOrcaUninstallSshHosts,
  removeOrcaUninstallSshHostHooks
} from '../uninstall/orca-uninstall-ssh-hosts'
import { stopTerminalDaemonsForUninstall } from '../daemon/providers/lifecycle/daemon-uninstall-shutdown'
import { isLocalTerminalDaemonLive } from '../daemon/launch/local-terminal-daemon-stop'
import { readLocalCliInstallStatus, removeLocalCliRegistration } from './cli'
import { createTrustedIpcRegistrar } from './renderer-requests/main-renderer-sender-trust'

async function createHost(store: Store): Promise<OrcaUninstallHost> {
  const userDataPath = app.getPath('userData')
  return {
    platform: process.platform,
    homeDir: homedir(),
    userDataPath,
    uid: process.getuid?.() ?? 0,
    identity: await resolveOrcaInstallIdentity({
      platform: process.platform,
      isPackaged: app.isPackaged,
      exePath: app.getPath('exe'),
      homeDir: homedir(),
      env: process.env,
      linuxPackageType: process.platform === 'linux' ? getLinuxRootPackageType() : null
    }),
    disableAgentStatusHooks: async () => {
      await store.updateSettingsAndFlush(
        { agentStatusHooksEnabled: false },
        { notifyListeners: true }
      )
      // Settle the agent-view disable so it can't rewrite the marker after cleanup deletes it.
      await getClaudeAgentViewService().reconcile(store.getSettings())
    },
    getCliStatus: readLocalCliInstallStatus,
    removeCli: removeLocalCliRegistration,
    listHosts: () => listOrcaUninstallSshHosts(userDataPath),
    removeHostHooks: (hostId) => removeOrcaUninstallSshHostHooks(userDataPath, hostId),
    isTerminalDaemonLive: () => isLocalTerminalDaemonLive(userDataPath),
    stopTerminalDaemon: () => stopTerminalDaemonsForUninstall(userDataPath)
  }
}

const WINDOWS_UNINSTALLER_CANDIDATES = ['Uninstall Pelago.exe', 'Uninstall Orca.exe'] as const

function isDirectChildPath(parentDir: string, candidatePath: string): boolean {
  const parent = win32.resolve(parentDir).toLowerCase()
  const childDir = win32.dirname(win32.resolve(candidatePath)).toLowerCase()
  return childDir === parent
}

async function isRegularNonSymlinkFile(filePath: string): Promise<boolean> {
  try {
    const stats = await lstat(filePath)
    return stats.isFile() && !stats.isSymbolicLink()
  } catch {
    return false
  }
}

export async function resolveWindowsUninstaller(
  appPath: string,
  deps: {
    exists?: (filePath: string) => Promise<boolean>
    fallback?: (dir: string) => Promise<string | null>
  } = {}
): Promise<string | null> {
  if (!win32.isAbsolute(appPath)) {
    return null
  }
  const exists = deps.exists ?? isRegularNonSymlinkFile
  for (const name of WINDOWS_UNINSTALLER_CANDIDATES) {
    const candidate = win32.join(appPath, name)
    if (await exists(candidate)) {
      return candidate
    }
  }
  const fallbackPath = await (deps.fallback ?? findWindowsUninstaller)(appPath)
  if (!fallbackPath || !isDirectChildPath(appPath, fallbackPath)) {
    return null
  }
  if (!deps.exists && !(await isRegularNonSymlinkFile(fallbackPath))) {
    return null
  }
  return fallbackPath
}

async function openWindowsUninstaller(appPath: string | null): Promise<void> {
  const uninstaller =
    process.platform === 'win32' && appPath ? await resolveWindowsUninstaller(appPath) : null
  if (!appPath || !uninstaller) {
    throw new Error('The Pelago uninstaller was not found.')
  }
  const child = spawnDetachedWithoutInheritance({ program: uninstaller, args: [], cwd: appPath })
  child.unref()
  // Quit only once it starts; a refused launch rejects to Settings' error toast.
  await once(child, 'spawn')
}

export function registerOrcaUninstallHandlers(
  store: Store,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  // Steps update the plan the renderer last read, so retries keep earlier results.
  let current: OrcaUninstallPlan | null = null

  trustedIpc.handle('orcaUninstall:getPlan', 'main-only', async (): Promise<OrcaUninstallPlan> => {
    current = await buildOrcaUninstallPlan(await createHost(store))
    return current
  })

  trustedIpc.handle(
    'orcaUninstall:runStep',
    'main-only',
    async (_event, args: OrcaUninstallRunStepArgs): Promise<OrcaUninstallPlan> => {
      if (!ORCA_UNINSTALL_STEPS.includes(args?.step)) {
        throw new Error(`Unknown uninstall step: ${String(args?.step)}`)
      }
      const only = Array.isArray(args.only)
        ? args.only.filter((id): id is string => typeof id === 'string')
        : undefined
      const host = await createHost(store)
      current = await runOrcaUninstallStep(
        current ?? (await buildOrcaUninstallPlan(host)),
        args.step,
        host,
        only
      )
      return current
    }
  )

  trustedIpc.handle(
    'orcaUninstall:finish',
    'main-only',
    async (_event, action: OrcaUninstallFinishAction): Promise<void> => {
      const appPath = current?.appPath ?? (await createHost(store)).identity.appPath
      if (action === 'reveal-app') {
        if (appPath) {
          shell.showItemInFolder(appPath)
        }
        return
      }
      if (action === 'open-windows-uninstaller') {
        await openWindowsUninstaller(appPath)
        app.quit()
        return
      }
      if (action === 'quit') {
        app.quit()
      }
    }
  )
}
