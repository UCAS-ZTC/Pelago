import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveOrcaInstallIdentity } from './orca-install-identity'

const mocks = vi.hoisted(() => ({
  ipcHandlers: new Map<string, (...args: unknown[]) => unknown>(),
  starNagConstructed: vi.fn(),
  existsSync: vi.fn()
}))

vi.mock('electron', () => ({
  app: { isPackaged: true },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
      mocks.ipcHandlers.set(channel, handler)
    },
    removeHandler: (channel: string) => {
      mocks.ipcHandlers.delete(channel)
    }
  }
}))

vi.mock('../star-nag/service', () => ({
  StarNagService: class {
    constructor() {
      mocks.starNagConstructed()
    }
    start() {
      mocks.starNagConstructed()
    }
  }
}))

vi.mock('../workspaces/cleanup/workspace-cleanup-runner-startup', () => ({
  startWorkspaceCleanupRunner: vi.fn(async () => null)
}))

vi.mock('../plugins/installation/plugin-git-temp-sweep', () => ({
  scheduleStalePluginGitTempSweep: vi.fn()
}))

vi.mock('../ipc/ui', () => ({
  isTrustedUIRenderer: (sender: { id: number }) => sender.id === 1
}))

vi.mock('../window/desktop-bundle-paths', () => ({
  desktopRendererHtmlPath: (page: string) =>
    process.platform === 'win32' ? `C:\\app\\out\\renderer\\${page}` : `/app/out/renderer/${page}`
}))

function trustedMainEvent() {
  const url = pathToFileURL(
    process.platform === 'win32' ? 'C:\\app\\out\\renderer\\index.html' : '/app/out/renderer/index.html'
  ).href
  const mainFrame = { url }
  return {
    sender: {
      id: 1,
      isDestroyed: () => false,
      getType: () => 'window',
      getURL: () => url,
      mainFrame
    },
    senderFrame: mainFrame
  }
}

import { registerDeferredDesktopCoreServices } from '../core-desktop/desktop-core-deferred-maintenance'
import { registerMainProcessIpcHandlers } from '../startup/main-process-ipc-bootstrap'
import { mainProcessState } from '../startup/main-process-state'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.ipcHandlers.clear()
})

afterEach(() => {
  mainProcessState.store = null
})

describe('W2-A [一.21] StarNagService permanently disabled in deferred maintenance', () => {
  it('never instantiates StarNagService and serves inert no-op IPC responses', async () => {
    const core = { starNag: null } as never
    registerDeferredDesktopCoreServices(
      core,
      {} as never,
      {} as never,
      () => false,
      Promise.resolve()
    )
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(mocks.starNagConstructed).not.toHaveBeenCalled()
    const starOrca = mocks.ipcHandlers.get('star-nag:starOrca')
    const valueMoment = mocks.ipcHandlers.get('star-nag:agentValueMoment')
    expect(starOrca).toBeDefined()
    expect(valueMoment).toBeDefined()
    expect(await starOrca?.(trustedMainEvent())).toBe(false)
    expect(await valueMoment?.(trustedMainEvent())).toEqual({ status: 'skipped' })
    await expect(starOrca?.({ sender: { id: 99, isDestroyed: () => false, getType: () => 'webview', getURL: () => 'https://evil.example/' }, senderFrame: null })).rejects.toThrow(/Unauthorized IPC sender/)
    expect(mocks.starNagConstructed).not.toHaveBeenCalled()
  })
})

describe('W2-A [二.9] Main-process deep-link cloud token quarantine', () => {
  it('strips cloud connector and access-request tokens when pelagoCloudCompatEnabled is false', async () => {
    registerMainProcessIpcHandlers()
    const handler = mocks.ipcHandlers.get('ui:consumePendingBotLink')!

    const ghCode = 'a'.repeat(43)
    const reqCode = 'b'.repeat(43)
    const linCode = 'c'.repeat(43)

    mainProcessState.store = {
      getSettings: () => ({ botsEnabled: true, pelagoCloudCompatEnabled: false })
    } as never
    mainProcessState.deepLinks.capture([`pelago://github/link?t=${ghCode}`])
    mainProcessState.deepLinks.capture([`pelago://bot/access-request?t=${reqCode}`])

    expect(await handler(trustedMainEvent())).toEqual({ kind: 'connector-link', source: 'github', token: '' })
    expect(await handler(trustedMainEvent())).toEqual({ kind: 'access-request', token: '' })

    mainProcessState.store = {
      getSettings: () => ({ botsEnabled: true, pelagoCloudCompatEnabled: true })
    } as never
    mainProcessState.deepLinks.capture([`pelago://linear/link?t=${linCode}`])
    expect(await handler(trustedMainEvent())).toEqual({
      kind: 'connector-link',
      source: 'linear',
      token: linCode
    })
  })
})

describe('W2-A [二.9] Install identity keeps legacy fallback while displaying Pelago labels', () => {
  it('detects legacy Linux and Windows installs with Pelago-branded display names', async () => {
    const linuxAppImage = await resolveOrcaInstallIdentity({
      platform: 'linux',
      isPackaged: true,
      exePath: '/tmp/.mount_Pelago/pelago',
      homeDir: '/home/dev',
      env: { APPIMAGE: '/home/dev/Pelago.AppImage' },
      linuxPackageType: null,
      exists: async (p) => p === '/opt/Orca/orca-ide'
    })
    expect(linuxAppImage.otherOrcaBuildName).toBe('Pelago (system package)')

    const linuxDebLegacy = await resolveOrcaInstallIdentity({
      platform: 'linux',
      isPackaged: true,
      exePath: '/opt/Orca/orca-ide',
      homeDir: '/home/dev',
      env: {},
      linuxPackageType: 'deb',
      exists: async () => false
    })
    expect(linuxDebLegacy.removeAppCommand).toBe('sudo apt remove orca-ide')

    const linuxDebPelago = await resolveOrcaInstallIdentity({
      platform: 'linux',
      isPackaged: true,
      exePath: '/opt/Pelago/pelago',
      homeDir: '/home/dev',
      env: {},
      linuxPackageType: 'deb',
      exists: async (p) => p === '/opt/Pelago/pelago'
    })
    expect(linuxDebPelago.removeAppCommand).toBe('sudo apt remove pelago')

    const windowsBuildBeside = (present: string[]) => resolveOrcaInstallIdentity({
      platform: 'win32',
      isPackaged: true,
      exePath: 'C:\\Users\\dev\\AppData\\Local\\Programs\\Pelago\\Pelago.exe',
      homeDir: 'C:\\Users\\dev',
      env: {
        LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local',
        ProgramFiles: 'C:\\Program Files'
      },
      linuxPackageType: null,
      exists: async (p) => present.includes(p)
    })
    const orca = 'C:\\Program Files\\Orca'
    expect((await windowsBuildBeside([`${orca}\\Orca.exe`])).otherOrcaBuildName).toBe(`Orca in ${orca}`)
    // Pelago up to 0.2.24 was Orca.exe as well.
    expect(
      (await windowsBuildBeside([`${orca}\\Orca.exe`, `${orca}\\resources\\bin\\pelago.exe`]))
        .otherOrcaBuildName
    ).toBe(`Pelago in ${orca}`)
    expect((await windowsBuildBeside([])).otherOrcaBuildName).toBeNull()
  })
})
