import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PLUGIN_APP_THEME_TOKENS } from '../../../shared/plugins/artifacts/plugin-theme-artifact'
import {
  isAppliedPluginAppThemeSnapshotUpdate,
  isAppliedPluginThemeSnapshot,
  MAX_APPLIED_PLUGIN_THEME_SNAPSHOT_STRING_LENGTH
} from '../../../shared/plugins/appearance/applied-plugin-theme-snapshot'

const ipcState = vi.hoisted(() => ({
  onListeners: new Map<string, (event: unknown, ...args: unknown[]) => void>(),
  handleListeners: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  trustedSender: null as unknown,
  popoutWin: null as {
    isDestroyed: () => boolean
    webContents: { id: number; mainFrame: object; isDestroyed: () => boolean; send: ReturnType<typeof vi.fn> }
  } | null,
  spaceWin: null as {
    isDestroyed: () => boolean
    webContents: { id: number; mainFrame: object; isDestroyed: () => boolean; send: ReturnType<typeof vi.fn> }
  } | null
}))

vi.mock('electron', () => ({
  ipcMain: {
    removeAllListeners: (channel: string) => {
      ipcState.onListeners.delete(channel)
    },
    on: (channel: string, listener: (event: unknown, ...args: unknown[]) => void) => {
      ipcState.onListeners.set(channel, listener)
    },
    removeHandler: (channel: string) => {
      ipcState.handleListeners.delete(channel)
    },
    handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => {
      ipcState.handleListeners.set(channel, listener)
    }
  }
}))

vi.mock('../ui', () => ({
  isTrustedUIRenderer: (sender: unknown) => sender === ipcState.trustedSender
}))

vi.mock('../../window/dashboard-popout-window', () => ({
  getDashboardPopoutWindow: () => ipcState.popoutWin,
  isDashboardPopoutRenderer: (sender: unknown) =>
    ipcState.popoutWin !== null && sender === ipcState.popoutWin.webContents
}))

vi.mock('../../window/workspace-space-window', () => ({
  getWorkspaceSpaceWindow: () => ipcState.spaceWin,
  isWorkspaceSpaceWindowRenderer: (sender: unknown) =>
    ipcState.spaceWin !== null && sender === ipcState.spaceWin.webContents
}))

import {
  getAppliedPluginAppThemeSnapshot,
  PLUGIN_APPLIED_THEME_CHANGED_CHANNEL,
  PLUGIN_GET_APPLIED_THEME_SNAPSHOT_SYNC_CHANNEL,
  PLUGIN_SET_APPLIED_THEME_SNAPSHOT_CHANNEL,
  registerPluginAppliedThemeSnapshotHandlers,
  resetAppliedPluginAppThemeSnapshotForTesting
} from './plugin-applied-theme-snapshot-ipc'

function makeWindow(id: number) {
  const mainFrame = { id: `main-frame-${id}` }
  return {
    isDestroyed: () => false,
    webContents: {
      id,
      mainFrame,
      isDestroyed: () => false,
      send: vi.fn()
    }
  }
}

const VALID_SNAPSHOT = {
  id: 'plugin:acme.theme/midnight',
  revision: 'rev-1',
  base: 'dark' as const,
  tokens: {
    '--background': '#101018',
    '--foreground': '#f0f0f8'
  }
}

beforeEach(() => {
  ipcState.onListeners.clear()
  ipcState.handleListeners.clear()
  ipcState.trustedSender = null
  ipcState.popoutWin = null
  ipcState.spaceWin = null
  resetAppliedPluginAppThemeSnapshotForTesting()
})

describe('applied-plugin-theme-snapshot validation bounds', () => {
  it('accepts valid allowlisted public tokens and rejects unknown keys or oversized strings', () => {
    expect(isAppliedPluginThemeSnapshot(VALID_SNAPSHOT)).toBe(true)
    expect(
      isAppliedPluginAppThemeSnapshotUpdate({ slot: 'dark', snapshot: VALID_SNAPSHOT })
    ).toBe(true)
    expect(isAppliedPluginAppThemeSnapshotUpdate({ slot: 'light', snapshot: null })).toBe(true)

    expect(
      isAppliedPluginThemeSnapshot({
        ...VALID_SNAPSHOT,
        tokens: { '--not-a-public-token': '#111111' }
      })
    ).toBe(false)
    expect(
      isAppliedPluginThemeSnapshot({
        ...VALID_SNAPSHOT,
        id: ''
      })
    ).toBe(false)
    expect(
      isAppliedPluginThemeSnapshot({
        ...VALID_SNAPSHOT,
        id: 'x'.repeat(MAX_APPLIED_PLUGIN_THEME_SNAPSHOT_STRING_LENGTH + 1)
      })
    ).toBe(false)
    expect(
      isAppliedPluginThemeSnapshot({
        ...VALID_SNAPSHOT,
        revision: 'r'.repeat(MAX_APPLIED_PLUGIN_THEME_SNAPSHOT_STRING_LENGTH + 1)
      })
    ).toBe(false)
    expect(
      isAppliedPluginThemeSnapshot({
        ...VALID_SNAPSHOT,
        tokens: {
          '--background': 'v'.repeat(MAX_APPLIED_PLUGIN_THEME_SNAPSHOT_STRING_LENGTH + 1)
        }
      })
    ).toBe(false)
    expect(PLUGIN_APP_THEME_TOKENS.length).toBeGreaterThan(10)
  })
})

