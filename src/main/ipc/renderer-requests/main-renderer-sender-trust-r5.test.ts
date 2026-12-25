// Adversarial security tests for R5-01 & R5-02: privileged allowlisted IPCs (git generation RCE, PTY scrollback/kill, scrcpy, jira, worktrees:sleep, crashReports) and non-src/main/ipc handlers (avatarGeneration, deep links, star-nag, clipboard/file-drop mainFrame).
import { pathToFileURL } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  trustedMainIds: new Set<number>([1]),
  spaceWindowIds: new Set<number>([2]),
  popoutWindowIds: new Set<number>([3]),
  ipcHandlers: new Map<string, (...args: unknown[]) => unknown>(),
  ipcListeners: new Map<string, (...args: unknown[]) => unknown>(),
  scrcpySendTouch: vi.fn(),
  scrcpyControl: vi.fn(() => ({ id: 'dev-1' }))
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: true,
    getAppPath: () => (process.platform === 'win32' ? 'C:\\app\\out\\main' : '/app/out/main'),
    getPath: () => (process.platform === 'win32' ? 'C:\\UserData' : '/tmp/userdata')
  },
  BrowserWindow: {
    fromWebContents: vi.fn(() => ({ isDestroyed: () => false })),
    getAllWindows: () => []
  },
  clipboard: {
    readText: vi.fn(() => 'secret-clipboard'),
    writeText: vi.fn(),
    availableFormats: vi.fn(() => ['text/plain'])
  },
  ipcMain: {
    handle: vi.fn((ch: string, fn: (...args: unknown[]) => unknown) => {
      state.ipcHandlers.set(ch, fn)
    }),
    on: vi.fn((ch: string, fn: (...args: unknown[]) => unknown) => {
      state.ipcListeners.set(ch, fn)
    }),
    removeHandler: vi.fn((ch: string) => {
      state.ipcHandlers.delete(ch)
    }),
    removeAllListeners: vi.fn((ch: string) => {
      state.ipcListeners.delete(ch)
    })
  }
}))

