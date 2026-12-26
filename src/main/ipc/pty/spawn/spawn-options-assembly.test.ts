import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentHookServer } from '../../../agent-hooks/server/agent-hook-server'
import {
  createDaemonPtyEnvironment,
  rescrubDaemonPtyEnvironment
} from '../../../daemon/pty-subprocess/spawn-environment'
import { buildPtyHostEnv } from '../host-env/assembly'
import {
  buildLocalPtySpawnEnvironment,
  enforceLocalPtySpawnEnvironmentOverrides
} from '../../../providers/local-pty/local-pty-spawn-environment'
import * as gitBash from '../../../pty/shell-startup/git-bash'
import { resolveLocalPtyOptions } from '../../../workspaces/execution-host/local-project-runtime-pty-options'
import { agentLaunchQuotingShell } from '../../../../shared/agent-launch/startup/agent-launch-runtime'
import { assemblePtySpawnEnvDeletions } from './spawn-env-deletions'
import { assemblePtySpawnLaunchOptions } from './spawn-options-assembly'

const assemble = (overrides: Partial<Parameters<typeof assemblePtySpawnLaunchOptions>[0]> = {}) =>
  assemblePtySpawnLaunchOptions({
    args: { cols: 80, rows: 24, launchAgent: 'claude' },
    env: {},
    envToDelete: [],
    launchCommand: 'claude --dangerously-skip-permissions',
    cwd: undefined,
    isDaemonHostSpawn: true,
    preAdoptedStablePane: false,
    isNewSession: true,
    codexRuntime: 'host',
    expectedWslDistro: null,
    requestedAgentTeamsPath: undefined,
    selectedCodexHomePath: null,
    shellOverride: undefined,
    paneKey: null,
    sessionId: undefined,
    spawnIntent: undefined,
    store: undefined,
    claudeAuth: null,
    ...overrides
  })

const originalPlatform = process.platform

function stubPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
}

beforeEach(() => {
  // A root CI container may export these; the gate must be tested apart from the runner's env.
  vi.stubEnv('IS_SANDBOX', '')
  vi.stubEnv('CLAUDE_CODE_BUBBLEWRAP', '')
})

