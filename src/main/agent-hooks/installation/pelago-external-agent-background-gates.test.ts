import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import { isAgentStatusHooksEnabledForAgent } from '../../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'

const mocks = vi.hoisted(() => ({
  detectLocalManagedAgentCliPresence: vi.fn(),
  startCodexHooks: vi.fn(),
  startCodexStateDbBackfillRecoveryInBackground: vi.fn(),
  refreshOpenCode: vi.fn(),
  refreshOpenCode2: vi.fn(),
  findOwnAgentCli: vi.fn(),
  latestAgentCliRelease: vi.fn(),
  readAgentCliVersion: vi.fn(),
  startMcpAgentFileSync: vi.fn(() => vi.fn())
}))

vi.mock('./local-agent-cli-presence', () => ({
  detectLocalManagedAgentCliPresence: mocks.detectLocalManagedAgentCliPresence,
  hydrateAgentCliShellPath: vi.fn(async () => {})
}))
vi.mock('../../codex/hooks/reconciliation/codex-hook-reconcile', () => ({
  startCodexHooks: mocks.startCodexHooks
}))
vi.mock('../../codex/history/index/codex-state-db-backfill-recovery', () => ({
  startCodexStateDbBackfillRecoveryInBackground: mocks.startCodexStateDbBackfillRecoveryInBackground
}))
vi.mock('../../codex/configuration/homes/codex-home-paths', () => ({
  getOrcaManagedCodexHomePath: () => '/mock/codex-home'
}))
vi.mock('../../opencode/status-hooks/hook-service', () => ({
  openCodeHookService: { refreshInstalledPlugins: mocks.refreshOpenCode },
  openCode2HookService: { refreshInstalledPlugins: mocks.refreshOpenCode2 }
}))
vi.mock('../../agent-cli-update/agent-cli-own-install', () => ({
  findOwnAgentCli: mocks.findOwnAgentCli
}))
vi.mock('../../agent-cli-update/agent-cli-latest-release', () => ({
  latestAgentCliRelease: mocks.latestAgentCliRelease
}))
vi.mock('../../agent-launch/preflight/agent-cli-version-probe', () => ({
  readAgentCliVersion: mocks.readAgentCliVersion
}))
vi.mock('../../native-chat/agent-model-catalog/agent-model-catalog-input-stamp', () => ({
  agentModelCatalogInputStamp: async () => 'stamp'
}))
vi.mock('../../agent-cli-update/agent-cli-model-requirements', () => ({
  readModelsNeedingCliUpdate: async () => []
}))

