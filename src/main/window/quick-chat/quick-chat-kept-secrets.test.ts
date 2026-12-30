// Main-process IPC tests for Quick Chat least-privilege kept-secrets channels.
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QUICK_CHAT_CHANNELS } from '../../../shared/window-surfaces/quick-chat-types'
import { clearQuickChatWebContentsId, setQuickChatWebContentsId } from './quick-chat-ipc-trust'

const mocks = vi.hoisted(() => ({
  ipcHandlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  listEntries: vi.fn(),
  keepSecrets: vi.fn(),
  dropKeptSecrets: vi.fn()
}))

vi.mock('electron', () => ({
  app: { isPackaged: true, isReady: () => true, getPath: () => '/tmp' },
  BrowserWindow: { getAllWindows: () => [], fromWebContents: () => null },
  ipcMain: {
    handle: vi.fn((ch: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
      mocks.ipcHandlers.set(ch, fn)
    }),
    on: vi.fn(),
    removeHandler: vi.fn()
  }
}))

vi.mock('../desktop-bundle-paths', () => ({
  desktopPreloadPath: () => '/app/out/preload/index.js',
  desktopRendererHtmlPath: (page: string) =>
    process.platform === 'win32' ? `C:\\app\\out\\renderer\\${page}` : `/app/out/renderer/${page}`
}))
vi.mock('../workspace-space-window', () => ({ isWorkspaceSpaceWindowRenderer: () => false }))
vi.mock('../dashboard-popout-window', () => ({ isDashboardPopoutRenderer: () => false }))
vi.mock('../../ipc/ui', () => ({ isTrustedUIRenderer: () => false }))
vi.mock('../../bots/pelago-vault/pelago-credential-vault-store', () => ({
  PelagoCredentialVaultError: class extends Error {},
  getHostPelagoCredentialVaultStore: () => ({
    listEntries: mocks.listEntries,
    keepSecrets: mocks.keepSecrets,
    dropKeptSecrets: mocks.dropKeptSecrets
  })
}))

import { ipcMain } from 'electron'
import { createTrustedIpcRegistrar } from '../../ipc/renderer-requests/main-renderer-sender-trust'
import { registerQuickChatKeptSecretsHandlers } from './quick-chat-kept-secrets-ipc'

const WORD = ['Tr1al', 'Only', '9931'].join('-')
const qcUrl = `${pathToFileURL(process.platform === 'win32' ? 'C:\\app\\out\\renderer\\popout.html' : '/app/out/renderer/popout.html').href}?surface=quick-chat`

function makeQcEvent(frameUrl = qcUrl, id = 501) {
  const mainFrame = { url: qcUrl }
  return {
    sender: { id, isDestroyed: () => false, getType: () => 'window', getURL: () => qcUrl, mainFrame },
    senderFrame: frameUrl === qcUrl ? mainFrame : { url: frameUrl }
  }
}

describe('quickChat kept-secrets IPC handlers', () => {
  beforeEach(() => {
    mocks.ipcHandlers.clear()
    vi.clearAllMocks()
    setQuickChatWebContentsId(501)
    registerQuickChatKeptSecretsHandlers(createTrustedIpcRegistrar(ipcMain))
  })

  afterEach(() => {
    clearQuickChatWebContentsId(501)
  })

  it('rejects untrusted senders and subframes on keepSecrets and dropKeptSecrets', async () => {
    const spoofed = makeQcEvent('https://evil.example', 501)
    const otherWindow = makeQcEvent(qcUrl, 999)
    for (const ch of [QUICK_CHAT_CHANNELS.keepSecrets, QUICK_CHAT_CHANNELS.dropKeptSecrets]) {
      const handler = mocks.ipcHandlers.get(ch)!
      await expect(handler(spoofed, {})).rejects.toThrow(/Unauthorized IPC sender/)
      await expect(handler(otherWindow, {})).rejects.toThrow(/Unauthorized IPC sender/)
    }
  })

  it('returns available=false when OS keychain is unavailable and keeps/drops when available', async () => {
    const qcEvent = makeQcEvent()
    const keepHandler = mocks.ipcHandlers.get(QUICK_CHAT_CHANNELS.keepSecrets)!
    const dropHandler = mocks.ipcHandlers.get(QUICK_CHAT_CHANNELS.dropKeptSecrets)!

    mocks.listEntries.mockResolvedValueOnce({ available: false, protection: null, entries: [] })
    await expect(
      keepHandler(qcEvent, { secrets: [{ kind: 'password', value: WORD }], hosts: ['203.0.113.7'] })
    ).resolves.toEqual({ available: false, refs: [] })
    expect(mocks.keepSecrets).not.toHaveBeenCalled()

    mocks.listEntries.mockResolvedValueOnce({
      available: true,
      protection: { kind: 'os-keychain' },
      entries: []
    })
    mocks.keepSecrets.mockResolvedValueOnce(['k0abcdef'])
    await expect(
      keepHandler(qcEvent, { secrets: [{ kind: 'password', value: WORD }], hosts: ['203.0.113.7'] })
    ).resolves.toEqual({ available: true, refs: ['k0abcdef'] })

    mocks.dropKeptSecrets.mockResolvedValueOnce(1)
    await expect(dropHandler(qcEvent, { refs: ['k0abcdef'] })).resolves.toEqual({ dropped: 1 })
  })
})
