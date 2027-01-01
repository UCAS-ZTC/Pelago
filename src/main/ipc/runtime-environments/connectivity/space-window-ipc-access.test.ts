// Regression tests for D019 and D020:
// - Pelago's own Space companion window (space.html) can invoke runtimeEnvironments:call,
//   runtimeEnvironments:subscribe, and settings:set.
// - Popout windows, subframes, webviews, and untrusted URLs remain strictly rejected.
import { pathToFileURL } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  ipcHandlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  resolveEnvironment: vi.fn(async () => ({
    id: 'env-1',
    name: 'Remote Box',
    runtimeId: 'rt-remote-1',
    createdAt: 1_700_000_000_000
  })),
  callRuntimeEnvironment: vi.fn(async () => ({
    id: '1',
    ok: true,
    result: { ok: true },
    _meta: { runtimeId: 'rt-remote-1' }
  })),
  subscribeRuntimeEnvironmentForDocument: vi.fn(async () => ({ subscriptionId: 'sub-1' })),
  handleSettingsSet: vi.fn(async (_store: unknown, _awake: unknown, _event: unknown, args: Record<string, unknown>) => ({
    sanitizedArgs: args,
    before: {},
    result: args
  }))
}))

vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '/tmp/ud' },
  BrowserWindow: { getAllWindows: () => [] },
  ipcMain: {
    handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
      state.ipcHandlers.set(channel, fn)
    },
    on: vi.fn()
  }
}))
vi.mock('../../ui', () => ({
  isTrustedUIRenderer: (sender: { id: number }) => sender.id === 1
}))
vi.mock('../../../window/workspace-space-window', () => ({
  isWorkspaceSpaceWindowRenderer: (sender: { id: number }) => sender.id === 2
}))
vi.mock('../../../window/dashboard-popout-window', () => ({
  isDashboardPopoutRenderer: (sender: { id: number }) => sender.id === 3
}))
vi.mock('../../../window/pip/pip-ipc-trust', () => ({
  isPipMonitorRenderer: () => false
}))
vi.mock('../../../window/quick-chat/quick-chat-ipc-trust', () => ({
  isQuickChatRenderer: () => false
}))
vi.mock('../../../window/desktop-bundle-paths', () => ({
  desktopRendererHtmlPath: (page: string) =>
    process.platform === 'win32' ? `C:\\app\\out\\renderer\\${page}` : `/app/out/renderer/${page}`
}))
vi.mock('../../../../shared/remote-runtime/host-store/runtime-environment-store', () => ({
  resolveEnvironment: state.resolveEnvironment,
  listEnvironments: vi.fn(async () => [])
}))
vi.mock('../requests/runtime-environment-transport-routing', () => ({
  callRuntimeEnvironment: state.callRuntimeEnvironment
}))
vi.mock('./runtime-environment-manual-disconnect', () => ({
  isRuntimeEnvironmentManuallyDisconnected: () => false,
  clearRuntimeEnvironmentManualDisconnect: vi.fn()
}))
vi.mock('../../../persistence/moving-wsl-projects/cutover-recovery/wsl-move-undo-spawn-fence', () => ({
  isHostSpawnFencedForWslMoveUndo: () => false,
  wslMoveUndoSpawnFencedResponse: vi.fn()
}))
vi.mock('../../../runtime/client/navigation/desktop-chat-creation-history', () => ({
  desktopChatCreationHistory: () => ({ recordCreate: vi.fn(), sessionIds: () => [] })
}))
vi.mock('../../../wsl/orcad/wsl-orcad-account-env', () => ({
  withWslOrcadAccountEnv: async (input: { params: unknown }) => ({ ok: true, params: input.params })
}))
vi.mock('../../../wsl/orcad/wsl-orcad-host-environments', () => ({
  observeWslOrcadHostResponse: vi.fn(),
  wslOrcadHostSupports: vi.fn(async () => true)
}))
vi.mock('../subscriptions/runtime-environment-document-subscription', () => ({
  subscribeRuntimeEnvironmentForDocument: state.subscribeRuntimeEnvironmentForDocument
}))
vi.mock('../subscriptions/runtime-environment-binary-payload', () => ({
  registerRuntimeEnvironmentSubscriptionControls: vi.fn()
}))
vi.mock('../../../backend-desktop/electron-document-endpoint', () => ({
  electronDocumentEndpoint: () => ({ webContentsId: 2 })
}))
vi.mock('../../settings/lazy-settings-import-and-app-icon-ipc', () => ({
  registerLazySettingsImportAndAppIconHandlers: vi.fn()
}))
vi.mock('../../settings/settings-set-handler', () => ({
  handleSettingsSet: state.handleSettingsSet
}))

