import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { openProfileStateDatabase } from '../../persistence/profile-state/database/profile-state-database'
import { importProfileStateJson } from '../../persistence/profile-state/documents/profile-state-documents'
import { ensureActiveOrcaProfile } from '../profile-index-store'
import { openOrcaCloudConsole } from '../cloud-console/cloud-console-link'
import { runServerSignIn } from '../orca-server-sign-in-run'
import { refreshCurrentOrcaProfileAuth } from './profile-cloud-capability-refresh'
import { signInCurrentOrcaProfileWithCode } from './profile-cloud-code-sign-in'
import { CLOUD_COMPAT_SIGN_IN_DISABLED_ERROR } from './profile-cloud-compat-guard'
import type { OrcaCloudAuthConfig } from './profile-cloud-auth-config'
import {
  connectCurrentOrcaProfile,
  createCloudLinkedOrcaProfile,
  selectCurrentOrcaProfileOrg,
  signOutCurrentOrcaProfile
} from './profile-cloud-service'

const tempDirs: string[] = []
const originalEnvCompat = process.env.PELAGO_CLOUD_COMPAT
const originalEnvApiUrl = process.env.ORCA_CLOUD_API_URL
const originalEnvClientId = process.env.ORCA_CLOUD_CLIENT_ID

const dummyConfig: OrcaCloudAuthConfig = {
  apiBaseUrl: 'https://login.onorca.dev',
  authorizeEndpoint: 'https://login.onorca.dev/v1/desktop/auth/authorize',
  sessionEndpoint: 'https://login.onorca.dev/v1/desktop/auth/session',
  refreshEndpoint: 'https://login.onorca.dev/v1/desktop/auth/refresh',
  capabilitiesEndpoint: 'https://login.onorca.dev/v1/desktop/auth/capabilities',
  profileEndpoint: 'https://login.onorca.dev/v1/desktop/auth/profile',
  orgEndpoint: 'https://login.onorca.dev/v1/desktop/auth/org',
  logoutEndpoint: 'https://login.onorca.dev/v1/desktop/auth/logout',
  relayTokenEndpoint: 'https://login.onorca.dev/v1/desktop/auth/relay-token',
  connectorTokenEndpoint: 'https://login.onorca.dev/v1/desktop/auth/connector-token',
  relayDirectorUrl: 'https://relay.onorca.dev',
  clientId: 'orca-desktop',
  scope: 'openid profile email offline_access'
}

function makeUserDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-cloud-auth-guard-'))
  tempDirs.push(dir)
  return dir
}

function writeSqliteCloudCompatSetting(userDataPath: string, enabled: boolean): void {
  const active = ensureActiveOrcaProfile(userDataPath)
  mkdirSync(dirname(active.stateDatabaseFile), { recursive: true })
  const opened = openProfileStateDatabase(active.stateDatabaseFile, active.profile.id)
  try {
    importProfileStateJson(
      opened.db,
      JSON.stringify({ settings: { pelagoCloudCompatEnabled: enabled } })
    )
  } finally {
    opened.db.close()
  }
}

afterEach(() => {
  if (originalEnvCompat === undefined) {
    delete process.env.PELAGO_CLOUD_COMPAT
  } else {
    process.env.PELAGO_CLOUD_COMPAT = originalEnvCompat
  }
  if (originalEnvApiUrl === undefined) {
    delete process.env.ORCA_CLOUD_API_URL
  } else {
    process.env.ORCA_CLOUD_API_URL = originalEnvApiUrl
  }
  if (originalEnvClientId === undefined) {
    delete process.env.ORCA_CLOUD_CLIENT_ID
  } else {
    process.env.ORCA_CLOUD_CLIENT_ID = originalEnvClientId
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) {
      rmSync(dir, { recursive: true, force: true })
    }
  }
})

