// The entry before agy's own tools goes with Pelago's other hooks: it obeys the owner's switch and leaves with them,
// in a real hooks.json that also holds a hook of somebody else.
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import type * as Os from 'node:os'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const home = vi.hoisted(() => ({ dir: '' }))
vi.mock('node:os', async (original) => {
  const os = await original<typeof Os>()
  return { ...os, homedir: () => home.dir, default: { ...os, homedir: () => home.dir } }
})
vi.mock('../agent-hooks/installation/local-agent-cli-presence', () => ({
  detectLocalManagedAgentCliPresence: async () => ({ antigravity: { state: 'found', executablePath: '/bin/agy' } }),
  hydrateAgentCliShellPath: async () => undefined
}))
vi.mock('../agent-hooks/installation/scripts/windows-native-hook-publish', () => ({
  publishBundledWindowsNativeHookExecutable: async () => undefined
}))

import {
  applyAgentStatusHooksEnabled,
  installManagedAgentHooks
} from '../agent-hooks/installation/managed-agent-hook-controls'
import { buildOrcaUninstallPlan, runOrcaUninstallStep } from '../uninstall/orca-uninstall-cleanup'
import { ANTIGRAVITY_LAUNCH_SPEC } from './antigravity-acp-launch-spec'

const ENTRY = 'pelago-typed-input'
const FOREIGN = { 'my-gate': { enabled: false, PreToolUse: [{ matcher: 'run_command', hooks: [{ command: 'check' }] }] } }
const ON = { agentStatusHooksEnabled: true, disabledTuiAgents: [], pelagoEnabledExternalAgents: ['antigravity' as const] }

const file = () => join(home.dir, '.gemini', 'config', 'hooks.json')
const script = () => join(home.dir, '.orca', 'agent-hooks', 'antigravity-typed-input.cjs')
const hooks = async () => JSON.parse(await readFile(file(), 'utf8')) as Record<string, unknown>

beforeEach(async () => {
  home.dir = await mkdtemp(join(tmpdir(), 'pelago-hook-switch-'))
  // Turning the hooks off also looks after the homes of other agents.
  vi.stubEnv('ORCA_USER_DATA_PATH', join(home.dir, 'app'))
  await mkdir(join(home.dir, '.gemini', 'config'), { recursive: true })
  await writeFile(file(), `${JSON.stringify(FOREIGN, null, 2)}\n`)
})
afterEach(() => {
  vi.unstubAllEnvs()
  return rm(home.dir, { recursive: true, force: true })
})

const turnOn = async (): Promise<void> => {
  await applyAgentStatusHooksEnabled(true, ON, { agents: ['antigravity'] })
  expect(Object.keys(await hooks()).toSorted()).toEqual(['my-gate', 'orca-status', ENTRY])
  expect(existsSync(script())).toBe(true)
}
const expectOnlyForeign = async (): Promise<void> => {
  expect(await hooks()).toEqual(FOREIGN)
  expect(existsSync(script())).toBe(false)
}

it('comes and goes with the switch', async () => {
  await turnOn()
  await applyAgentStatusHooksEnabled(false, { ...ON, agentStatusHooksEnabled: false })
  await expectOnlyForeign()
  await turnOn()
})

it('goes when Antigravity is turned off as an agent', async () => {
  await turnOn()
  await applyAgentStatusHooksEnabled(true, { ...ON, pelagoEnabledExternalAgents: [] }, { agents: ['antigravity'] })
  await expectOnlyForeign()
})

it('is never written by a start or a chat while the switch or the agent is off', async () => {
  const before = await readFile(file(), 'utf8')
  await installManagedAgentHooks({ ...ON, pelagoEnabledExternalAgents: [] }, { agents: ['antigravity'] })
  await installManagedAgentHooks({ ...ON, disabledTuiAgents: ['antigravity'] }, { agents: ['antigravity'] })
  const env = { HOME: home.dir, USERPROFILE: home.dir, GEMINI_API_KEY: 'test' }
  await ANTIGRAVITY_LAUNCH_SPEC.hostBackend.spec.account.prepare?.(env, { method: 'gemini-api-key' }, () => undefined, 'chat')
  expect(await readFile(file(), 'utf8')).toBe(before)
  expect(existsSync(script())).toBe(false)
})

it('goes when Pelago is uninstalled, also when it is the only entry left', async () => {
  for (const isAlone of [false, true]) {
    await turnOn()
    if (isAlone) {
      const { 'orca-status': _gone, ...rest } = await hooks()
      await writeFile(file(), JSON.stringify(rest))
    }
    const host = {
      platform: process.platform,
      homeDir: home.dir,
      userDataPath: join(home.dir, 'data'),
      uid: 1,
      identity: { installKind: 'unknown', appPath: null, removeAppCommand: null, otherOrcaBuildName: null },
      disableAgentStatusHooks: async () => undefined,
      getCliStatus: async () => null,
      listHosts: async () => [],
      runServiceManager: async () => ({ code: 1, stdout: '', stderr: '' }),
      isTerminalDaemonLive: async () => false
    } as unknown as Parameters<typeof buildOrcaUninstallPlan>[0]
    const plan = await buildOrcaUninstallPlan(host)
    expect(plan.agents.map(({ agent }) => agent)).toContain('antigravity')
    const done = await runOrcaUninstallStep(plan, 'agent-hooks', host)
    expect(done.agents.find(({ agent }) => agent === 'antigravity')).toMatchObject({ state: 'removed' })
    await expectOnlyForeign()
  }
})
