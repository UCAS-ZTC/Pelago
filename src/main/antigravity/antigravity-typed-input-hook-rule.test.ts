// The entry before agy's own tools follows the employees: real settings and employee stores, the real hiring, the real
// switch and a real hooks.json with a hook of somebody else. By default no agent is enabled by the owner.
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const home = vi.hoisted(() => ({ dir: '' }))
vi.mock('node:os', async (original) => {
  const os = await original<object>()
  return { ...os, homedir: () => home.dir, default: { ...os, homedir: () => home.dir } }
})
vi.mock('electron', () => ({ app: { getPath: () => testState.dir } }))
vi.mock('../ssh/config/ssh-config-parser', () => ({ loadUserSshConfig: () => [], sshConfigHostsToTargets: () => [] }))
vi.mock('../telemetry/client', () => ({ track: vi.fn() }))
vi.mock('../agent-hooks/installation/local-agent-cli-presence', () => ({
  detectLocalManagedAgentCliPresence: async () => ({ antigravity: { state: 'found', executablePath: '/bin/agy' } }),
  hydrateAgentCliShellPath: async () => undefined
}))
vi.mock('../agent-hooks/installation/scripts/windows-native-hook-publish', () => ({
  publishBundledWindowsNativeHookExecutable: async () => undefined
}))

import { isAgentStatusHooksEnabledForAgent } from '../../shared/agent-hook-listener/configuration/agent-status-hooks-setting'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import { applyAgentStatusHooksEnabled } from '../agent-hooks/installation/managed-agent-hook-controls'
import { BotController } from '../bots/bot-controller'
import { botsRootFolder, localBotHomeFilesystem } from '../bots/bot-home'
import type { Store } from '../persistence/loading-store/store'
import { closeTestStores, createStore, testState } from '../persistence/persistence-test-harness'
import { RuntimeProjectGroupController } from '../runtime/repositories/runtime-project-group-controller'
import { ANTIGRAVITY_LAUNCH_SPEC } from './antigravity-acp-launch-spec'
import { followTypedInputHookRule, typedInputHookWritten } from './antigravity-typed-input-hook-rule'

const ENTRY = 'pelago-typed-input'
const FOREIGN = `${JSON.stringify({ 'my-gate': { PreToolUse: [{ matcher: 'run_command', hooks: [{ command: 'check' }] }] } }, null, 4)}\n`
const file = () => join(home.dir, '.gemini', 'config', 'hooks.json')
const script = () => join(home.dir, '.orca', 'agent-hooks', 'antigravity-typed-input.cjs')
const text = () => readFile(file(), 'utf8')
const names = async () => Object.keys(JSON.parse(await text())).toSorted()

let store: Store
let bots: BotController
let stop: () => void = () => undefined
beforeEach(async () => {
  testState.dir = await mkdtemp(join(tmpdir(), 'pelago-hook-rule-profile-'))
  home.dir = await mkdtemp(join(tmpdir(), 'pelago-hook-rule-home-'))
  // Turning the hooks off also looks after the homes of other agents.
  vi.stubEnv('ORCA_USER_DATA_PATH', join(home.dir, 'app'))
  await mkdir(join(home.dir, '.gemini', 'config'), { recursive: true })
  await writeFile(file(), FOREIGN)
  store = createStore()
  const folders = new RuntimeProjectGroupController({
    getStore: () => store,
    resolveRepo: vi.fn(),
    notifyReposChanged: vi.fn(),
    resolveFolderConnectionId: () => null,
    teardownFolderWorkspacePtys: async () => undefined,
    acquireFileWatcherRemoval: async () => ({ finish: async () => undefined }),
    cleanupRemovedFolderWorkspaceState: vi.fn(),
    emitWorktreeLifecycle: vi.fn()
  } as never)
  bots = new BotController({
    getStore: () => store,
    notifyBotsWritten: vi.fn(),
    createFolderWorkspace: async (input: never) => (await folders.createFolderWorkspace(input)).folderWorkspace,
    deleteFolderWorkspace: async () => undefined,
    deleteBotAutomations: async () => undefined,
    leaveBotGroups: async () => undefined,
    botsRoot: () => botsRootFolder(),
    slackIconsRoot: () => join(testState.dir, 'icons'),
    filesystem: localBotHomeFilesystem,
    forgetBot: vi.fn()
  } as never)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  stop()
  await typedInputHookWritten()
  await closeTestStores()
  await rm(testState.dir, { recursive: true, force: true })
  await rm(home.dir, { recursive: true, force: true })
})

