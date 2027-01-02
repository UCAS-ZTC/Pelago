import { describe, expect, it, vi } from 'vitest'
import {
  applyReadyAppIdentity,
  getDevInstanceIdentity,
  shouldApplyPreReadyAppName,
  type ReadyAppIdentityHost
} from './dev-instance-identity'

describe('dev-instance-identity', () => {
  it('returns Pelago production identity while preserving in-place upgrade AppUserModelId', () => {
    const identity = getDevInstanceIdentity(false, {})

    expect(identity.name).toBe('Pelago')
    expect(identity.appName).toBe('Pelago')
    expect(identity.appUserModelId).toBe('com.ucasztc.pelago')
    expect(identity.isDev).toBe(false)
    expect(shouldApplyPreReadyAppName(identity)).toBe(false)
  })

  it('returns Pelago Dev identity in development and allows pre-ready rename only in dev', () => {
    const identity = getDevInstanceIdentity(true, {
      ORCA_DEV_BRANCH: 'feat/pelago',
      ORCA_DEV_REPO_ROOT: '/tmp/pelago-repo'
    })

    expect(identity.name).toBe('Pelago: feat/pelago')
    expect(identity.appName).toBe('Pelago Dev')
    expect(identity.appUserModelId).toMatch(/^com\.ucasztc\.pelago\.dev\.[0-9a-f]{10}$/)
    expect(identity.isDev).toBe(true)
    expect(shouldApplyPreReadyAppName(identity)).toBe(true)
  })

  it('keeps canonical userData pinned on Windows when post-ready setName shifts userData', () => {
    let currentUserData = 'C:\\Users\\alice\\AppData\\Roaming\\Orca'
    const setPath = vi.fn((_name: 'userData', value: string) => {
      currentUserData = value
    })
    const setName = vi.fn((nextName: string) => {
      // Simulate Electron recomputing userData from the new app name.
      currentUserData = `C:\\Users\\alice\\AppData\\Roaming\\${nextName}`
    })
    const setAppUserModelId = vi.fn()
    const host: ReadyAppIdentityHost = {
      isPackaged: true,
      getPath: () => currentUserData,
      setPath,
      setName,
      setAppUserModelId
    }

    const identity = getDevInstanceIdentity(false, {})
    const canonicalUserDataPath = 'C:\\Users\\alice\\AppData\\Roaming\\Orca'
    applyReadyAppIdentity(host, identity, canonicalUserDataPath, { platform: 'win32' })

    expect(setAppUserModelId).toHaveBeenCalledWith('com.ucasztc.pelago')
    expect(setName).toHaveBeenCalledWith('Pelago')
    expect(setPath).toHaveBeenCalledWith('userData', canonicalUserDataPath)
    expect(currentUserData).toBe(canonicalUserDataPath)
  })

  it('uses execPath as Windows AppUserModelId in dev and skips AUMI on non-Windows', () => {
    const setPath = vi.fn()
    const setName = vi.fn()
    const setAppUserModelId = vi.fn()
    const canonicalUserDataPath = '/home/alice/.config/orca'
    const host: ReadyAppIdentityHost = {
      isPackaged: false,
      getPath: () => canonicalUserDataPath,
      setPath,
      setName,
      setAppUserModelId
    }

    const devIdentity = getDevInstanceIdentity(true, { ORCA_DEV_BRANCH: 'main' })
    applyReadyAppIdentity(host, devIdentity, canonicalUserDataPath, {
      platform: 'win32',
      execPath: 'C:\\Tools\\electron.exe'
    })
    expect(setAppUserModelId).toHaveBeenCalledWith('C:\\Tools\\electron.exe')
    expect(setName).toHaveBeenCalledWith('Pelago Dev')
    expect(setPath).not.toHaveBeenCalled()

    setAppUserModelId.mockClear()
    const prodIdentity = getDevInstanceIdentity(false, {})
    applyReadyAppIdentity({ ...host, isPackaged: true }, prodIdentity, canonicalUserDataPath, {
      platform: 'darwin'
    })
    expect(setAppUserModelId).not.toHaveBeenCalled()
    expect(setName).toHaveBeenCalledWith('Pelago')
  })
})
