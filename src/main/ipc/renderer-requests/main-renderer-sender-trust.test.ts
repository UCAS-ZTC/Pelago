// Adversarial security tests for R1-15: centralized IPC sender trust matrix across high-privilege Electron IPC modules.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PLAIN_SSH_TERMINAL_CHANNELS } from '../../../shared/terminal/runtime/plain-ssh-terminal'
import { LEGACY_RELAY_BRIDGE_CHANNELS } from '../../../shared/remote-runtime/relay/legacy-relay-bridge-contract'

const state = vi.hoisted(() => ({
  trustedMainIds: new Set<number>([1]),
  spaceWindowIds: new Set<number>([2]),
  popoutWindowIds: new Set<number>([3]),
  ipcHandlers: new Map<string, (...args: unknown[]) => unknown>(),
  ipcListeners: new Map<string, (...args: unknown[]) => unknown>(),
  shellOpenExternal: vi.fn(),
  relaunchApp: vi.fn(),
  quitProcess: vi.fn(),
  prepareAdminRestart: vi.fn(() => ({})),
  updaterCheck: vi.fn(),
  updaterQuitAndInstall: vi.fn(),
  submitSshCredential: vi.fn(),
  browseSshDir: vi.fn(),
  saveDeepSeekKey: vi.fn(async (_apiKey?: unknown) => ({ apiKeyConfigured: true }))
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getAppPath: () => (process.platform === 'win32' ? 'C:\\app\\out\\main' : '/app/out/main'),
    getPath: () => (process.platform === 'win32' ? 'C:\\UserData' : '/tmp/userdata'),
    exit: vi.fn(),
    quit: vi.fn()
  },
  BrowserWindow: { fromWebContents: vi.fn(() => null), getAllWindows: () => [] },
  ipcMain: {
    handle: vi.fn((ch: string, fn: (...args: unknown[]) => unknown) => { state.ipcHandlers.set(ch, fn) }),
    on: vi.fn((ch: string, fn: (...args: unknown[]) => unknown) => { state.ipcListeners.set(ch, fn) }),
    removeHandler: vi.fn((ch: string) => { state.ipcHandlers.delete(ch) }),
    removeAllListeners: vi.fn((ch: string) => { state.ipcListeners.delete(ch) })
  },
  shell: {
    openExternal: (...args: unknown[]) => state.shellOpenExternal(...args),
    showItemInFolder: vi.fn(),
    trashItem: vi.fn()
  },
  dialog: { showOpenDialog: vi.fn() }
}))

vi.mock('../ui', () => ({
  isTrustedUIRenderer: (sender: { id: number }) => state.trustedMainIds.has(sender.id)
}))

vi.mock('../../window/workspace-space-window', () => ({
  isWorkspaceSpaceWindowRenderer: (sender: { id: number }) => state.spaceWindowIds.has(sender.id)
}))

vi.mock('../../window/dashboard-popout-window', () => ({
  isDashboardPopoutRenderer: (sender: { id: number }) => state.popoutWindowIds.has(sender.id)
}))

vi.mock('../../window/desktop-bundle-paths', () => ({
  desktopRendererHtmlPath: (page: string) =>
    process.platform === 'win32' ? `C:\\app\\out\\renderer\\${page}` : `/app/out/renderer/${page}`
}))

vi.mock('../../startup/quit/app-relaunch', () => ({
  announceRuntimeRelaunch: vi.fn(async () => {}),
  relaunchApp: (...args: unknown[]) => state.relaunchApp(...args),
  runBeforeRelaunchCleanup: vi.fn(async () => {})
}))

vi.mock('../../startup/quit/process-quit-request', () => ({
  quitProcess: (...args: unknown[]) => state.quitProcess(...args)
}))

vi.mock('../../windows/windows-administrator-restart', () => ({
  prepareWindowsAdministratorRestart: () => state.prepareAdminRestart()
}))

vi.mock('../../deepseek/deepseek-credential-commands', () => ({
  getDeepSeekCredentialsStatus: vi.fn(async () => ({ apiKeyConfigured: false })),
  saveDeepSeekApiKeyCredential: (apiKey: unknown) => state.saveDeepSeekKey(apiKey),
  clearDeepSeekApiKeyCredential: vi.fn(async () => ({ apiKeyConfigured: false }))
}))

vi.mock('../../notebook/notebook-kernel', () => ({
  startNotebookKernel: vi.fn()
}))

