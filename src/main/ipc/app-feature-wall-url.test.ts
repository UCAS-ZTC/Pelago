import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  isPackaged: true,
  appPath: '',
  handlers: new Map<string, (...args: unknown[]) => unknown>()
}))

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return state.isPackaged
    },
    getAppPath: () => state.appPath
  },
  BrowserWindow: { fromWebContents: () => null },
  dialog: { showOpenDialog: vi.fn() },
  ipcMain: {
    on: vi.fn(),
    removeAllListeners: vi.fn(),
    removeHandler: vi.fn(),
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => {
      state.handlers.set(channel, fn)
    }
  }
}))
vi.mock('./keyboard/macos-symbolic-hotkeys-probe', () => ({
  registerMacSymbolicHotkeysProbeHandler: vi.fn()
}))
vi.mock('./renderer-shutdown-checkpoint', () => ({
  registerRendererShutdownCheckpointHandler: vi.fn()
}))
vi.mock('./keyboard/macos-keyboard-layout-change-notifications', () => ({
  registerMacKeyboardLayoutChangeNotifications: vi.fn()
}))

import { registerAppHandlers } from './app'

describe('app:getFeatureWallAssetBaseUrl slim-build directory check', () => {
  let tempDir = ''
  const origResourcesPath = process.resourcesPath

  beforeEach(async () => {
    state.handlers.clear()
    tempDir = await mkdtemp(join(tmpdir(), 'pelago-feature-wall-'))
    state.isPackaged = true
    state.appPath = tempDir
    Object.defineProperty(process, 'resourcesPath', {
      value: tempDir,
      configurable: true
    })
  })

  afterEach(async () => {
    Object.defineProperty(process, 'resourcesPath', {
      value: origResourcesPath,
      configurable: true
    })
    await rm(tempDir, { recursive: true, force: true })
  })

  it('returns null when packaged onboarding/feature-wall directory is absent and returns file:// URL when present', async () => {
    registerAppHandlers({ getSettings: () => ({}) } as never, {
      rendererCheckpoint: {} as never
    })
    const handler = state.handlers.get('app:getFeatureWallAssetBaseUrl')!

    // Slim packaged build: directory absent -> null (never a broken file:// URL)
    expect(await handler()).toBeNull()

    // Full packaged build: directory present -> file:// URL ending with /
    await mkdir(join(tempDir, 'onboarding', 'feature-wall'), { recursive: true })
    const url = await handler()
    expect(typeof url).toBe('string')
    expect(String(url).startsWith('file://')).toBe(true)
    expect(String(url).endsWith('/')).toBe(true)
  })
})
