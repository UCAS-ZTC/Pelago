import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electronMocks = vi.hoisted(() => ({
  hasSwitch: vi.fn((_name: string) => false),
  getPath: vi.fn((name: string) => (name === 'appData' ? '/mock/appData' : '/mock/userData')),
  setPath: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: electronMocks.getPath,
    setPath: electronMocks.setPath,
    commandLine: {
      hasSwitch: electronMocks.hasSwitch,
      getSwitchValue: () => '',
      appendSwitch: vi.fn()
    }
  }
}))

import { configureDevUserDataPath } from './configure-process'

const originalArgv = [...process.argv]
const originalDevOverride = process.env.ORCA_DEV_USER_DATA_PATH
const originalE2eDir = process.env.ORCA_E2E_USER_DATA_DIR

beforeEach(() => {
  vi.clearAllMocks()
  electronMocks.hasSwitch.mockReturnValue(false)
  process.argv = ['electron', '.']
  delete process.env.ORCA_DEV_USER_DATA_PATH
  delete process.env.ORCA_E2E_USER_DATA_DIR
})

afterEach(() => {
  process.argv = [...originalArgv]
  if (originalDevOverride === undefined) {
    delete process.env.ORCA_DEV_USER_DATA_PATH
  } else {
    process.env.ORCA_DEV_USER_DATA_PATH = originalDevOverride
  }
  if (originalE2eDir === undefined) {
    delete process.env.ORCA_E2E_USER_DATA_DIR
  } else {
    process.env.ORCA_E2E_USER_DATA_DIR = originalE2eDir
  }
})

describe('configureDevUserDataPath [C-06] --user-data-dir preservation', () => {
  it('preserves userData when --user-data-dir switch is reported by Electron commandLine', () => {
    electronMocks.hasSwitch.mockImplementation((name) => name === 'user-data-dir')
    configureDevUserDataPath(true)
    expect(electronMocks.setPath).not.toHaveBeenCalled()
  })

  it('preserves userData when --user-data-dir=path is passed on process.argv', () => {
    process.argv = ['electron', '.', '--user-data-dir=/tmp/isolated-qa-profile']
    configureDevUserDataPath(true)
    expect(electronMocks.setPath).not.toHaveBeenCalled()
  })

  it('preserves userData when --user-data-dir path is passed as two argv tokens', () => {
    process.argv = ['electron', '.', '--user-data-dir', '/tmp/isolated-qa-profile']
    configureDevUserDataPath(true)
    expect(electronMocks.setPath).not.toHaveBeenCalled()
  })

  it('still uses ORCA_DEV_USER_DATA_PATH or orca-dev fallback when --user-data-dir is absent', () => {
    configureDevUserDataPath(true)
    expect(electronMocks.setPath).toHaveBeenCalledWith('userData', join('/mock/appData', 'orca-dev'))

    electronMocks.setPath.mockClear()
    process.env.ORCA_DEV_USER_DATA_PATH = '/tmp/worktree-dev-profile'
    configureDevUserDataPath(true)
    expect(electronMocks.setPath).toHaveBeenCalledWith('userData', '/tmp/worktree-dev-profile')
  })
})