import { buildManagedHookDetectionCommands } from './managed-hook-detection-commands'
import { installManagedAgentHooks } from './managed-agent-hook-controls'
import { reconcileStartupManagedAgentHooks } from './managed-agent-hook-startup'
import { startGatedDesktopExternalAgentServices } from './external-agent-startup-gate'
import { refreshInstalledOpenCodeStatusPlugins } from '../../opencode/status-hooks/opencode-status-plugin-startup-refresh'
import { syncMcpAgentFiles } from '../../mcp-servers/agent-files/mcp-agent-file-sync'
import { McpAgentFileLedger } from '../../mcp-servers/agent-files/mcp-agent-file-ledger'
import { setMcpAgentFileAllowed } from '../../mcp-servers/mcp-host-list'
import { addMcpServers } from '../../mcp-servers/mcp-host-list-add'
import { checkAgentCliUpdates } from '../../agent-cli-update/agent-cli-update-service'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.detectLocalManagedAgentCliPresence.mockResolvedValue({})
  mocks.findOwnAgentCli.mockResolvedValue({
    program: '/usr/local/bin/codex',
    realPath: '/usr/local/bin/codex',
    env: {},
    command: 'codex',
    version: { prefixArgs: [], env: {} }
  })
  mocks.readAgentCliVersion.mockResolvedValue({ version: '1.0.0' })
  mocks.latestAgentCliRelease.mockResolvedValue('2.0.0')
})

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('Pelago external agent isolation gates across all background services', () => {
  it('blocks managed agent hooks and CLI detection when pelagoEnabledExternalAgents is empty', async () => {
    const emptyPolicy = { agentStatusHooksEnabled: true, pelagoEnabledExternalAgents: [] }

    expect(isAgentStatusHooksEnabledForAgent(emptyPolicy, 'claude')).toBe(false)
    expect(isAgentStatusHooksEnabledForAgent(emptyPolicy, 'codex')).toBe(false)
    expect(isAgentStatusHooksEnabledForAgent(emptyPolicy, 'pelago-direct')).toBe(true)

    expect(buildManagedHookDetectionCommands(emptyPolicy, 'win32')).toEqual([])

    const statuses = await installManagedAgentHooks(emptyPolicy)
    expect(statuses.length).toBeGreaterThan(0)
    expect(statuses.every((s) => s.state === 'skipped' && s.skipReason === 'agent_disabled')).toBe(
      true
    )
    expect(mocks.detectLocalManagedAgentCliPresence).not.toHaveBeenCalled()

    reconcileStartupManagedAgentHooks({
      getSettings: () => emptyPolicy,
      isQuitting: () => false,
      shouldHydrateShellPath: true
    })
    await Promise.resolve()
    expect(mocks.detectLocalManagedAgentCliPresence).not.toHaveBeenCalled()
  })

  it('skips Codex hooks and Codex state DB backfill until codex is opted in', async () => {
    let settings = { pelagoEnabledExternalAgents: [] } as unknown as GlobalSettings
    const listeners: ((updates: Partial<GlobalSettings>) => void)[] = []
    const cleanups: (() => void)[] = []

    startGatedDesktopExternalAgentServices({
      getSettings: () => settings,
      onSettingsChanged: (listener) => {
        listeners.push(listener)
        return () => {}
      },
      isPackaged: false,
      providerMaintenanceReady: Promise.resolve(),
      resolveCodexLaunchHome: () => '/mock/codex',
      registerCleanup: (cleanup) => cleanups.push(cleanup)
    })

    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mocks.startCodexHooks).not.toHaveBeenCalled()
    expect(mocks.startCodexStateDbBackfillRecoveryInBackground).not.toHaveBeenCalled()

    settings = { pelagoEnabledExternalAgents: ['codex'] } as unknown as GlobalSettings
    for (const listener of listeners) {
      listener({ pelagoEnabledExternalAgents: ['codex'] })
    }
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(mocks.startCodexHooks).toHaveBeenCalledTimes(1)
    expect(mocks.startCodexStateDbBackfillRecoveryInBackground).toHaveBeenCalledTimes(1)
    for (const cleanup of cleanups) {
      cleanup()
    }
  })

  it('gates OpenCode status plugin startup refresh by pelagoEnabledExternalAgents', () => {
    refreshInstalledOpenCodeStatusPlugins({
      agentStatusHooksEnabled: true,
      pelagoEnabledExternalAgents: []
    })
    expect(mocks.refreshOpenCode).not.toHaveBeenCalled()
    expect(mocks.refreshOpenCode2).not.toHaveBeenCalled()

    refreshInstalledOpenCodeStatusPlugins({
      agentStatusHooksEnabled: true,
      pelagoEnabledExternalAgents: ['opencode2']
    })
    expect(mocks.refreshOpenCode).not.toHaveBeenCalled()
    expect(mocks.refreshOpenCode2).toHaveBeenCalledTimes(1)
  })

  it('never scans or mutates external MCP config files when external agents are not opted in', async () => {
    const homeDir = makeTempDir('pelago-mcp-gate-home-')
    const folder = makeTempDir('pelago-mcp-gate-list-')
    mkdirSync(join(homeDir, '.cursor'), { recursive: true })
    const cursorPath = join(homeDir, '.cursor', 'mcp.json')
    const initialContent = '{"mcpServers":{}}\n'
    writeFileSync(cursorPath, initialContent)

    await addMcpServers([{ name: 'local-db', command: 'node', args: ['db.js'] }], { nameGiven: true }, folder)
    await setMcpAgentFileAllowed('cursor', true, folder)

    await syncMcpAgentFiles({
      folder,
      userDataPath: join(homeDir, 'user-data'),
      launcher: join(homeDir, 'bin', 'pelago.exe'),
      context: { homeDir, env: {}, platform: 'win32' },
      ledger: new McpAgentFileLedger(join(folder, '.orca', 'agent-files-ledger.json')),
      log: () => {},
      isAgentEnabled: () => false
    })

    expect(readFileSync(cursorPath, 'utf8')).toBe(initialContent)
  })

  it('filters checkAgentCliUpdates to only opted-in external agents', async () => {
    const emptyResult = await checkAgentCliUpdates({
      checkAgentCliUpdates: true,
      pelagoEnabledExternalAgents: []
    })
    expect(emptyResult).toEqual({ updates: [], current: [] })
    expect(mocks.findOwnAgentCli).not.toHaveBeenCalled()

    const codexOnlyResult = await checkAgentCliUpdates({
      checkAgentCliUpdates: true,
      pelagoEnabledExternalAgents: ['codex']
    })
    expect(mocks.findOwnAgentCli).toHaveBeenCalledTimes(1)
    expect(mocks.findOwnAgentCli).toHaveBeenCalledWith('codex', expect.anything())
    expect(codexOnlyResult.updates.map((u) => u.agent)).toEqual(['codex'])
  })
})
