// Hooks in other programs after the move: the installers put the new folder in the place of the old one,
// so no hook runs twice. The files must look as if Pelago had been installed with the new folder at once.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { setAppEnvironment } from '../../shared/app-lifecycle/app-environment'
import { antigravityHookService } from '../antigravity/hook-service'
import { claudeHookService } from '../claude/hook-service'
import { isOwnedManagedHookCommand } from '../agent-hooks/installation/commands/managed-hook-command-ownership'
import { buildCodexHookCommand } from '../codex/hooks/definitions/codex-hook-command-form'
import { buildCodexManagedHook } from '../codex/hooks/definitions/codex-hook-definition'
import { planRealHomeCodexHookEntries } from '../codex/hooks/reconciliation/codex-real-home-hook-entry-plan'
import { reconcileCodexHookEntriesInHome } from '../codex/hooks/reconciliation/codex-real-home-hook-install'
import type { CodexHookHome } from '../codex/trust/hooks/codex-hook-orca-approvals'
import type { CodexHookHashes } from '../codex/trust/hooks/codex-hook-trust-derivation'
import { codebuddyHookService } from '../codebuddy/hook-service'
import { copilotHookService } from '../copilot/hook-service'
import { cursorHookService } from '../cursor/hook-service'
import {
  installPelagoDataPlacesForTests,
  type PelagoDataPlacesDecision
} from '../data-places/data-places-in-force'
import { devinHookService } from '../devin/hook-service'
import { droidHookService } from '../droid/hook-service'
import { grokHookService } from '../grok/hook-service'
import { hermesHookService } from '../hermes/hook-service'
import { kimiHookService } from '../kimi/hook-service'
import { kiroHookService } from '../kiro/hook-service'
import { museHookService } from '../muse/hook-service'
import { qoderHookService } from '../qoder/hook-service'
import { qwenCodeHookService } from '../qwen-code/hook-service'
import { zcodeHookService } from '../zcode/hook-service'
import { quietControl } from './data-move-control'
import { realDataMoveDisk } from './data-move-disk'
import { noKeys } from './data-move-keys'
import { dataMovePlan } from './data-move-plan'
import { visitDataMove } from './data-move-session'

const SERVICES = {
  antigravityHookService,
  claudeHookService,
  codebuddyHookService,
  copilotHookService,
  cursorHookService,
  devinHookService,
  droidHookService,
  grokHookService,
  hermesHookService,
  kimiHookService,
  kiroHookService,
  museHookService,
  qoderHookService,
  qwenCodeHookService,
  zcodeHookService
}

let root = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'hooks-moved-'))
})
afterEach(() => {
  installPelagoDataPlacesForTests(null)
  vi.unstubAllEnvs()
  rmSync(root, { recursive: true, force: true })
})

function live(home: string, pair: 'old' | 'new'): void {
  mkdirSync(home, { recursive: true })
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  const data = join(home, pair === 'old' ? 'Orca' : 'Pelago')
  mkdirSync(data, { recursive: true })
  vi.stubEnv('ORCA_USER_DATA_PATH', data)
  setAppEnvironment({
    getPath: (name) => (name === 'userData' ? data : home),
    getAppPath: () => home,
    getVersion: () => '0.2.25',
    isPackaged: () => false,
    onWillQuit: () => {},
    exit: () => {},
    getAppMetrics: () => []
  })
  const decision: PelagoDataPlacesDecision = {
    pair,
    homeDir: home,
    appDataDir: home,
    reason: pair === 'old' ? 'old-data' : 'mark'
  }
  installPelagoDataPlacesForTests(decision)
}

