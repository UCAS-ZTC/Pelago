import { pathToFileURL } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  appQuit: vi.fn(),
  showItemInFolder: vi.fn(),
  findWindowsUninstaller: vi.fn<() => Promise<string | null>>(async () => null)
}))

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) =>
      name === 'exe' ? 'C:\\Programs\\Pelago\\Pelago.exe' : 'C:\\UserData',
    isPackaged: true,
    quit: mocks.appQuit
  },
  ipcMain: { handle: vi.fn() },
  shell: { showItemInFolder: mocks.showItemInFolder }
}))
vi.mock('@orca/process-host/isolated-detached-spawn', () => ({
  spawnDetachedWithoutInheritance: vi.fn()
}))
vi.mock('../claude/agent-view/agent-view-service', () => ({
  getClaudeAgentViewService: () => ({ reconcile: vi.fn(async () => undefined) })
}))
vi.mock('../updater/linux-package/linux-update-package-type', () => ({
  getLinuxRootPackageType: () => null
}))
vi.mock('../uninstall/orca-install-identity', () => ({
  findWindowsUninstaller: mocks.findWindowsUninstaller,
  resolveOrcaInstallIdentity: vi.fn(async () => ({
    installKind: 'windows-installer',
    appPath: 'C:\\Programs\\Pelago',
    removeAppCommand: null,
    otherOrcaBuildName: null
  }))
}))
vi.mock('../uninstall/orca-uninstall-cleanup', () => ({
  buildOrcaUninstallPlan: vi.fn(),
  runOrcaUninstallStep: vi.fn()
}))
vi.mock('../uninstall/orca-uninstall-ssh-hosts', () => ({
  listOrcaUninstallSshHosts: vi.fn(async () => []),
  removeOrcaUninstallSshHostHooks: vi.fn(async () => undefined)
}))
vi.mock('../daemon/providers/lifecycle/daemon-uninstall-shutdown', () => ({
  stopTerminalDaemonsForUninstall: vi.fn(async () => undefined)
}))
vi.mock('../daemon/launch/local-terminal-daemon-stop', () => ({
  isLocalTerminalDaemonLive: vi.fn(async () => false)
}))
vi.mock('./cli', () => ({
  readLocalCliInstallStatus: vi.fn(),
  removeLocalCliRegistration: vi.fn()
}))
vi.mock('./ui', () => ({
  isTrustedUIRenderer: (sender: { id: number }) => sender.id === 1
}))
vi.mock('../window/desktop-bundle-paths', () => ({
  desktopRendererHtmlPath: (page: string) =>
    process.platform === 'win32' ? `C:\\app\\out\\renderer\\${page}` : `/app/out/renderer/${page}`
}))
vi.mock('../window/workspace-space-window', () => ({
  isWorkspaceSpaceWindowRenderer: () => false
}))
vi.mock('../window/dashboard-popout-window', () => ({
  isDashboardPopoutRenderer: () => false
}))

import { registerOrcaUninstallHandlers, resolveWindowsUninstaller } from './orca-uninstall'

describe('Windows uninstaller resolution', () => {
  it('prefers Uninstall Pelago.exe when both Pelago and legacy Orca uninstallers exist', async () => {
    const existing = new Set([
      'C:\\Programs\\Pelago\\Uninstall Pelago.exe',
      'C:\\Programs\\Pelago\\Uninstall Orca.exe'
    ])
    const fallback = vi.fn(async () => 'C:\\Programs\\Pelago\\Uninstall Other.exe')

    const resolved = await resolveWindowsUninstaller('C:\\Programs\\Pelago', {
      exists: async (filePath) => existing.has(filePath),
      fallback
    })

    expect(resolved).toBe('C:\\Programs\\Pelago\\Uninstall Pelago.exe')
    expect(fallback).not.toHaveBeenCalled()
  })

  it('falls back to Uninstall Orca.exe when Uninstall Pelago.exe is absent', async () => {
    const existing = new Set(['C:\\Programs\\Orca\\Uninstall Orca.exe'])
    const fallback = vi.fn(async () => null)

    const resolved = await resolveWindowsUninstaller('C:\\Programs\\Orca', {
      exists: async (filePath) => existing.has(filePath),
      fallback
    })

    expect(resolved).toBe('C:\\Programs\\Orca\\Uninstall Orca.exe')
    expect(fallback).not.toHaveBeenCalled()
  })

  it('delegates to generic NSIS fallback when neither standard candidate exists', async () => {
    const fallback = vi.fn(async () => 'C:\\Programs\\Pelago\\Uninstall Pelago Beta.exe')

    const resolved = await resolveWindowsUninstaller('C:\\Programs\\Pelago', {
      exists: async () => false,
      fallback
    })

    expect(resolved).toBe('C:\\Programs\\Pelago\\Uninstall Pelago Beta.exe')
    expect(fallback).toHaveBeenCalledWith('C:\\Programs\\Pelago')
  })

  it('rejects relative appPath and fallback paths outside appPath (SEC-L1)', async () => {
    const fallback = vi.fn(async () => 'C:\\Windows\\System32\\cmd.exe')
    expect(
      await resolveWindowsUninstaller('relative\\Pelago', { exists: async () => true })
    ).toBeNull()
    expect(
      await resolveWindowsUninstaller('C:\\Programs\\Pelago', {
        exists: async () => false,
        fallback
      })
    ).toBeNull()
  })

  it('throws a Pelago-branded error when no Windows uninstaller is found', async () => {
    const handlers = new Map<string, (...args: never[]) => unknown>()
    registerOrcaUninstallHandlers(
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: finish handler only needs store passed through to createHost.
      {} as never,
      {
        handle: (channel, listener) => {
          handlers.set(channel, listener as (...args: never[]) => unknown)
        }
      }
    )

    const finish = handlers.get('orcaUninstall:finish') as (
      event: unknown,
      action: string
    ) => Promise<unknown>
    const url = pathToFileURL(
      process.platform === 'win32'
        ? 'C:\\app\\out\\renderer\\index.html'
        : '/app/out/renderer/index.html'
    ).href
    const mainFrame = { url }
    const trustedEvent = {
      sender: {
        id: 1,
        isDestroyed: () => false,
        getType: () => 'window',
        getURL: () => url,
        mainFrame
      },
      senderFrame: mainFrame
    }
    vi.stubEnv('ELECTRON_RENDERER_URL', '')
    await expect(finish(trustedEvent, 'open-windows-uninstaller')).rejects.toThrow(
      'The Pelago uninstaller was not found.'
    )
    await expect(
      finish({ ...trustedEvent, senderFrame: { url } }, 'open-windows-uninstaller')
    ).rejects.toThrow(/Unauthorized IPC sender/)
    expect(mocks.appQuit).not.toHaveBeenCalled()
  })
})