import {
  assertTrustedIpcSender,
  classifyTrustedIpcSender,
  isTrustedRendererFrameUrl,
  type TrustedIpcSenderEvent
} from './main-renderer-sender-trust'
import { registerAppHandlers } from '../app'
import { registerShellHandlers } from '../shell/shell'
import { registerForwardedUrlOpenHandler } from '../shell/forwarded-url-open-handler'
import { registerMobileHandlers } from '../mobile'
import { registerUpdaterHandlers } from '../../updater/lifecycle/updater-ipc-handlers'
import { registerSshBrowseHandler } from '../ssh/ssh-browse'
import { registerPlainSshTerminalHandlers } from '../ssh/plain-ssh-terminal-handlers'
import { registerLegacyRelayBridgeIpc } from '../../ssh/legacy-relay/bridge/legacy-relay-bridge-ipc'
import { registerCliHandlers } from '../cli'
import { registerOrcaUninstallHandlers } from '../orca-uninstall'
import { registerSettingsHandlers } from '../settings/settings'
import { registerWorktreeHookFileHandlers } from '../hooks/register-worktree-hook-file-handlers'
import { registerAutomationHandlers } from '../automations'
import { registerDeepSeekCredentialsHandlers } from '../accounts/deepseek-credentials'
import { registerTokenForgeCredentialHandlers } from '../source-control/token-forge-credentials'
import { registerFilesystemWriteHandlers } from '../filesystem/mutations/filesystem-write-handlers'
import { registerFilesystemReadHandlers } from '../filesystem/reads/filesystem-read-handlers'
import { registerRuntimeHandlers } from '../runtime'
import { registerNotebookHandlers } from '../notebook'
import { registerPluginManagementHandlers } from '../plugins/plugin-management-ipc'
import { registerRuntimeEnvironmentConnectivityHandlers, registerRuntimeEnvironmentPassiveHandlers } from '../runtime-environments/connectivity/runtime-environment-connectivity-handlers'
import { registerRuntimeEnvironmentPortForwardHandlers } from '../runtime-environments/port-forwarding/runtime-environment-port-forward-handlers'
import { registerOrcadRuntimeLifecycleHandlers } from '../runtime-environments/managed-orcad/orcad-runtime-lifecycle-handlers'
import { registerWorktreeCreateHandlers } from '../worktrees/create/register-worktree-create-handlers'
import { registerWorktreeRemovalHandlers } from '../worktrees/removal/register-worktree-removal-handlers'
import { registerRepoCloneHandlers } from '../repos/repo-clone-lifecycle'
import { registerGitRemoteBranchMutationHandlers } from '../filesystem/git-remote/branch-mutation-handlers'
import { registerFilesystemGitCommitHandlers } from '../filesystem/source-control/filesystem-git-commit-handlers'
import { registerFilesystemGitIndexHandlers } from '../filesystem/source-control/filesystem-git-index-handlers'
import { registerSpeechHandlers } from '../speech'
import { registerBrowserExtensionHandlers } from '../browser/browser-extensions'
import { registerBrowserSessionProfileHandlers } from '../browser/browser-session-profile-ipc'
import { registerEphemeralVmHandlers } from '../ephemeral-vm/ephemeral-vm'
import { registerWorkspacePortIpcHandlers } from '../ports/workspace-ports'
import { registerDaemonManagementHandlers } from '../pty/ipc/pty-management'
import { isMainWindowPtyIpcEvent } from '../pty/ipc/write-input'
import { installPtySpawnIpcHandler } from '../pty/ipc/spawn'
import { setPtyHostBindings } from '../pty/pty-host-bindings'
import { registerFilesystemChunkReadHandler } from '../filesystem/reads/filesystem-chunk-read-handler'
import { registerLocalLogTailHandlers } from '../filesystem/reads/local-log-tail'
import { registerAgentSessionAttachmentUploadHandlers } from '../agent-attachments/agent-session-attachment-upload-ipc'
import { registerFilesystemContentSearchHandler } from '../filesystem/search/filesystem-content-search-handler'
import { registerGoogleSetupHandlers } from '../google-setup'
import { registerSlackHandOffHandlers } from '../slack-hand-off'
import { registerOrcaProfileAccountDeletionHandlers } from '../profiles/orca-profile-account-deletion-handlers'
import { registerGitHubPRMutationHandlers } from '../source-control/github-pr-mutation-handlers'
import { registerGitLabMergeRequestMutationHandlers } from '../source-control/gitlab-merge-request-mutation-handlers'
import { registerBitbucketHandlers } from '../source-control/bitbucket'
import { registerJiraHandlers } from '../jira/register-handlers'
import { registerLinearHandlers } from '../linear/register-handlers'
import { registerWslDriveProjectHandlers } from '../wsl/wsl-drive-project-handlers'
import { registerAiVaultDeleteHandler } from '../ai-vault/ai-vault-delete'
import { registerNativeChatHandleChannels } from '../native-chat'
import { registerRepoCreationHandlers } from '../repos/repo-creation-handlers'
import { registerFolderWorkspaceHandlers } from '../repos/folder-workspace-handlers'
import { registerShellPathExistenceHandlers } from '../shell/shell-path-existence-handlers'
import { registerLinkPreviewHandlers } from '../link-preview'
import { registerKeybindingHandlers } from '../keybindings'
import { registerFilesystemGitStatusHandlers } from '../filesystem/source-control/filesystem-git-status-handlers'
import { registerFilesystemGitAtRiskLocalFilesHandlers } from '../filesystem/source-control/filesystem-git-at-risk-local-files-handlers'

function rendererUrl(page: string): string {
  return pathToFileURL(
    process.platform === 'win32' ? `C:\\app\\out\\renderer\\${page}` : `/app/out/renderer/${page}`
  ).href
}

function makeEvent(opts: {
  id: number
  page?: string
  url?: string
  type?: 'window' | 'webview'
  subframe?: boolean
  destroyed?: boolean
}): TrustedIpcSenderEvent {
  const url = opts.url ?? rendererUrl(opts.page ?? 'index.html')
  const mainFrame = { url }
  const senderFrame = opts.subframe ? { url } : mainFrame
  return {
    sender: {
      id: opts.id,
      isDestroyed: () => opts.destroyed === true,
      getType: () => (opts.type ?? 'window') as never,
      getURL: () => url,
      mainFrame
    },
    senderFrame
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  state.ipcHandlers.clear()
  state.ipcListeners.clear()
  vi.stubEnv('ELECTRON_RENDERER_URL', '')
})