describe('registerPluginAppliedThemeSnapshotHandlers security and broadcast scope', () => {
  it('enforces main-frame trusted sender on set and broadcasts only to popout & space windows', () => {
    const mainWin = makeWindow(1)
    const popoutWin = makeWindow(2)
    const spaceWin = makeWindow(3)
    const untrustedWin = makeWindow(4)
    ipcState.trustedSender = mainWin.webContents
    ipcState.popoutWin = popoutWin
    ipcState.spaceWin = spaceWin

    registerPluginAppliedThemeSnapshotHandlers()
    const handleSet = ipcState.handleListeners.get(PLUGIN_SET_APPLIED_THEME_SNAPSHOT_CHANNEL)!
    const handleGetSync = ipcState.onListeners.get(PLUGIN_GET_APPLIED_THEME_SNAPSHOT_SYNC_CHANNEL)!

    // Untrusted window or subframe cannot write snapshots.
    handleSet(
      { sender: untrustedWin.webContents, senderFrame: untrustedWin.webContents.mainFrame },
      { slot: 'dark', snapshot: VALID_SNAPSHOT }
    )
    handleSet(
      { sender: mainWin.webContents, senderFrame: { id: 'subframe' } },
      { slot: 'dark', snapshot: VALID_SNAPSHOT }
    )
    expect(getAppliedPluginAppThemeSnapshot()).toEqual({})
    expect(popoutWin.webContents.send).not.toHaveBeenCalled()

    // Explicit null on first write records slot ownership and broadcasts to companion windows.
    handleSet(
      { sender: mainWin.webContents, senderFrame: mainWin.webContents.mainFrame },
      { slot: 'dark', snapshot: null }
    )
    expect(Object.hasOwn(getAppliedPluginAppThemeSnapshot(), 'dark')).toBe(true)
    expect(getAppliedPluginAppThemeSnapshot().dark).toBeNull()
    expect(popoutWin.webContents.send).toHaveBeenCalledWith(PLUGIN_APPLIED_THEME_CHANGED_CHANNEL, {
      dark: null
    })
    expect(spaceWin.webContents.send).toHaveBeenCalledWith(PLUGIN_APPLIED_THEME_CHANGED_CHANNEL, {
      dark: null
    })
    expect(mainWin.webContents.send).not.toHaveBeenCalled()
    expect(untrustedWin.webContents.send).not.toHaveBeenCalled()

    // Trusted main UI mainFrame writes a valid snapshot; companion windows receive it.
    handleSet(
      { sender: mainWin.webContents, senderFrame: mainWin.webContents.mainFrame },
      { slot: 'dark', snapshot: VALID_SNAPSHOT }
    )
    expect(getAppliedPluginAppThemeSnapshot()).toEqual({ dark: VALID_SNAPSHOT })
    expect(popoutWin.webContents.send).toHaveBeenLastCalledWith(
      PLUGIN_APPLIED_THEME_CHANGED_CHANNEL,
      { dark: VALID_SNAPSHOT }
    )

    // Allowed readers (main, popout, space mainFrame) read the snapshot; untrusted / subframe get {}.
    for (const reader of [mainWin, popoutWin, spaceWin]) {
      const event = {
        sender: reader.webContents,
        senderFrame: reader.webContents.mainFrame,
        returnValue: undefined as unknown
      }
      handleGetSync(event)
      expect(event.returnValue).toEqual({ dark: VALID_SNAPSHOT })
    }
    for (const blocked of [
      { sender: untrustedWin.webContents, senderFrame: untrustedWin.webContents.mainFrame },
      { sender: popoutWin.webContents, senderFrame: { id: 'iframe-child' } },
      { sender: spaceWin.webContents, senderFrame: null }
    ]) {
      const event = { ...blocked, returnValue: undefined as unknown }
      handleGetSync(event)
      expect(event.returnValue).toEqual({})
    }
  })
})