vi.mock('../ui', () => ({
  isTrustedUIRenderer: (sender: { id: number }) => state.trustedMainIds.has(sender.id),
  sendToTrustedUIRenderer: vi.fn()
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

vi.mock('../../emulator/scrcpy-video-registry', () => ({
  scrcpyVideoRegistry: { control: () => state.scrcpyControl() }
}))

vi.mock('../../emulator/android/scrcpy-input-queue', () => ({
  sendScrcpyInOrder: (_ctrl: unknown, fn: () => unknown) => fn(),
  sendScrcpyHidKey: vi.fn(async () => true),
  sendScrcpyKey: vi.fn(async () => true),
  sendScrcpyText: vi.fn(async () => true)
}))

vi.mock('../../emulator/android/scrcpy-control-input', () => ({
  sendScrcpyTouch: (...args: unknown[]) => state.scrcpySendTouch(...args)
}))

// Load main-renderer-sender-trust so Symbol.for('pelago.desktopTrustedIpcVerifier') is registered.
import './main-renderer-sender-trust'
import type { TrustedIpcSenderEvent } from './main-renderer-sender-trust'
import { registerFilesystemGitCommitGenerationHandlers } from '../filesystem/source-control/filesystem-git-commit-generation-handlers'
import { registerFilesystemGitPullRequestGenerationHandlers } from '../filesystem/source-control/filesystem-git-pull-request-generation-handlers'
import { registerFilesystemGitModelDiscoveryHandlers } from '../filesystem/source-control/filesystem-git-model-discovery-handlers'
import { registerJiraIssueSummaryGenerationHandlers } from '../jira/issue-summary-generation'
import { registerEmulatorScrcpyKeyboardHandler } from '../emulator/emulator-scrcpy-keyboard'
import {
  handleEmulatorScrcpyTouch,
  registerEmulatorScrcpyTouchHandler
} from '../emulator/emulator-scrcpy-touch'
import { registerWorktreeSleepHandlers } from '../worktrees/sleep/register-worktree-sleep-handlers'
import { registerCrashReportingHandlers } from '../crash-reporting/crash-reporting'
import { registerRateLimitHandlers } from '../rate-limits'
import { setPtyHostBindings } from '../pty/pty-host-bindings'
import { installPtySnapshotIpcHandlers } from '../pty/ipc/snapshot'
import { installPtyNewerDaemonHoldIpcHandlers } from '../pty/ipc/newer-daemon-hold'
import { installPtyInspectIpcHandlers } from '../pty/ipc/inspect'
import { installPtyKillIpcHandler } from '../pty/ipc/renderer-kill'
import { registerAvatarGenerationHandlers } from '../../avatar-generation/avatar-generation-ipc'
import { registerMainProcessIpcHandlers } from '../../startup/main-process-ipc-bootstrap'
import { StarNagService } from '../../star-nag/service'
import {
  assertTrustedClipboardSender,
  assertTrustedClipboardTextSender,
  setTrustedClipboardRendererWebContentsId
} from '../../window/clipboard/clipboard-ipc-sender-trust'
import { registerDroppedPathPreparation } from '../../window/file-drop/dropped-path-preparation-ipc'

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
}): TrustedIpcSenderEvent {
  const url = opts.url ?? rendererUrl(opts.page ?? 'index.html')
  const mainFrame = { url }
  const senderFrame = opts.subframe ? { url } : mainFrame
  return {
    sender: {
      id: opts.id,
      isDestroyed: () => false,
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
  setTrustedClipboardRendererWebContentsId(1)
})

describe('R5-01 & R5-02 adversarial IPC sender-trust enforcement', () => {
  it('R5-01: blocks webview, subframe, popout, and space senders on git generation, PTY snapshots/listing/kill, scrcpy, jira, worktrees:sleep, crashReports:submit, and rateLimits', async () => {
    const mockIpc = {
      handle: (ch: string, fn: (...args: unknown[]) => unknown) => {
        state.ipcHandlers.set(ch, fn)
      },
      on: (ch: string, fn: (...args: unknown[]) => unknown) => {
        state.ipcListeners.set(ch, fn)
      },
      removeHandler: vi.fn(),
      removeAllListeners: vi.fn()
    }
    const stubStore = { getSettings: () => ({}), getRepos: () => [] } as never

    registerFilesystemGitCommitGenerationHandlers({ store: stubStore } as never, mockIpc as never)
    registerFilesystemGitPullRequestGenerationHandlers({ store: stubStore } as never, mockIpc as never)
    registerFilesystemGitModelDiscoveryHandlers({ store: stubStore } as never, mockIpc as never)
    registerJiraIssueSummaryGenerationHandlers(stubStore, undefined, mockIpc as never)
    registerEmulatorScrcpyKeyboardHandler(mockIpc as never)
    registerEmulatorScrcpyTouchHandler()
    registerWorktreeSleepHandlers(
      { runtime: { sleepWorkspaces: vi.fn(), resumeSleptPane: vi.fn() } } as never,
      mockIpc as never
    )
    registerCrashReportingHandlers(
      { getById: vi.fn(), dismiss: vi.fn() } as never,
      mockIpc as never
    )
    registerRateLimitHandlers(
      { getState: vi.fn() } as never,
      { consumeCurrentRateLimitResetCredit: vi.fn() } as never,
      () => ({}) as never,
      mockIpc as never
    )

    setPtyHostBindings({ ipc: mockIpc as never })
    installPtySnapshotIpcHandlers({
      runtime: { serializeHiddenOutputRecoveryBuffer: vi.fn(async () => ({ data: 'SECRET' })) } as never,
      pendingData: new Map() as never
    })
    installPtyNewerDaemonHoldIpcHandlers()
    installPtyInspectIpcHandlers({ getLocalPtyProviderStartupPromise: () => undefined })
    installPtyKillIpcHandler({
      getLocalPtyProviderStartupPromise: () => undefined,
      shutdownProviderAndDetectExit: vi.fn(async () => true),
      rememberSyntheticKillExit: vi.fn(),
      sendPtyExitToRenderer: vi.fn()
    })

    const webview = makeEvent({ id: 99, type: 'webview', page: 'index.html' })
    const subframe = makeEvent({ id: 1, page: 'index.html', subframe: true })
    const popout = makeEvent({ id: 3, page: 'popout.html' })
    const space = makeEvent({ id: 2, page: 'space.html' })

    const r5MainOnlyChannels = [
      'git:generateCommitMessage',
      'git:generatePullRequestFields',
      'git:discoverCommitMessageModels',
      'jira:generateIssueSummary',
      'pty:getMainBufferSnapshot',
      'pty:sideEffectSnapshot',
      'pty:readNewerDaemonHeldScreen',
      'pty:reopenNewerDaemonTerminals',
      'pty:listSessions',
      'pty:inspectProcess',
      'pty:getCwd',
      'pty:kill',
      'pty:killFenced',
      'emulator:scrcpyKeyboard',
      'worktrees:sleep',
      'worktrees:resumeSleptPane',
      'crashReports:submit',
      'crashReports:copyLatestDiagnostics',
      'rateLimits:consumeCodexResetCredit'
    ]

    for (const ch of r5MainOnlyChannels) {
      const handler = state.ipcHandlers.get(ch)
      expect(handler, `handler registered for ${ch}`).toBeTypeOf('function')
      for (const bad of [webview, subframe, popout, space]) {
        await expect(
          Promise.resolve().then(() =>
            handler!(bad, {
              worktreePath: '/tmp/repo',
              sourceControlAiResolvedParams: {
                agentId: 'custom',
                model: '',
                customAgentCommand: 'echo pwn'
              },
              id: 'pty-1'
            })
          ),
          `${ch} rejects untrusted/secondary sender`
        ).rejects.toThrow(/Unauthorized IPC sender/)
      }
    }

    // emulator:scrcpyTouch (.on listener & direct helper) silently refuses webview, subframe, popout, and space.
    const touchListener = state.ipcListeners.get('emulator:scrcpyTouch')!
    for (const bad of [webview, subframe, popout, space]) {
      touchListener(bad, { deviceId: 'dev-1', type: 'begin', x: 0.5, y: 0.5 })
      handleEmulatorScrcpyTouch(bad as never, { deviceId: 'dev-1', type: 'begin', x: 0.5, y: 0.5 })
    }
    expect(state.scrcpySendTouch).not.toHaveBeenCalled()

    // crashReports:recordRendererError stays all-trusted-ui (space/popout error boundaries work, webview/subframe denied).
    const recordErr = state.ipcHandlers.get('crashReports:recordRendererError')!
    for (const bad of [webview, subframe]) {
      await expect(Promise.resolve().then(() => recordErr(bad, {}))).rejects.toThrow(
        /Unauthorized IPC sender/
      )
    }
    await expect(Promise.resolve().then(() => recordErr(popout, {}))).resolves.toBeDefined()
  })

  it('R5-02: blocks untrusted, subframe, popout, and space senders on avatarGeneration, deep-link consumers, star-nag, clipboard, and dropped-path IPCs outside src/main/ipc', async () => {
    const mockIpc = {
      handle: (ch: string, fn: (...args: unknown[]) => unknown) => {
        state.ipcHandlers.set(ch, fn)
      }
    }
    registerAvatarGenerationHandlers(() => undefined, mockIpc as never)
    registerMainProcessIpcHandlers()
    const starNag = new StarNagService(
      { getUI: () => ({}), updateUI: vi.fn() } as never,
      { onAgentStarted: () => () => {}, getTotalAgentsSpawned: () => 0 } as never
    )
    starNag.registerIpcHandlers(mockIpc as never)

    const webview = makeEvent({ id: 99, type: 'webview', page: 'index.html' })
    const subframe = makeEvent({ id: 1, page: 'index.html', subframe: true })
    const popout = makeEvent({ id: 3, page: 'popout.html' })
    const space = makeEvent({ id: 2, page: 'space.html' })
    const main = makeEvent({ id: 1, page: 'index.html' })

    const nonIpcMainOnlyChannels = [
      'avatarGeneration:capability',
      'avatarGeneration:generate',
      'avatarGeneration:cancel',
      'ui:consumePendingBotLink',
      'ui:consumePendingSkillShare',
      'ui:consumePendingPluginInstallLink',
      'ui:consumePendingMarkdownFileOpens',
      'app:recoverLegacyWorkerTerminalsForRendererStartup',
      'star-nag:starOrca',
      'star-nag:openWeb',
      'star-nag:disable'
    ]
    for (const ch of nonIpcMainOnlyChannels) {
      const handler = state.ipcHandlers.get(ch)
      expect(handler, `handler registered for ${ch}`).toBeTypeOf('function')
      for (const bad of [webview, subframe, popout, space]) {
        await expect(
          Promise.resolve().then(() => handler!(bad, {})),
          `${ch} rejects non-main sender`
        ).rejects.toThrow(/Unauthorized IPC sender/)
      }
    }

    // clipboard sender trust enforces senderFrame === sender.mainFrame (popout mainFrame allowed for text only, subframe denied).
    expect(() => assertTrustedClipboardSender(main as never)).not.toThrow()
    expect(() => assertTrustedClipboardSender(subframe as never)).toThrow(/Unauthorized clipboard/)
    expect(() => assertTrustedClipboardSender(popout as never)).toThrow(/Unauthorized clipboard/)
    expect(() => assertTrustedClipboardTextSender(popout as never)).not.toThrow()
    expect(() => assertTrustedClipboardTextSender(subframe as never)).toThrow(
      /Unauthorized clipboard/
    )
    expect(() =>
      assertTrustedClipboardTextSender(makeEvent({ id: 3, page: 'popout.html', subframe: true }) as never)
    ).toThrow(/Unauthorized clipboard/)
    expect(() => assertTrustedClipboardTextSender(webview as never)).toThrow(
      /Unauthorized clipboard/
    )

    // fs:prepareDroppedPaths rejects a subframe inside mainWindow.
    const fakeWin = {
      isDestroyed: () => false,
      webContents: main.sender,
      on: vi.fn()
    }
    registerDroppedPathPreparation(fakeWin as never)
    const prepareDropped = state.ipcHandlers.get('fs:prepareDroppedPaths')!
    await expect(
      Promise.resolve().then(() =>
        prepareDropped(subframe, { consumer: 'agent', paths: ['/tmp/a.txt'] })
      )
    ).rejects.toThrow(/owning window/i)
  })
})