describe('R1-15 Centralized IPC sender trust matrix & high-privilege IPC enforcement', () => {
  it('enforces main-only, main-and-space, and all-trusted-ui scopes and blocks subframes, webviews, and foreign URLs', () => {
    const mainEvent = makeEvent({ id: 1, page: 'index.html' })
    const spaceEvent = makeEvent({ id: 2, page: 'space.html' })
    const popoutEvent = makeEvent({ id: 3, page: 'popout.html' })
    const subframeEvent = makeEvent({ id: 1, page: 'index.html', subframe: true })
    const webviewEvent = makeEvent({ id: 99, page: 'index.html', type: 'webview' })
    const foreignUrlMain = makeEvent({ id: 1, url: 'https://evil.example/index.html' })
    const wrongPagePopout = makeEvent({ id: 3, page: 'index.html' })

    expect(classifyTrustedIpcSender(mainEvent, 'main-only')).toBe('main')
    expect(classifyTrustedIpcSender(spaceEvent, 'main-only')).toBeNull()
    expect(classifyTrustedIpcSender(popoutEvent, 'main-only')).toBeNull()

    expect(classifyTrustedIpcSender(mainEvent, 'main-and-space')).toBe('main')
    expect(classifyTrustedIpcSender(spaceEvent, 'main-and-space')).toBe('space')
    expect(classifyTrustedIpcSender(popoutEvent, 'main-and-space')).toBeNull()

    expect(classifyTrustedIpcSender(mainEvent, 'all-trusted-ui')).toBe('main')
    expect(classifyTrustedIpcSender(spaceEvent, 'all-trusted-ui')).toBe('space')
    expect(classifyTrustedIpcSender(popoutEvent, 'all-trusted-ui')).toBe('popout')

    for (const bad of [subframeEvent, webviewEvent, foreignUrlMain, wrongPagePopout]) {
      expect(classifyTrustedIpcSender(bad, 'all-trusted-ui')).toBeNull()
      expect(() => assertTrustedIpcSender(bad, 'all-trusted-ui', 'test:ch')).toThrow(/Unauthorized IPC sender/)
    }

    expect(isTrustedRendererFrameUrl(rendererUrl('index.html'), ['index.html'])).toBe(true)
    expect(isTrustedRendererFrameUrl('file:///etc/passwd', ['index.html'])).toBe(false)
    expect(isTrustedRendererFrameUrl('https://evil.example/', ['index.html'])).toBe(false)
  })

  it('rejects untrusted, subframe, and popout senders on app, shell, mobile, updater, and ssh-browse IPC channels', async () => {
    registerAppHandlers(
      { getSettings: () => ({ uiLanguage: 'en' }) } as never,
      { rendererCheckpoint: { record: vi.fn() } as never }
    )
    registerShellHandlers(
      { getSshTarget: () => undefined, getSettings: () => ({ openInApplications: [] }) } as never,
      async () => []
    )
    registerMobileHandlers({
      getRuntimePairingUrl: vi.fn(async () => ({ url: 'orca://pair/secret' }))
    } as never)
    registerUpdaterHandlers()
    registerSshBrowseHandler(() => null)

    const webview = makeEvent({ id: 99, type: 'webview', page: 'index.html' })
    const subframe = makeEvent({ id: 1, page: 'index.html', subframe: true })
    const popout = makeEvent({ id: 3, page: 'popout.html' })
    const main = makeEvent({ id: 1, page: 'index.html' })

    // main-only channels reject webview, subframe, AND popout with 0 underlying calls!
    const restartAdmin = state.ipcHandlers.get('app:restartAsAdministrator')!
    const pairingUrl = state.ipcHandlers.get('mobile:getRuntimePairingUrl')!
    const updaterInstall = state.ipcHandlers.get('updater:quitAndInstall')!
    const sshBrowse = state.ipcHandlers.get('ssh:browseDir')!
    const shellOpenUrl = state.ipcHandlers.get('shell:openUrl')!

    for (const bad of [webview, subframe, popout]) {
      await expect(Promise.resolve().then(() => restartAdmin(bad))).rejects.toThrow(/Unauthorized IPC sender/)
      await expect(Promise.resolve().then(() => pairingUrl(bad))).rejects.toThrow(/Unauthorized IPC sender/)
      await expect(Promise.resolve().then(() => updaterInstall(bad))).rejects.toThrow(/Unauthorized IPC sender/)
      await expect(Promise.resolve().then(() => sshBrowse(bad, 'conn-1', '/'))).rejects.toThrow(/Unauthorized IPC sender/)
    }
    expect(state.prepareAdminRestart).not.toHaveBeenCalled()
    expect(state.updaterQuitAndInstall).not.toHaveBeenCalled()

    // shell:openUrl rejects webview & subframe, while allowing trusted main window.
    expect(() => shellOpenUrl(webview, 'https://example.com')).toThrow(/Unauthorized IPC sender/)
    expect(() => shellOpenUrl(subframe, 'https://example.com')).toThrow(/Unauthorized IPC sender/)
    expect(state.shellOpenExternal).not.toHaveBeenCalled()

    shellOpenUrl(main, 'https://example.com')
    expect(state.shellOpenExternal).toHaveBeenCalledWith('https://example.com/')
  })

  it('enforces main-only sender & mainFrame trust across all R2-09 high-privilege IPC channels', async () => {
    const mockIpc = {
      handle: (ch: string, fn: (...args: unknown[]) => unknown) => {
        state.ipcHandlers.set(ch, fn)
      },
      on: (ch: string, fn: (...args: unknown[]) => unknown) => {
        state.ipcListeners.set(ch, fn)
      }
    }
    setPtyHostBindings({
      ipc: {
        ...mockIpc,
        removeHandler: vi.fn(),
        removeAllListeners: vi.fn()
      } as never
    })
    installPtySpawnIpcHandler({
      getLocalPtyStartupPromise: () => null
    } as never)
    registerFilesystemWriteHandlers({ store: {} } as never, mockIpc as never)
    registerFilesystemReadHandlers({ store: {} } as never, mockIpc as never)
    registerForwardedUrlOpenHandler(mockIpc as never)
    registerPlainSshTerminalHandlers((ch, fn) => {
      state.ipcHandlers.set(ch, fn as (...args: unknown[]) => unknown)
    })
    registerLegacyRelayBridgeIpc({})
    registerCliHandlers(mockIpc as never)
    registerOrcaUninstallHandlers({} as never, mockIpc as never)
    registerSettingsHandlers({
      getSettings: () => ({}),
      onSettingsChanged: () => () => {},
      getGitHubCache: () => ({}),
      setGitHubCache: vi.fn()
    } as never)
    registerWorktreeHookFileHandlers({ store: {} } as never, mockIpc as never)
    registerAutomationHandlers(
      { getSshTargets: () => [] } as never,
      {} as never,
      mockIpc as never
    )
    registerDeepSeekCredentialsHandlers(null, mockIpc as never)
    registerTokenForgeCredentialHandlers(mockIpc as never)
    registerRuntimeHandlers({
      getStatus: () => ({}),
      machineNameReady: async () => {},
      releaseRendererConnection: vi.fn(),
      cleanupSubscriptionsForConnection: vi.fn(),
      reclaimBrowserForDesktop: vi.fn(() => true),
      getAllTerminalFitOverrides: () => new Map(),
      getAllTerminalDrivers: () => new Map(),
      getAllBrowserDrivers: () => new Map(),
      getBrowserRemoteViewerPages: () => [],
      listClientHostedBrowserRows: () => []
    } as never)

    const webview = makeEvent({ id: 99, type: 'webview', page: 'index.html' })
    const subframe = makeEvent({ id: 1, page: 'index.html', subframe: true })
    const popout = makeEvent({ id: 3, page: 'popout.html' })
    const main = makeEvent({ id: 1, page: 'index.html' })

    const mainOnlyChannels = [
      'pty:spawn',
      'pty:attachPane',
      'fs:writeFile',
      'fs:writeFileBytes',
      'fs:deletePath',
      'fs:createFile',
      'fs:createDir',
      'fs:rename',
      'fs:readFile',
      'fs:readDir',
      'shell:openForwardedUrl',
      PLAIN_SSH_TERMINAL_CHANNELS.open,
      LEGACY_RELAY_BRIDGE_CHANNELS.attach,
      LEGACY_RELAY_BRIDGE_CHANNELS.close,
      'cli:install',
      'cli:remove',
      'orcaUninstall:runStep',
      'orcaUninstall:finish',
      'settings:set',
      'hooks:writeIssueCommand',
      'automations:runExternalActionForOwner',
      'deepseekCredentials:saveApiKey',
      'azureDevOps:saveCredential',
      'gitea:saveCredential',
      'runtime:reclaimBrowserForDesktop'
    ]

    for (const ch of mainOnlyChannels) {
      const handler = state.ipcHandlers.get(ch)
      expect(handler, `handler registered for ${ch}`).toBeTypeOf('function')
      for (const bad of [webview, subframe, popout]) {
        await expect(
          Promise.resolve().then(() => handler!(bad, {})),
          `${ch} rejects bad sender`
        ).rejects.toThrow(/Unauthorized IPC sender/)
      }
    }
    expect(state.saveDeepSeekKey).not.toHaveBeenCalled()

    // Valid main-frame sender passes deepseekCredentials:saveApiKey & runtime:reclaimBrowserForDesktop.
    await expect(state.ipcHandlers.get('deepseekCredentials:saveApiKey')!(main, 'sk-test')).resolves.toMatchObject({
      apiKeyConfigured: true
    })
    expect(state.ipcHandlers.get('runtime:reclaimBrowserForDesktop')!(main, { browserPageId: 'p1' })).toEqual({
      reclaimed: true
    })

    // isMainWindowPtyIpcEvent enforces mainFrame equality & trusted renderer URL.
    const fakeMainWindow = {
      isDestroyed: () => false,
      webContents: main.sender
    } as never
    expect(isMainWindowPtyIpcEvent(main as never, fakeMainWindow)).toBe(true)
    expect(isMainWindowPtyIpcEvent(subframe as never, fakeMainWindow)).toBe(false)
    expect(isMainWindowPtyIpcEvent(webview as never, fakeMainWindow)).toBe(false)
    expect(
      isMainWindowPtyIpcEvent(
        makeEvent({ id: 1, url: 'https://evil.example/index.html' }) as never,
        { isDestroyed: () => false, webContents: undefined } as never
      )
    ).toBe(false)
  })

  it('enforces sender & mainFrame trust across all R3-03 high-privilege IPC groups (notebook, plugins, runtimeEnvironments, worktrees, repos/git, speech, browser, ephemeralVm, ports, pty:management)', async () => {
    const mockIpc = {
      handle: (ch: string, fn: (...args: unknown[]) => unknown) => {
        state.ipcHandlers.set(ch, fn)
      },
      on: (ch: string, fn: (...args: unknown[]) => unknown) => {
        state.ipcListeners.set(ch, fn)
      }
    }
    const stubStore = {
      getSettings: () => ({}),
      getRepos: () => [],
      getPairedPortForwards: () => ({}),
      setPairedPortForwards: vi.fn(),
      onSettingsChanged: () => () => {}
    } as never

    registerNotebookHandlers(stubStore, mockIpc as never)
    registerPluginManagementHandlers(stubStore, { whenReady: async () => {} } as never, mockIpc as never)
    registerRuntimeEnvironmentConnectivityHandlers({
      store: stubStore,
      getUserDataPath: () => '/tmp/ud',
      invalidateTransport: vi.fn()
    })
    registerRuntimeEnvironmentPassiveHandlers(() => '/tmp/ud')
    registerRuntimeEnvironmentPortForwardHandlers({ getUserDataPath: () => '/tmp/ud', store: stubStore })
    registerOrcadRuntimeLifecycleHandlers({ getUserDataPath: () => '/tmp/ud' }, mockIpc as never)
    registerWorktreeCreateHandlers({ store: stubStore, runtime: {} } as never, mockIpc as never)
    registerWorktreeRemovalHandlers(
      { store: stubStore, runtime: {}, worktreeRemovalsInFlight: new Map() } as never,
      mockIpc as never
    )
    registerRepoCloneHandlers({} as never, stubStore, vi.fn(), mockIpc as never)
    registerGitRemoteBranchMutationHandlers({ store: stubStore } as never, mockIpc as never)
    registerFilesystemGitCommitHandlers({ store: stubStore } as never, mockIpc as never)
    registerFilesystemGitIndexHandlers({ store: stubStore } as never, mockIpc as never)
    registerSpeechHandlers(stubStore, undefined, mockIpc as never, { attachAudioPortListener: false })
    registerBrowserExtensionHandlers(mockIpc as never)
    registerBrowserSessionProfileHandlers(mockIpc as never)
    registerEphemeralVmHandlers(stubStore, undefined, mockIpc as never, { skipStartupReconcile: true })
    registerWorkspacePortIpcHandlers(stubStore, mockIpc as never)
    registerDaemonManagementHandlers(mockIpc as never)

    const webview = makeEvent({ id: 99, type: 'webview', page: 'index.html' })
    const subframe = makeEvent({ id: 1, page: 'index.html', subframe: true })
    const popout = makeEvent({ id: 3, page: 'popout.html' })
    const space = makeEvent({ id: 2, page: 'space.html' })

    const r3MainOnlyChannels = [
      'notebook:startKernel',
      'notebook:execute',
      'notebook:createVenv',
      'notebook:installIpykernel',
      'plugins:install',
      'plugins:remove',
      'runtimeEnvironments:addFromPairingCode',
      'runtimeEnvironments:verifyAndAddFromPairingCode',
      'runtimeEnvironments:addPortForward',
      'runtimeEnvironments:ensurePortForward',
      'runtimeEnvironments:deployOrcad',
      'worktrees:create',
      'worktrees:runApprovedSetup',
      'repos:clone',
      'git:push',
      'git:pull',
      'git:commit',
      'git:discard',
      'git:bulkDiscard',
      'speech:saveOpenAiApiKey',
      'speech:saveOpenAiCompatibleProvider',
      'browserExtensions:loadUnpacked',
      'browserExtensions:installFromWebStore',
      'browser:session:importCookies',
      'browser:session:importFromBrowser',
      'browser:session:importCookiesForClientHost',
      'ephemeralVm:provision',
      'ephemeralVm:cleanup',
      'workspacePorts:kill',
      'pty:management:killAll',
      'pty:management:killOne',
      'pty:management:restart'
    ]

    for (const ch of r3MainOnlyChannels) {
      const handler = state.ipcHandlers.get(ch)
      expect(handler, `handler registered for ${ch}`).toBeTypeOf('function')
      for (const bad of [webview, subframe, popout, space]) {
        await expect(
          Promise.resolve().then(() => handler!(bad, {})),
          `${ch} rejects untrusted/secondary sender`
        ).rejects.toThrow(/Unauthorized IPC sender/)
      }
    }

    // worktrees:remove, previewNestedRemoval & runtimeEnvironments:call allow main and trusted Space
    // window while strictly rejecting popout, subframe, and webview!
    for (const [ch, sampleArgs] of [
      ['worktrees:remove', { worktreeId: 'r1::/tmp/w' }],
      ['worktrees:previewNestedRemoval', { worktreeId: 'r1::/tmp/w' }],
      ['runtimeEnvironments:call', { selector: 'missing-env', method: 'status.get' }]
    ] as const) {
      const handler = state.ipcHandlers.get(ch)!
      expect(handler, `handler registered for ${ch}`).toBeTypeOf('function')
      for (const bad of [webview, subframe, popout]) {
        await expect(
          Promise.resolve().then(() => handler(bad, sampleArgs)),
          `${ch} rejects bad sender`
        ).rejects.toThrow(/Unauthorized IPC sender/)
      }
      // Trusted Space window passes the sender-trust gate (reaches domain error, NOT Unauthorized IPC sender).
      await expect(
        Promise.resolve().then(() => handler(space, sampleArgs))
      ).rejects.not.toThrow(/Unauthorized IPC sender/)
    }
  })

  it('enforces main-only sender & mainFrame trust across all R4-01 newly hardened high-privilege IPC channels', async () => {
    const mockIpc = {
      handle: (ch: string, fn: (...args: unknown[]) => unknown) => {
        state.ipcHandlers.set(ch, fn)
      },
      on: (ch: string, fn: (...args: unknown[]) => unknown) => {
        state.ipcListeners.set(ch, fn)
      }
    }
    const stubStore = {
      getSettings: () => ({}),
      getRepos: () => [],
      getProjects: () => [],
      getFolderWorkspaces: () => []
    } as never

    registerFilesystemChunkReadHandler({ store: stubStore } as never, mockIpc as never)
    registerLocalLogTailHandlers(stubStore, mockIpc as never)
    registerAgentSessionAttachmentUploadHandlers(mockIpc as never)
    registerFilesystemContentSearchHandler(
      { store: stubStore, activeTextSearches: new Map() } as never,
      mockIpc as never
    )
    registerGoogleSetupHandlers(mockIpc as never)
    registerSlackHandOffHandlers(() => null, mockIpc as never)
    registerOrcaProfileAccountDeletionHandlers(
      {
        getAuthStatus: () => ({ activeProfileId: 'local', configured: false, state: 'disconnected', persistence: 'none' }) as never,
        accountDeletionPreview: vi.fn(),
        accountDeletionStart: vi.fn()
      },
      mockIpc as never
    )
    registerGitHubPRMutationHandlers(stubStore, mockIpc as never)
    registerGitLabMergeRequestMutationHandlers(stubStore, mockIpc as never)
    registerBitbucketHandlers(mockIpc as never)
    registerJiraHandlers(mockIpc as never)
    registerLinearHandlers(mockIpc as never)
    registerWslDriveProjectHandlers(stubStore, {} as never)
    registerAiVaultDeleteHandler({ invalidateMultiHostListCache: vi.fn() }, mockIpc as never)
    registerNativeChatHandleChannels(mockIpc as never)
    registerRepoCreationHandlers({} as never, stubStore, vi.fn(), mockIpc as never)
    registerFolderWorkspaceHandlers({} as never, stubStore, {} as never)
    registerShellPathExistenceHandlers(mockIpc as never)
    registerLinkPreviewHandlers(mockIpc as never)
    registerKeybindingHandlers(
      { getSnapshot: () => ({ path: '/tmp/kb.json', overrides: {} }), setActionBindings: vi.fn(), ensureFile: vi.fn(), reload: vi.fn() } as never,
      undefined,
      mockIpc as never
    )

    const webview = makeEvent({ id: 99, type: 'webview', page: 'index.html' })
    const subframe = makeEvent({ id: 1, page: 'index.html', subframe: true })
    const popout = makeEvent({ id: 3, page: 'popout.html' })
    const space = makeEvent({ id: 2, page: 'space.html' })

    const r4MainOnlyChannels = [
      'fs:readFileChunk',
      'fs:readLocalLogTail',
      'fs:startLocalLogTail',
      'fs:uploadPathsToAgentSessionAttachments',
      'fs:search',
      'googleSetup:findDownloadedKey',
      'googleSetup:watchDownloads',
      'slackHandOff:redeem',
      'orcaProfiles:accountDeletionStart',
      'gh:mergePR',
      'gh:setPRAutoMerge',
      'gitlab:mergeMR',
      'bitbucket:connect',
      'jira:connect',
      'jira:createIssue',
      'linear:connect',
      'linear:createIssue',
      'wslDriveProject:convert',
      'wslDriveUnc:convert',
      'aiVault:deleteSession',
      'nativeChat:readSession',
      'repos:create',
      'repos:add',
      'folderWorkspaces:create',
      'folderWorkspaces:delete',
      'shell:pathExists',
      'linkPreview:get',
      'keybindings:setAction',
      'keybindings:openFile'
    ]
    for (const ch of r4MainOnlyChannels) {
      const handler = state.ipcHandlers.get(ch)
      expect(handler, `handler registered for ${ch}`).toBeTypeOf('function')
      for (const bad of [webview, subframe, popout, space]) {
        await expect(
          Promise.resolve().then(() => handler!(bad, {})),
          `${ch} rejects untrusted/secondary sender`
        ).rejects.toThrow(/Unauthorized IPC sender/)
      }
    }

    // keybindings:get is all-trusted-ui (popout reads shortcuts), rejecting webview/subframe only.
    const kbGet = state.ipcHandlers.get('keybindings:get')!
    await expect(Promise.resolve().then(() => kbGet(popout))).resolves.toMatchObject({ path: '/tmp/kb.json' })
    for (const bad of [webview, subframe]) {
      await expect(Promise.resolve().then(() => kbGet(bad))).rejects.toThrow(/Unauthorized IPC sender/)
    }

    // R5-03: Space window (DeleteWorktreeDialog) legitimately invokes git:status, git:cancelStatus, and git:atRiskLocalFiles,
    // while popout/subframe/webview remain denied and mutating git:appendGitignore stays strictly main-only.
    const cancellations = { begin: vi.fn(() => undefined), finish: vi.fn(), cancel: vi.fn() }
    await registerFilesystemGitStatusHandlers(
      { store: stubStore, gitStatusCancellations: cancellations } as never,
      mockIpc as never
    )
    registerFilesystemGitAtRiskLocalFilesHandlers(
      { store: stubStore, gitStatusCancellations: cancellations } as never,
      mockIpc as never
    )
    for (const ch of ['git:status', 'git:cancelStatus', 'git:atRiskLocalFiles', 'git:cancelAtRiskLocalFiles']) {
      const handler = state.ipcHandlers.get(ch)!
      expect(handler, `handler registered for ${ch}`).toBeTypeOf('function')
      for (const bad of [webview, subframe, popout]) {
        await expect(
          Promise.resolve().then(() => handler(bad, { worktreePath: '/tmp/w', requestToken: 't1' })),
          `${ch} rejects bad sender`
        ).rejects.toThrow(/Unauthorized IPC sender/)
      }
      // Trusted Space window passes the sender-trust gate (never throws Unauthorized IPC sender).
      try {
        await handler(space, { worktreePath: '/tmp/w', requestToken: 't1' })
      } catch (error) {
        expect(error instanceof Error ? error.message : String(error)).not.toMatch(/Unauthorized IPC sender/)
      }
    }
    const appendGitignore = state.ipcHandlers.get('git:appendGitignore')!
    for (const bad of [webview, subframe, popout, space]) {
      await expect(
        Promise.resolve().then(() => appendGitignore(bad, { worktreePath: '/tmp/w', folderName: 'node_modules' })),
        'git:appendGitignore rejects non-main sender'
      ).rejects.toThrow(/Unauthorized IPC sender/)
    }
  })

  it('whole-src/main default-deny ratchet: recursively scans ALL src/main/**/*.ts files so zero unallowlisted bare IPC handlers exist anywhere', () => {
    const mainDir = join(__dirname, '..', '..')

    const walkTs = (dir: string): string[] => {
      const out: string[] = []
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          out.push(...walkTs(full))
        } else if (
          entry.name.endsWith('.ts') &&
          !entry.name.endsWith('.test.ts') &&
          !entry.name.endsWith('.spec.ts')
        ) {
          out.push(full)
        }
      }
      return out
    }

    // Files that register raw ipcMain/ipc handlers while performing their own verified per-handler sender-trust checks.
    const SELF_ENFORCED_TRUST_FILES = new Set([
      'backend-desktop/backend-supervisor.ts',
      'browser/cdp/input/agent-input-focus-guard.ts',
      'browser/client-pages/renderer/browser-client-page-renderer-runtime.ts',
      'browser/desktop-browser-bridge/desktop-browser-bridge-renderer-scope.ts',
      'browser/guest-lifecycle/browser-main-window-readiness.ts',
      'host/native-chat-visual-guest-theme.ts',
      'ipc/app.ts',
      'ipc/browser/browser-client-page-metadata-ipc.ts',
      'ipc/browser/browser-dictation-ipc.ts',
      'ipc/browser/browser-grab-ipc.ts',
      'ipc/browser/browser-guest-discard-ipc.ts',
      'ipc/browser/browser-guest-view-ipc.ts',
      'ipc/browser/browser-passwords-ipc-request.ts',
      'ipc/browser/browser-prompt-ipc.ts',
      'ipc/browser/browser-server-download-copy-ipc.ts',
      'ipc/browser/browser.ts',
      'ipc/dashboard/dashboard-popout.ts',
      'ipc/doc-preview-grant-ipc.ts',
      'ipc/export.ts',
      'ipc/mobile.ts',
      'ipc/plugins/plugin-applied-theme-snapshot-ipc.ts',
      'ipc/pty/ipc/resize-visibility.ts',
      'ipc/pty/ipc/serialize-buffer.ts',
      'ipc/pty/ipc/terminal-attention.ts',
      'ipc/pty/ipc/write.ts',
      'ipc/renderer-requests/main-renderer-sender-trust.ts',
      'ipc/renderer-shutdown-checkpoint.ts',
      'ipc/runtime.ts',
      'ipc/settings/settings.ts',
      'ipc/shell/shell.ts',
      'ipc/ssh/ssh-browse.ts',
      'ipc/ssh/ssh.ts',
      'ipc/telemetry.ts',
      'ipc/terminal-views/terminal-preview.ts',
      'ipc/terminal-views/terminal-render-desync-evidence.ts',
      'ipc/ui.ts',
      'ipc/workspace-space/workspace-space-window.ts',
      'ipc/wsl/wsl-move-handlers.ts',
      'ipc/wsl/wsl-move-orchestrator-wiring.ts',
      'window/attach-main-window-services.ts',
      'window/clipboard/clipboard-ipc-handlers.ts',
      'window/editing/lazy-editable-context-menu.ts',
      'window/file-drop/dropped-path-preparation-ipc.ts',
      'window/main-window/main-window-close-lifecycle.ts',
      'window/main-window/main-window-focus-lifecycle.ts',
      'window/main-window/main-window-visual-lifecycle.ts',
      'window/renderer-relays/agent-launch-tab-publish-relay.ts',
      'window/renderer-relays/native-unload-coordinator.ts',
      'window/runtime-window-lifecycle.ts'
    ])

    // Strictly minimal allowlist limited ONLY to lazy delegators, non-Windows stubs, and explicitly guest-facing webview/extension bridges.
    // Adding ANY new bare IPC file anywhere under src/main/** fails this default-deny ratchet!
    const BENIGN_PUBLIC_UI_IPC_ALLOWLIST: Record<string, string> = {
      'browser-passwords/browser-password-guest-service.ts': 'Guest-explicit password autofill checking registered guest mainFrame',
      'browser/extensions/api-runtime/browser-extension-api-host.ts': 'Guest-explicit Chrome extension API host validating senderFrame origin',
      'browser/extensions/browser-extension-startup.ts': 'Guest-explicit Chrome Web Store install bridge',
      'browser/extensions/web-store/browser-extension-webstore-bridge-host.ts': 'Guest-explicit Chrome Web Store bridge host',
      'browser/guest-lifecycle/page-activity/browser-agent-activity.ts': 'Guest-explicit agent cursor arrival reply',
      'browser/guest-lifecycle/prompts/browser-system-dialogs.ts': 'Guest-explicit print/dialog agent-lead guard',
      'browser/guest-lifecycle/visibility/browser-guest-page-visibility.ts': 'Guest-explicit webview mainFrame visibility sync',
      'browser/webauthn/browser-passkey-requests.ts': 'Guest-explicit WebAuthn passkey pending state reporter',
      'ipc/crash-reporting/lazy-crash-reporting-handlers.ts': 'Lazy delegator (inner crash-reporting.ts enforces trust)',
      'ipc/emulator/lazy-emulator-handlers.ts': 'Lazy delegator (inner emulator-scrcpy-touch.ts enforces main-only trust)',
      'ipc/lazy-ipc-handle-group.ts': 'Generic lazy IPC registration wrapper (inner module enforces trust)',
      'ipc/register-lazy-doc-preview-grant-handlers.ts': 'Lazy delegator for guest-explicit DOC_PREVIEW_LINK_CLICK_CHANNEL',
      'ipc/register-lazy-mobile-handlers.ts': 'Lazy delegator for mobile pending auth/pairing UI notifications',
      'ipc/wsl/non-windows-wsl-ipc-stubs.ts': 'Non-Windows no-op/refusal stubs for WSL IPC channels'
    }

    const TRUST_TOKEN_RE =
      /assertTrustedIpcSender|classifyTrustedIpcSender|assertTrustedClipboard|isTrustedBrowserRenderer|isMainWindowPtyIpcEvent|isPtyWriteEventFromMainWindow|isTrustedUIRenderer|isWorkspaceSpaceWindowRenderer|isDashboardPopoutRenderer|isMainWindowRenderer|getTrustedUIRendererWebContents|pageGuest|handlePortRequest|event\.sender\s*(?:===|!==)|event\.sender\.id\s*(?:===|!==)|event\.senderFrame\s*(?:===|!==)|contents\.ipc\.on|onReply/
    const RAW_IPC_RE = /(?:\b(?:ipcMain|ipc)|getPtyIpc\(\)|\.ipc)\.(?:handle|on|handleOnce|once)\s*\(/

    const violations: string[] = []
    const seenBareOrSelf = new Set<string>()
    for (const fullPath of walkTs(mainDir)) {
      const rel = fullPath.slice(mainDir.length + 1).replace(/\\/g, '/')
      const src = readFileSync(fullPath, 'utf8')
      if (!RAW_IPC_RE.test(src)) {
        continue
      }
      seenBareOrSelf.add(rel)
      if (SELF_ENFORCED_TRUST_FILES.has(rel)) {
        if (!TRUST_TOKEN_RE.test(src)) {
          violations.push(`${rel}: listed in SELF_ENFORCED_TRUST_FILES but lacks sender-trust check`)
        }
        if (rel === 'ipc/runtime.ts') {
          const handleCount = (src.match(/\bipcMain\.handle\s*\(/g) ?? []).length
          const trustCount = (src.match(/\b(?:assertTrustedIpcSender|classifyTrustedIpcSender)\s*\(/g) ?? []).length
          if (trustCount < handleCount) {
            violations.push(`${rel}: ${handleCount} handlers vs ${trustCount} sender trust checks`)
          }
        }
        if (rel === 'ipc/settings/settings.ts') {
          const bareHandle = (src.match(/\bipcMain\.handle\s*\(/g) ?? []).length
          if (bareHandle > 0) {
            violations.push(`${rel}: ${bareHandle} bare ipcMain.handle calls`)
          }
          if (!/classifyTrustedIpcSender/.test(src)) {
            violations.push(`${rel}: missing classifyTrustedIpcSender on settings:get-sync`)
          }
        }
        continue
      }
      if (!Object.hasOwn(BENIGN_PUBLIC_UI_IPC_ALLOWLIST, rel)) {
        violations.push(`${rel}: unallowlisted bare IPC .handle()/.on() anywhere in src/main — migrate to createTrustedIpcRegistrar!`)
      }
    }

    // Prevent stale entries in either list so the allowlist can only shrink as files are hardened.
    for (const rel of Object.keys(BENIGN_PUBLIC_UI_IPC_ALLOWLIST)) {
      if (!seenBareOrSelf.has(rel)) {
        violations.push(`${rel}: stale entry in BENIGN_PUBLIC_UI_IPC_ALLOWLIST (no longer has bare IPC calls)`)
      }
    }
    for (const rel of SELF_ENFORCED_TRUST_FILES) {
      if (!seenBareOrSelf.has(rel)) {
        violations.push(`${rel}: stale entry in SELF_ENFORCED_TRUST_FILES (no longer has bare IPC calls)`)
      }
    }

    // Verify orcad-reachable pty/ipc modules remain Electron-free (zero runtime `from 'electron'` imports).
    for (const rel of [
      'ipc/pty/ipc/trusted-pty-ipc.ts',
      'ipc/pty/ipc/resize-visibility.ts',
      'ipc/pty/ipc/snapshot.ts',
      'ipc/pty/ipc/newer-daemon-hold.ts',
      'ipc/pty/ipc/inspect.ts',
      'ipc/pty/ipc/session-listing.ts',
      'ipc/pty/ipc/renderer-kill.ts'
    ]) {
      const ptySrc = readFileSync(join(mainDir, rel), 'utf8')
      if (/from\s+['"]electron['"]/.test(ptySrc)) {
        violations.push(`${rel}: must remain Electron-free for orcad`)
      }
    }
    const resizeVisSrc = readFileSync(join(mainDir, 'ipc/pty/ipc/resize-visibility.ts'), 'utf8')
    for (const ch of ['pty:signal', 'pty:clearBuffer', 'pty:resetInputModes']) {
      const idx = resizeVisSrc.indexOf(`'${ch}'`)
      const snippet = idx !== -1 ? resizeVisSrc.slice(idx, idx + 220) : ''
      if (!snippet.includes('isMainWindowPtyIpcEvent')) {
        violations.push(`ipc/pty/ipc/resize-visibility.ts: ${ch} missing isMainWindowPtyIpcEvent guard`)
      }
    }

    expect(violations).toEqual([])
  })
})