describe('Orca Cloud auth quarantine (standalone Pelago)', () => {
  it('refuses Orca Cloud OAuth browser launch when pelagoCloudCompatEnabled is unset', async () => {
    delete process.env.PELAGO_CLOUD_COMPAT
    process.env.ORCA_CLOUD_API_URL = 'https://login.onorca.dev'
    process.env.ORCA_CLOUD_CLIENT_ID = 'orca-desktop'
    const userDataPath = makeUserDataDir()
    const openBrowser = vi.fn(async () => {})

    const result = await connectCurrentOrcaProfile(userDataPath, openBrowser)

    expect(result.status).toBe('failed')
    if (result.status === 'failed') {
      expect(result.error).toBe(CLOUD_COMPAT_SIGN_IN_DISABLED_ERROR)
    }
    expect(openBrowser).not.toHaveBeenCalled()
  })

  it('reads real SQLite profile-state.sqlite (domains.kind === values) for false (blocked) and true (allowed)', async () => {
    delete process.env.PELAGO_CLOUD_COMPAT
    delete process.env.ORCA_CLOUD_API_URL
    delete process.env.ORCA_CLOUD_CLIENT_ID
    const openBrowser = vi.fn(async () => {})

    const blockedDir = makeUserDataDir()
    writeSqliteCloudCompatSetting(blockedDir, false)
    const blockedRes = await connectCurrentOrcaProfile(blockedDir, openBrowser)
    expect(blockedRes.status).toBe('failed')
    if (blockedRes.status === 'failed') {
      expect(blockedRes.error).toBe(CLOUD_COMPAT_SIGN_IN_DISABLED_ERROR)
    }

    const allowedDir = makeUserDataDir()
    writeSqliteCloudCompatSetting(allowedDir, true)
    const allowedRes = await connectCurrentOrcaProfile(allowedDir, openBrowser)
    expect(allowedRes.status).toBe('unconfigured')
    expect(openBrowser).not.toHaveBeenCalled()
  })

  it('supports live isCloudCompatEnabled callback without disk debounce lag', async () => {
    delete process.env.PELAGO_CLOUD_COMPAT
    delete process.env.ORCA_CLOUD_API_URL
    delete process.env.ORCA_CLOUD_CLIENT_ID
    const userDataPath = makeUserDataDir()
    const active = ensureActiveOrcaProfile(userDataPath)
    mkdirSync(dirname(active.dataFile), { recursive: true })
    writeFileSync(
      active.dataFile,
      JSON.stringify({ settings: { pelagoCloudCompatEnabled: false } }),
      'utf8'
    )
    const openBrowser = vi.fn(async () => {})

    const allowed = await connectCurrentOrcaProfile(
      userDataPath,
      openBrowser,
      undefined,
      () => true
    )
    expect(allowed.status).toBe('unconfigured')

    const denied = await connectCurrentOrcaProfile(
      userDataPath,
      openBrowser,
      undefined,
      () => false
    )
    expect(denied.status).toBe('failed')
  })

  it('quarantines all cloud auth & console entry points while leaving signOut ungated', async () => {
    delete process.env.PELAGO_CLOUD_COMPAT
    process.env.ORCA_CLOUD_API_URL = 'https://login.onorca.dev'
    process.env.ORCA_CLOUD_CLIENT_ID = 'orca-desktop'
    const userDataPath = makeUserDataDir()
    const openBrowser = vi.fn(async () => {})
    const fetchMock = vi.fn()
    const probeMock = vi.fn(async () => true)

    const createRes = await createCloudLinkedOrcaProfile(userDataPath, { name: 'Work' })
    expect(createRes.status).toBe('failed')

    const orgRes = await selectCurrentOrcaProfileOrg(userDataPath, 'org-1')
    expect(orgRes.status).toBe('failed')

    const codeRes = await signInCurrentOrcaProfileWithCode(userDataPath, dummyConfig, {
      code: 'c',
      codeVerifier: 'v',
      nonce: 'n',
      redirectUri: 'http://127.0.0.1/cb',
      state: 's'
    })
    expect(codeRes.status).toBe('failed')

    const refreshRes = await refreshCurrentOrcaProfileAuth(userDataPath)
    expect(refreshRes.status).toBe('failed')

    const consoleRes = await openOrcaCloudConsole(
      userDataPath,
      'home',
      openBrowser,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: stub fetch never called when blocked.
      fetchMock as unknown as typeof fetch
    )
    expect(consoleRes).toEqual({ status: 'failed', error: CLOUD_COMPAT_SIGN_IN_DISABLED_ERROR })
    expect(openBrowser).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()

    await expect(
      runServerSignIn(
        {
          account: {
            getAuthStatus: () => ({
              configured: true,
              state: 'local',
              activeProfileId: 'default',
              persistence: 'none'
            }),
            isCloudCompatAllowed: async () => false,
            signInWithCode: vi.fn(),
            selectOrg: vi.fn(),
            signOut: vi.fn(),
            refreshAuth: vi.fn()
          },
          probe: probeMock
        },
        'sign-in',
        {
          signal: new AbortController().signal,
          stopped: () => null,
          onPrompt: vi.fn(),
          nextCode: vi.fn()
        },
        vi.fn()
      )
    ).rejects.toThrow(CLOUD_COMPAT_SIGN_IN_DISABLED_ERROR)
    expect(probeMock).not.toHaveBeenCalled()

    // Sign-out remains ungated so users can always disconnect leftover sessions.
    const signOutRes = await signOutCurrentOrcaProfile(userDataPath)
    expect(signOutRes.status).toBe('signed-out')
  })

  it('allows proceeding past the compat guard when PELAGO_CLOUD_COMPAT=1 env override is set', async () => {
    process.env.PELAGO_CLOUD_COMPAT = '1'
    delete process.env.ORCA_CLOUD_API_URL
    delete process.env.ORCA_CLOUD_CLIENT_ID
    const userDataPath = makeUserDataDir()
    const openBrowser = vi.fn(async () => {})

    const result = await connectCurrentOrcaProfile(userDataPath, openBrowser)

    expect(result.status).toBe('unconfigured')
    expect(openBrowser).not.toHaveBeenCalled()
  })
})