afterEach(() => {
  stubPlatform(originalPlatform)
  gitBash.setGitBashAvailabilityCacheForTests(null)
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

// Claude exits as root on its bypass switch; the host that spawns the shell owns that uid.
describe.skipIf(process.platform === 'win32')('root-host Claude spawn', () => {
  it('spawns without the switch and with a pane notice only when this host runs as root', async () => {
    vi.spyOn(process, 'getuid').mockReturnValue(0)
    const root = await assemble()
    expect(root.spawnOptions.command).toBe('claude')
    expect(root.spawnOptions.startupNotice).toContain('[orca]')
    vi.spyOn(process, 'getuid').mockReturnValue(1000)
    const user = await assemble()
    expect(user.spawnOptions.command).toBe('claude --dangerously-skip-permissions')
    expect(user.spawnOptions.startupNotice).toBeUndefined()
  })
})

describe('Windows missing Git Bash fallback during spawn preparation', () => {
  it('resolves git-bash to powershell.exe when unavailable and preserves git-bash when installed', async () => {
    const winEnv = { ProgramFiles: 'C:\\Program Files' }
    const missing = await gitBash.resolveEffectiveWindowsTerminalShellAsync('git-bash', {
      platform: 'win32',
      env: winEnv,
      pathExists: async () => false
    })
    const installed = await gitBash.resolveEffectiveWindowsTerminalShellAsync('git-bash', {
      platform: 'win32',
      env: winEnv,
      pathExists: async (candidate) => candidate === 'C:\\Program Files\\Git\\bin\\bash.exe'
    })
    expect(missing).toBe('powershell.exe')
    expect(installed).toBe('git-bash')
  })

  it('falls back to PowerShell quoting and shellOverride when saved git-bash is unavailable', async () => {
    stubPlatform('win32')
    gitBash.setGitBashAvailabilityCacheForTests(false)
    vi.spyOn(gitBash, 'resolveEffectiveWindowsTerminalShellAsync').mockResolvedValue(
      'powershell.exe'
    )

    const pty = resolveLocalPtyOptions({ terminalWindowsShell: 'git-bash' }, undefined, undefined)
    expect(pty.shellOverride).toBe('powershell.exe')
    expect(agentLaunchQuotingShell({ platform: 'win32', pty })).toBe('powershell')

    const result = await assemble({
      launchCommand: 'claude',
      env: { ORCA_CLAUDE_AGENT_VIEW_PLUGIN_DIR: "C:\\Users\\dev\\bob's plugin" },
      shellOverride: 'git-bash',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: assemblePtySpawnLaunchOptions only reads terminalWindowsShell in this test.
      getSettings: () => ({ terminalWindowsShell: 'git-bash' }) as never
    })

    expect(result.spawnOptions.shellOverride).toBe('powershell.exe')
    expect(result.spawnOptions.command).toBe("claude --plugin-dir 'C:\\Users\\dev\\bob''s plugin'")
  })

  it('keeps POSIX quoting and git-bash shellOverride when Git Bash is installed', async () => {
    stubPlatform('win32')
    gitBash.setGitBashAvailabilityCacheForTests(true)
    vi.spyOn(gitBash, 'resolveEffectiveWindowsTerminalShellAsync').mockResolvedValue('git-bash')

    const pty = resolveLocalPtyOptions({ terminalWindowsShell: 'git-bash' }, undefined, undefined)
    expect(pty.shellOverride).toBe('git-bash')
    expect(agentLaunchQuotingShell({ platform: 'win32', pty })).toBe('posix')

    const result = await assemble({
      launchCommand: 'claude',
      env: { ORCA_CLAUDE_AGENT_VIEW_PLUGIN_DIR: "C:\\Users\\dev\\bob's plugin" },
      shellOverride: 'git-bash',
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: assemblePtySpawnLaunchOptions only reads terminalWindowsShell in this test.
      getSettings: () => ({ terminalWindowsShell: 'git-bash' }) as never
    })

    expect(result.spawnOptions.shellOverride).toBe('git-bash')
    expect(result.spawnOptions.command).toBe(
      `claude --plugin-dir 'C:'"\\\\"'Users'"\\\\"'dev'"\\\\"'bob'"'"'s plugin'`
    )
  })
})

describe('P0-1 HookGate per-pane env survival & nested inheritance scrubbing across Daemon and Local PTYs', () => {
  const GATE_KEYS = [
    'PELAGO_HOOK_GATE_TOKEN',
    'PELAGO_HOOK_FAIL_POLICY',
    'PELAGO_HOOK_SESSION_ID',
    'PELAGO_COMPANY_GOVERNED',
    'PELAGO_EMPLOYEE_READONLY',
    'ORCA_AGENT_GATE'
  ] as const

  const tempDirs: string[] = []
  const enrolledPaneKeys: string[] = []

  afterEach(() => {
    for (const paneKey of enrolledPaneKeys.splice(0)) {
      agentHookServer.hookGateSessionTokens.revoke(paneKey)
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  function seedStaleParentGateEnv(): void {
    vi.stubEnv('PELAGO_HOOK_GATE_TOKEN', 'stale-parent-gate-tok')
    vi.stubEnv('PELAGO_HOOK_FAIL_POLICY', 'fail-open')
    vi.stubEnv('PELAGO_HOOK_SESSION_ID', 'stale-parent-session')
    vi.stubEnv('PELAGO_COMPANY_GOVERNED', '1')
    vi.stubEnv('PELAGO_EMPLOYEE_READONLY', '1')
    vi.stubEnv('ORCA_AGENT_GATE', 'stale-parent-gate-tok')
  }

  async function runFullSpawnEnvChain(input: {
    isDaemonHostSpawn: boolean
    paneKey: string | null
    sessionId?: string
    agentStatusHooksEnabled: boolean
    callerEnvToDelete?: string[]
  }): Promise<{ env: Record<string, string>; envToDelete: string[] }> {
    const userDataPath = mkdtempSync(join(tmpdir(), 'pelago-p0-gate-pty-'))
    tempDirs.push(userDataPath)
    const settings = {
      agentStatusHooksEnabled: input.agentStatusHooksEnabled
    } as never
    const deletions = assemblePtySpawnEnvDeletions({
      env: input.paneKey ? { ORCA_PANE_KEY: input.paneKey } : {},
      callerEnvToDelete: input.callerEnvToDelete,
      agentTeamsEnvToDelete: [],
      isDaemonHostSpawn: input.isDaemonHostSpawn,
      connectionId: null,
      skipCodexHomeEnv: true,
      stripInheritedOrcaCodexHome: false,
      codexResumeHomeSelected: false,
      settings
    })
    const bot = {
      id: 'bot-gov-1',
      name: 'Governed Bot',
      folderWorkspaceId: 'fw-gov-1'
    } as never
    const launch = await assemblePtySpawnLaunchOptions({
      args: {
        cols: 80,
        rows: 24,
        launchAgent: 'codex',
        worktreeId: 'folder:fw-gov-1'
      },
      env: deletions.env,
      envToDelete: deletions.envToDelete,
      launchCommand: 'codex',
      cwd: undefined,
      isDaemonHostSpawn: input.isDaemonHostSpawn,
      preAdoptedStablePane: false,
      isNewSession: true,
      codexRuntime: 'host',
      expectedWslDistro: null,
      requestedAgentTeamsPath: undefined,
      selectedCodexHomePath: null,
      shellOverride: undefined,
      paneKey: input.paneKey,
      sessionId: input.sessionId,
      spawnIntent: undefined,
      getSettings: () => settings,
      store: undefined,
      runtime: {
        bots: { list: () => [bot] },
        lookAround: {
          botOfLook: (sid: string) => (sid === input.sessionId ? bot : null),
          botOfTidyUp: () => null
        }
      },
      claudeAuth: null
    })
    if (input.paneKey) {
      enrolledPaneKeys.push(input.paneKey)
    }

    if (input.isDaemonHostSpawn) {
      const daemonOpts = {
        ...launch.spawnOptions,
        cwd: userDataPath,
        cols: 80,
        rows: 24
      } as never
      const daemonEnv = createDaemonPtyEnvironment(daemonOpts)
      rescrubDaemonPtyEnvironment(daemonEnv, daemonOpts)
      return { env: daemonEnv, envToDelete: launch.spawnOptions.envToDelete ?? [] }
    }

    const built = await buildLocalPtySpawnEnvironment({
      id: 'local-pty-1',
      spawn: launch.spawnOptions,
      getOptions: () => ({
        buildSpawnEnv: (id, baseEnv, ctx) =>
          buildPtyHostEnv(id, baseEnv, {
            isPackaged: false,
            userDataPath,
            selectedCodexHomePath: null,
            skipCodexHomeEnv: true,
            launchCommand: ctx?.command,
            launchAgent: ctx?.launchAgent,
            shellPath: ctx?.shellPath,
            agentStatusHooksEnabled: input.agentStatusHooksEnabled
          })
      }),
      plan: {
        shellPath: process.platform === 'win32' ? 'powershell.exe' : '/bin/sh',
        shellArgs: [],
        cwd: userDataPath,
        effectiveCwd: userDataPath,
        validationCwd: userDataPath,
        isWslShell: false,
        launchWslDistro: null
      } as never
    })
    enforceLocalPtySpawnEnvironmentOverrides(launch.spawnOptions, built)
    return { env: built, envToDelete: launch.spawnOptions.envToDelete ?? [] }
  }

  it('(a) preserves all 6 enrolled hook gate env vars across BOTH Daemon and Local PTYs even when callerEnvToDelete lists them', async () => {
    seedStaleParentGateEnv()

    for (const isDaemonHostSpawn of [true, false]) {
      const paneKey = isDaemonHostSpawn ? 'tab-daemon:leaf-1' : 'tab-local:leaf-1'
      const sessionId = isDaemonHostSpawn ? 'sess-daemon-1' : 'sess-local-1'
      const { env, envToDelete } = await runFullSpawnEnvChain({
        isDaemonHostSpawn,
        paneKey,
        sessionId,
        agentStatusHooksEnabled: true,
        callerEnvToDelete: [...GATE_KEYS]
      })

      const binding = agentHookServer.hookGateSessionTokens.getForPane(paneKey)
      expect(binding).not.toBeNull()
      for (const key of GATE_KEYS) {
        expect(envToDelete).not.toContain(key)
      }
      expect(env.PELAGO_HOOK_GATE_TOKEN).toBe(binding!.token)
      expect(env.PELAGO_HOOK_GATE_TOKEN).not.toBe('stale-parent-gate-tok')
      expect(env.ORCA_AGENT_GATE).toBe(binding!.token)
      expect(env.PELAGO_HOOK_FAIL_POLICY).toBe('fail-closed')
      expect(env.PELAGO_HOOK_SESSION_ID).toBe(sessionId)
      expect(env.PELAGO_COMPANY_GOVERNED).toBe('1')
      expect(env.PELAGO_EMPLOYEE_READONLY).toBe('1')
    }
  })

  it('(b) scrubs all 6 inherited stale parent gate env vars on BOTH Daemon and Local PTYs when pane is NOT enrolled', async () => {
    seedStaleParentGateEnv()

    for (const isDaemonHostSpawn of [true, false]) {
      const { env } = await runFullSpawnEnvChain({
        isDaemonHostSpawn,
        paneKey: null,
        sessionId: undefined,
        agentStatusHooksEnabled: true
      })
      for (const key of GATE_KEYS) {
        expect(env[key], `expected ${key} scrubbed on isDaemonHostSpawn=${isDaemonHostSpawn}`).toBeUndefined()
      }
    }
  })
})