import { registerRuntimeEnvironmentPassiveHandlers } from './runtime-environment-connectivity-handlers'
import { registerRuntimeEnvironmentSubscriptionHandlers } from '../subscriptions/runtime-environment-subscription-handlers'
import { registerSettingsHandlers } from '../../settings/settings'

function makeEvent(opts: {
  id: number
  page: 'index.html' | 'space.html' | 'popout.html'
  type?: 'window' | 'webview'
  subframe?: boolean
}) {
  const filePath =
    process.platform === 'win32'
      ? `C:\\app\\out\\renderer\\${opts.page}`
      : `/app/out/renderer/${opts.page}`
  const url = pathToFileURL(filePath).href
  const mainFrame = { url }
  return {
    sender: {
      id: opts.id,
      isDestroyed: () => false,
      getType: () => opts.type ?? 'window',
      getURL: () => url,
      mainFrame
    },
    senderFrame: opts.subframe ? { url } : mainFrame
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  state.ipcHandlers.clear()
})

describe('Workspace Space companion window IPC permissions (D019/D020)', () => {
  it('allows Pelago Space window to invoke runtimeEnvironments:call and runtimeEnvironments:subscribe while rejecting popouts/subframes/webviews (D019)', async () => {
    registerRuntimeEnvironmentPassiveHandlers(() => '/tmp/ud')
    registerRuntimeEnvironmentSubscriptionHandlers({
      pendingSubscriptions: new Map(),
      remoteRuntimeSubscriptions: new Map()
    } as never)

    const space = makeEvent({ id: 2, page: 'space.html' })
    const popout = makeEvent({ id: 3, page: 'popout.html' })
    const subframe = makeEvent({ id: 2, page: 'space.html', subframe: true })
    const webview = makeEvent({ id: 99, page: 'space.html', type: 'webview' })

    const callHandler = state.ipcHandlers.get('runtimeEnvironments:call')!
    const callRes = await callHandler(space, { selector: 'env-1', method: 'git.status', params: {} })
    expect(callRes).toMatchObject({ ok: true })
    expect(state.callRuntimeEnvironment).toHaveBeenCalledTimes(1)

    const subHandler = state.ipcHandlers.get('runtimeEnvironments:subscribe')!
    const subRes = await subHandler(space, { selector: 'env-1', method: 'git.status' })
    expect(subRes).toEqual({ subscriptionId: 'sub-1' })
    expect(state.subscribeRuntimeEnvironmentForDocument).toHaveBeenCalledTimes(1)

    for (const bad of [popout, subframe, webview]) {
      await expect(
        Promise.resolve().then(() => callHandler(bad, { selector: 'env-1', method: 'git.status' }))
      ).rejects.toThrow(/Unauthorized IPC sender/)
      await expect(
        Promise.resolve().then(() => subHandler(bad, { selector: 'env-1', method: 'git.status' }))
      ).rejects.toThrow(/Unauthorized IPC sender/)
    }
  })

  it('allows Pelago Space window to save delete-worktree preferences via settings:set while rejecting popouts/subframes/webviews (D020)', async () => {
    const store = {
      getSettings: () => ({ skipDeleteWorktreeConfirm: true }),
      onSettingsChanged: () => () => {}
    }
    registerSettingsHandlers(store as never)

    const space = makeEvent({ id: 2, page: 'space.html' })
    const popout = makeEvent({ id: 3, page: 'popout.html' })
    const subframe = makeEvent({ id: 2, page: 'space.html', subframe: true })
    const webview = makeEvent({ id: 99, page: 'space.html', type: 'webview' })

    const setHandler = state.ipcHandlers.get('settings:set')!
    const saved = await setHandler(space, { skipDeleteWorktreeConfirm: true })
    expect(saved).toMatchObject({ skipDeleteWorktreeConfirm: true })
    expect(state.handleSettingsSet).toHaveBeenCalledTimes(1)

    for (const bad of [popout, subframe, webview]) {
      await expect(
        Promise.resolve().then(() => setHandler(bad, { skipDeleteWorktreeConfirm: true }))
      ).rejects.toThrow(/Unauthorized IPC sender/)
    }
  })
})
