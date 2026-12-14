import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LEGACY_WINDOWS_USER_DATA_DIR,
  deriveWindowsAppDataPath,
  ensureWindowsAppDataPath,
  resolveWindowsUserDataDirName,
  type WindowsAppDataPathHost
} from './windows-app-data-path'

const tempRoots: string[] = []

function createHost(overrides: Partial<WindowsAppDataPathHost> = {}): {
  host: WindowsAppDataPathHost
  setPath: ReturnType<typeof vi.fn>
} {
  const setPath = vi.fn()
  const host: WindowsAppDataPathHost = {
    getPath: () => 'C:\\Users\\alice\\AppData\\Roaming',
    setPath,
    getName: () => 'Pelago',
    isPackaged: true,
    commandLine: { hasSwitch: () => false },
    ...overrides
  }
  return { host, setPath }
}

describe('windows-app-data-path', () => {
  afterEach(() => {
    for (const root of tempRoots.splice(0)) {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('pins packaged and Pelago/Orca app names to %APPDATA%\\Orca for zero-data-loss upgrades', () => {
    expect(resolveWindowsUserDataDirName({ getName: () => 'Pelago', isPackaged: true })).toBe(
      LEGACY_WINDOWS_USER_DATA_DIR
    )
    expect(resolveWindowsUserDataDirName({ getName: () => 'Pelago' })).toBe(
      LEGACY_WINDOWS_USER_DATA_DIR
    )
    expect(resolveWindowsUserDataDirName({ getName: () => 'orca' })).toBe(
      LEGACY_WINDOWS_USER_DATA_DIR
    )
    expect(resolveWindowsUserDataDirName({ getName: () => 'CustomProd', isPackaged: true })).toBe(
      LEGACY_WINDOWS_USER_DATA_DIR
    )
    expect(resolveWindowsUserDataDirName({ getName: () => 'Pelago Dev', isPackaged: false })).toBe(
      'Pelago Dev'
    )
  })

  it('sets Windows userData to %APPDATA%\\Orca even when host.getName() is Pelago', () => {
    const { host, setPath } = createHost({ getName: () => 'Pelago', isPackaged: true })

    ensureWindowsAppDataPath(host, {}, 'win32')

    expect(setPath).toHaveBeenCalledWith('userData', 'C:\\Users\\alice\\AppData\\Roaming\\Orca')
  })

  it('preserves explicit --user-data-dir and skips non-Windows platforms', () => {
    const explicit = createHost({
      commandLine: { hasSwitch: (name) => name === 'user-data-dir' }
    })
    ensureWindowsAppDataPath(explicit.host, {}, 'win32')
    expect(explicit.setPath).not.toHaveBeenCalled()

    const nonWin = createHost()
    ensureWindowsAppDataPath(nonWin.host, {}, 'darwin')
    expect(nonWin.setPath).not.toHaveBeenCalled()
  })

  it('derives roaming AppData from env fallback and surfaces Pelago branding on missing env', () => {
    const root = mkdtempSync(join(tmpdir(), 'pelago-appdata-'))
    tempRoots.push(root)
    const fallbackAppData = win32.join(root, 'Roaming')
    const { host, setPath } = createHost({
      getPath: () => {
        throw new Error('missing native folder')
      }
    })

    ensureWindowsAppDataPath(host, { APPDATA: fallbackAppData }, 'win32')

    expect(setPath).toHaveBeenNthCalledWith(1, 'appData', fallbackAppData)
    expect(setPath).toHaveBeenNthCalledWith(2, 'userData', win32.join(fallbackAppData, 'Orca'))

    expect(deriveWindowsAppDataPath({ USERPROFILE: 'C:\\Users\\alice' })).toBe(
      'C:\\Users\\alice\\AppData\\Roaming'
    )
    expect(() => deriveWindowsAppDataPath({})).toThrow(/Pelago could not find/)
  })
})