/** The files of the other programs, with the home folder written as `~`. */
function otherPrograms(home: string): Record<string, string> {
  return Object.fromEntries(
    readdirSync(home, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map(
        (path) => [relative(home, path), readFileSync(path, 'utf8').replaceAll(home, '~')] as const
      )
      .filter(([name]) => !/^(?:\.orca|\.pelago|Orca|Pelago)\/|\.bak$/.test(name))
      .sort(([left], [right]) => left.localeCompare(right))
  )
}

it.each(Object.entries(SERVICES))('%s', async (_name, service) => {
  const fresh = join(root, 'fresh')
  live(fresh, 'new')
  await service.install()
  const wanted = otherPrograms(fresh)
  expect(Object.keys(wanted).length).toBeGreaterThan(0)

  const moved = join(root, 'moved')
  live(moved, 'old')
  await service.install()
  // Hermes is the one that finds its script without a path.
  const namesFolder = JSON.stringify(wanted).includes('.pelago')
  expect(namesFolder).toBe(JSON.stringify(otherPrograms(moved)).includes('.orca'))
  live(moved, 'new')
  await service.install()
  expect(otherPrograms(moved)).toEqual(wanted)
  expect(JSON.stringify(wanted)).not.toMatch(/\.orca[\\/]/)
})

const HASHES: CodexHookHashes = {
  session_start: `sha256:${'1'.repeat(64)}`,
  stop: `sha256:${'2'.repeat(64)}`
}
/** What the app asks for while it starts. */
const AT_START = { hashes: HASHES, isEnabled: () => true, convertOlderForms: true }

it.each([
  ['in its own folder', ['.codex'], ['.codex']],
  [
    'of an account inside Pelago',
    ['Orca', 'codex-accounts', 'a', 'home'],
    ['Pelago', 'codex-accounts', 'a', 'home']
  ]
])(
  'Codex %s has one hook per event and no approval for a file that is gone',
  async (_name, from, to) => {
    const home = join(root, 'home')
    const codex = (parts: string[]): CodexHookHome => {
      const homePath = join(home, ...parts)
      const hooksJsonPath = join(homePath, 'hooks.json')
      return {
        homePath,
        hooksJsonPath,
        tomlPath: join(homePath, 'config.toml'),
        keySourcePaths: [hooksJsonPath]
      }
    }
    live(home, 'old')
    mkdirSync(codex(from).homePath, { recursive: true })
    await reconcileCodexHookEntriesInHome(codex(from), AT_START)
    const before = readFileSync(codex(from).hooksJsonPath, 'utf8')
    expect(before).toContain('.orca')
    rmSync(join(home, 'Pelago'), { recursive: true, force: true })
    await visitDataMove({
      plan: dataMovePlan({
        fromHome: join(home, '.orca'),
        fromData: join(home, 'Orca'),
        toHome: join(home, '.pelago'),
        toData: join(home, 'Pelago')
      }),
      disk: realDataMoveDisk,
      keys: noKeys,
      volumes: async () => 'ok',
      control: quietControl,
      now: () => new Date(),
      openOneKey: async () => 'nothing-sealed',
      takeOrcaData: true
    })
    live(home, 'new')
    await reconcileCodexHookEntriesInHome(codex(to), AT_START)
    const after = readFileSync(codex(to).hooksJsonPath, 'utf8')
    // The bytes of this command are frozen outside Windows, where the folder keeps its name.
    expect(after).toBe(before)
    const approvals = readFileSync(codex(to).tomlPath, 'utf8')
    expect(approvals).not.toMatch(/\/Orca\//)
    expect(approvals.match(/trusted_hash/g)).toHaveLength(2)
  }
)

it('Codex on Windows: the command with the old folder is exchanged, not doubled', () => {
  const command = (folder: string) =>
    buildCodexHookCommand(`C:\\Users\\mei\\${folder}\\agent-hooks\\codex-hook.cmd`, 'win32', {})
  const mine = { hooks: [{ type: 'command' as const, command: 'notify-me' }] }
  const plan = planRealHomeCodexHookEntries({
    hooks: { Stop: [mine, { hooks: [buildCodexManagedHook(command('.orca'), 'Stop')] }] },
    sourcePath: 'C:\\Users\\mei\\.codex\\hooks.json',
    material: { events: ['Stop'], command: command('.pelago') },
    isOrcaCommand: (text) =>
      isOwnedManagedHookCommand(text ?? '', new Set(['codex-hook.cmd']), 'codex'),
    convertOlderForms: true
  })
  expect(plan.kind).toBe('settle')
  expect(plan.hooks.Stop).toEqual([
    mine,
    { hooks: [buildCodexManagedHook(command('.pelago'), 'Stop')] }
  ])
})
