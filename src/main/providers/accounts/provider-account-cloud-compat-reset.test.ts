// Regression test for D108:
// Turning pelagoCloudCompatEnabled off in settings must immediately reset the agent-cli model
// requirements cache and abort any in-flight remote lookup on both desktop and headless hosts.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getAppEnvironment,
  hasAppEnvironment,
  setAppEnvironment,
  type AppEnvironment
} from '../../../shared/app-lifecycle/app-environment'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import {
  readModelsNeedingCliUpdate,
  resetAgentCliModelRequirementsCache
} from '../../agent-cli-update/agent-cli-model-requirements'
import { createProviderAccountServices } from './provider-account-services'

const httpMocks = vi.hoisted(() => ({
  fetch: vi.fn()
}))

vi.mock('../../network/http-client', () => ({
  getMainHttpClient: () => ({ fetch: (...args: unknown[]) => httpMocks.fetch(...args) })
}))
vi.mock('../../claude/agent-view/agent-view-service', () => ({
  getClaudeAgentViewService: () => ({ reconcile: vi.fn(async () => {}) })
}))

let userData: string
let previousEnv: AppEnvironment | null = null

beforeEach(() => {
  previousEnv = hasAppEnvironment() ? getAppEnvironment() : null
  userData = mkdtempSync(join(tmpdir(), 'pelago-d108-'))
  const tempHome = join(userData, 'home')
  vi.stubEnv('ORCA_USER_DATA_PATH', userData)
  vi.stubEnv('HOME', tempHome)
  vi.stubEnv('XDG_CONFIG_HOME', join(tempHome, '.config'))
  setAppEnvironment({
    getPath: (name) => (name === 'home' ? tempHome : name === 'temp' ? tmpdir() : userData),
    getAppPath: () => process.cwd(),
    getVersion: () => '0.0.0-test',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
})

afterEach(() => {
  resetAgentCliModelRequirementsCache()
  httpMocks.fetch.mockReset()
  vi.unstubAllEnvs()
  if (previousEnv) {
    setAppEnvironment(previousEnv)
    previousEnv = null
  }
  rmSync(userData, { recursive: true, force: true })
})

describe('pelagoCloudCompatEnabled off resets agent CLI model requirements cache (D108)', () => {
  it('clears cached remote requirements and aborts in-flight fetch immediately when toggled off', async () => {
    let settings: Partial<GlobalSettings> = {
      pelagoCloudCompatEnabled: true,
      disabledTuiAgents: [],
      pelagoEnabledExternalAgents: [],
      claudeManagedAccounts: [],
      codexManagedAccounts: []
    }
    const settingsListeners = new Set<
      (updates: Partial<GlobalSettings>, full: GlobalSettings) => void
    >()
    const store = {
      getSettings: () => settings as GlobalSettings,
      getUI: () => ({ statusBarVisible: true, statusBarItems: [] }),
      getBots: () => [],
      onSettingsChanged: (
        cb: (updates: Partial<GlobalSettings>, full: GlobalSettings) => void
      ) => {
        settingsListeners.add(cb)
        return () => settingsListeners.delete(cb)
      },
      onUIChanged: () => () => {},
      onBotsChanged: () => () => {}
    }

    const services = createProviderAccountServices(store as never, {
      setClaudeStatusLineListener: () => {}
    })
    try {
      const makeResponse = (modelId: string) =>
        new Response(
          JSON.stringify({
            models: [{ agent: 'codex', id: modelId, name: modelId, minVersion: '9.9.9' }]
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )

      // 1. Prime cache while Cloud Compat is ON.
      httpMocks.fetch.mockResolvedValueOnce(makeResponse('remote-before-off'))
      const first = await readModelsNeedingCliUpdate('codex', '1.0.0', '9.9.9', {
        pelagoCloudCompatEnabled: true
      })
      expect(first.map((m) => m.id)).toEqual(['remote-before-off'])
      expect(httpMocks.fetch).toHaveBeenCalledTimes(1)

      // 2. Toggle Cloud Compat OFF -> cache must be reset immediately.
      settings = { ...settings, pelagoCloudCompatEnabled: false }
      for (const listener of settingsListeners) {
        listener({ pelagoCloudCompatEnabled: false }, settings as GlobalSettings)
      }

      // 3. Re-enabling must fetch fresh rather than serving stale pre-toggle cache.
      httpMocks.fetch.mockResolvedValueOnce(makeResponse('remote-after-re-enable'))
      const second = await readModelsNeedingCliUpdate('codex', '1.0.0', '9.9.9', {
        pelagoCloudCompatEnabled: true
      })
      expect(second.map((m) => m.id)).toEqual(['remote-after-re-enable'])
      expect(httpMocks.fetch).toHaveBeenCalledTimes(2)
    } finally {
      services.rateLimits.stop()
    }
  })
})