const appStarts = (): void => void (stop = followTypedInputHookRule(store))
const hire = (name: string, agent: 'antigravity' | 'pelago-direct') => bots.create({ name, agent } as never)
/** What a chat does before it starts agy. */
const startChat = async (): Promise<void> => {
  const env = { HOME: home.dir, USERPROFILE: home.dir, GEMINI_API_KEY: 'test' }
  await ANTIGRAVITY_LAUNCH_SPEC.hostBackend.spec.account.prepare?.(env, { method: 'gemini-api-key' }, () => undefined, 'chat')
}
const setSettings = async (updates: Partial<GlobalSettings>): Promise<void> => {
  const settings = store.updateSettings(updates)
  await applyAgentStatusHooksEnabled(settings.agentStatusHooksEnabled !== false, settings, {
    agents: ['antigravity'],
    shouldContinue: (agent) => isAgentStatusHooksEnabledForAgent(store.getSettings(), agent)
  })
}

it('stands there for one employee on Antigravity with default settings, and only it', async () => {
  expect(store.getSettings().pelagoEnabledExternalAgents).toEqual([])
  await hire('Anna', 'antigravity')
  appStarts()
  await startChat()
  expect(await names()).toEqual(['my-gate', ENTRY])
  expect(existsSync(script())).toBe(true)
  const { mtimeMs, ino } = await stat(file())
  stop()
  appStarts()
  await hire('Berta', 'antigravity')
  await startChat()
  expect(await stat(file())).toMatchObject({ mtimeMs, ino })
})

it('leaves the file alone without such an employee', async () => {
  await hire('Anna', 'pelago-direct')
  appStarts()
  await hire('Berta', 'pelago-direct')
  await startChat()
  expect(await text()).toBe(FOREIGN)
  expect(existsSync(script())).toBe(false)
})

it('is there before the first turn of one hired later, and of one who changes to Antigravity', async () => {
  const anna = await hire('Anna', 'pelago-direct')
  appStarts()
  await hire('Berta', 'antigravity')
  await startChat()
  expect(await names()).toEqual(['my-gate', ENTRY])

  await writeFile(file(), FOREIGN)
  stop()
  await bots.delete({ botId: store.getBots().find(({ name }) => name === 'Berta')!.id })
  appStarts()
  await bots.update(anna.id, { agent: 'antigravity' })
  await startChat()
  expect(await names()).toEqual(['my-gate', ENTRY])
})

it('goes with the switch and is not written again by a chat or another hiring', async () => {
  await hire('Anna', 'antigravity')
  appStarts()
  await startChat()
  await setSettings({ agentStatusHooksEnabled: false })
  expect(JSON.parse(await text())).toEqual(JSON.parse(FOREIGN))
  expect(existsSync(script())).toBe(false)
  const before = await text()
  await hire('Berta', 'antigravity')
  await startChat()
  expect(await text()).toBe(before)
  await setSettings({ agentStatusHooksEnabled: true })
  expect(await names()).toEqual(['my-gate', ENTRY])
})

it('goes when the owner turns Antigravity off, not when it only is no enabled agent any more', async () => {
  await hire('Anna', 'antigravity')
  appStarts()
  await setSettings({ pelagoEnabledExternalAgents: ['antigravity'] })
  expect(await names()).toEqual(['my-gate', 'orca-status', ENTRY])
  await setSettings({ pelagoEnabledExternalAgents: [] })
  expect(await names()).toEqual(['my-gate', ENTRY])
  await setSettings({ disabledTuiAgents: ['antigravity'] })
  expect(JSON.parse(await text())).toEqual(JSON.parse(FOREIGN))
})
