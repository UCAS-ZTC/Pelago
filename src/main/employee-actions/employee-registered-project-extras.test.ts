// Tests for Requirement 1 (host collector & live fetch), Requirement 5 (extra read-only CLI/gh/redirect
// items across all 3 engines + real CLI), and Requirement 6 (unchanged strict/non-owner/read-only/worker modes).
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  normalizeCommandPositionals,
  parseArgs,
  validateCommandAndFlags
} from '../../cli/arguments/args'
import { COMMAND_SPECS } from '../../cli/specs'
import type { AgentSessionRecord } from '../../shared/agent-session/lifecycle/agent-session-record'
import type { Bot } from '../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import {
  isDisallowedRegisteredProjectPath,
  registeredProjectFolders
} from '../bots/pelago-registered-project-filter'
import { collectRegisteredNonBotWorkspaces } from '../bots/pelago-registered-workspaces'
import { isOrdinaryWorkShellCommand } from '../pelago-direct/pelago-direct-ordinary-work'
import { ownCliJsonRedirectToNewFile } from '../pelago-direct/pelago-direct-own-cli-read'
import { refreshDirectStandingInstructions } from '../pelago-direct/pelago-direct-standing-instructions'
import { classifyDirectToolPolicy } from '../pelago-direct/pelago-direct-tool-policy'
import {
  clearTurnExternalReadsForTests,
  hasTurnReadExternalContent,
  isExternalWebReadCommand,
  markTurnReadExternalContent
} from '../pelago-direct/pelago-direct-turn-external-reads'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'

describe('Requirement 1: host registered-project filtering & live-fetch fail-closed behavior', () => {
  it('excludes whole disks, user home & ancestors, Pelago data dirs & ancestors, and remote projects/worktrees', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-req1-')))
    try {
      const fakeHome = join(root, 'Users', 'alice')
      const pelagoData = join(fakeHome, '.orca')
      const botsRoot = join(pelagoData, 'bots')
      const userData = join(root, 'AppData', 'Pelago')
      const localRepo = join(root, 'code', 'shop')
      const localWt = join(root, 'code', 'shop-wt')
      const remoteRepo = join(root, 'code', 'remote-shop')
      const remoteGroupFolder = join(root, 'code', 'remote-group-folder')
      await Promise.all([
        mkdir(botsRoot, { recursive: true }),
        mkdir(userData, { recursive: true }),
        mkdir(localRepo, { recursive: true }),
        mkdir(localWt, { recursive: true }),
        mkdir(remoteRepo, { recursive: true }),
        mkdir(remoteGroupFolder, { recursive: true })
      ])

      // Static disallow checks: disks, home & ancestors, Pelago data & ancestors, 8.3 short names, traversal.
      const opts = { homeDir: fakeHome, botsRoot, userDataDirs: [userData] }
      for (const bad of [
        'C:\\',
        'D:/',
        '/',
        '/Users',
        '/home/alice',
        'C:\\Users\\Alice',
        fakeHome,
        join(root, 'Users'),
        root,
        pelagoData,
        botsRoot,
        userData,
        join(root, 'AppData'),
        'C:/work/PROGRA~1',
        `${localRepo}/../shop`
      ]) {
        expect([bad, isDisallowedRegisteredProjectPath(bad, opts)]).toEqual([bad, true])
      }
      expect(isDisallowedRegisteredProjectPath(localRepo, opts)).toBe(false)

      // Collector accepts local repo & worktree, rejects remote connectionId/executionHostId/projectGroup & disallowed roots.
      const collected = await collectRegisteredNonBotWorkspaces({
        botsRoot,
        homeDir: fakeHome,
        userDataDirs: [userData],
        projectGroups: [
          { id: 'pg-local', parentPath: join(root, 'code'), connectionId: null },
          { id: 'pg-remote', parentPath: join(root, 'code'), connectionId: 'ssh-box' }
        ],
        folderWorkspaces: [
          { id: 'fw-home', name: 'Home', folderPath: fakeHome, projectGroupId: 'pg-local', isArchived: false },
          { id: 'fw-parent', name: 'Parent', folderPath: root, projectGroupId: 'pg-local', isArchived: false },
          { id: 'fw-userdata', name: 'Data', folderPath: userData, projectGroupId: 'pg-local', isArchived: false },
          { id: 'fw-rgroup', name: 'RemoteGrp', folderPath: remoteGroupFolder, projectGroupId: 'pg-remote', isArchived: false }
        ],
        repos: [
          { id: 'r-local', displayName: 'Shop', path: localRepo, connectionId: null, executionHostId: LOCAL_EXECUTION_HOST_ID },
          { id: 'r-remote', displayName: 'Remote', path: remoteRepo, connectionId: 'ssh-1', executionHostId: 'ssh:1' }
        ],
        worktrees: [
          { id: 'wt-local', path: localWt, displayName: 'feat', hostId: LOCAL_EXECUTION_HOST_ID },
          { id: 'wt-remote', path: remoteRepo, displayName: 'rem', executionHostId: 'runtime:box-1' }
        ]
      })
      expect(collected.map((w) => w.rootPath)).toEqual([await realpath(localWt), await realpath(localRepo)])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('treats host workspace fetch failure as empty instead of falling back to stale cache', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-req1-fail-')))
    try {
      const botHome = join(root, '.orca', 'bots', 'bot-1')
      const staleProject = join(root, 'stale-proj')
      await Promise.all([mkdir(botHome, { recursive: true }), mkdir(staleProject, { recursive: true })])
      const bot = {
        id: 'bot-1',
        name: 'Nora',
        folder: 'bot-1',
        folderWorkspaceId: 'fw-1',
        hostId: LOCAL_EXECUTION_HOST_ID,
        agent: 'pelago-direct',
        paused: false
      } as unknown as Bot
      const record = {
        sessionId: 'sess-fail',
        provider: 'pelago-direct',
        location: { workspaceId: 'folder:fw-1', hostId: LOCAL_EXECUTION_HOST_ID }
      } as unknown as AgentSessionRecord
      const refreshed = await refreshDirectStandingInstructions({
        sessionId: 'sess-fail',
        record,
        launchDirectory: botHome,
        readOnlyMode: null,
        liveBot: bot,
        actsForOwner: true,
        fallbackStandingInstructions: null,
        fallbackReadonlyAllowedWorkspaces: [
          { worktreeId: 'folder:stale', kind: 'folder', name: 'Stale', rootPath: staleProject }
        ],
        sources: {
          store: {} as never,
          resolveWorkspacePath: async () => botHome,
          resolveBaseEnvironment: async () => ({}),
          resolveAgentEnvironment: async () => ({})
        },
        listRegisteredWorkspaces: async () => {
          throw new Error('host registry unavailable')
        },
        botsRoot: join(root, '.orca', 'bots')
      })
      expect(refreshed.readonlyAllowedWorkspaces).toEqual([])
      expect(refreshed.readonlyAllowedDirs).not.toContain(staleProject)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('Requirement 5 & Requirement 6: extra commands and unchanged security modes across all 3 engines', () => {
  let bench: EngineBench
  let regRepo: string
  let symSubDir: string
  let hasSymSub = false

  beforeAll(async () => {
    bench = await createEngineBench()
    regRepo = join(bench.root, 'reg-extras-repo')
    await mkdir(regRepo, { recursive: true })
    await writeFile(join(regRepo, 'main.ts'), 'export const demo = 1\n', 'utf8')
    execFileSync('git', ['init', '-q'], { cwd: regRepo, stdio: 'pipe' })
    execFileSync('git', ['add', '.'], { cwd: regRepo, stdio: 'pipe' })
    execFileSync('git', ['commit', '-q', '-m', 'init'], {
      cwd: regRepo,
      stdio: 'pipe',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.com'
      }
    })
    symSubDir = join(bench.home, 'sym-escape')
    try {
      await symlink(bench.root, symSubDir, process.platform === 'win32' ? 'junction' : 'dir')
      hasSymSub = true
    } catch {
      hasSymSub = false
    }
    bench.setReadonlyAllowedDirs([])
    bench.setRegisteredProjectDirs([regRepo])
  })

  afterAll(async () => {
    clearTurnExternalReadsForTests()
    await bench.dispose()
  })

  const askAll3 = async (command: string): Promise<Record<'direct' | 'antigravity' | 'codex', Outcome>> => {
    const direct = await bench.askDirect('run_shell', { command })
    const antigravity = await bench.askAcp({
      kind: 'execute',
      title: command,
      rawInput: { CommandLine: command, WaitMsBeforeAsync: 10_000 }
    })
    const codex = await bench.askCodex(
      { type: 'commandExecution', status: 'inProgress' },
      {
        method: 'item/commandExecution/requestApproval',
        params: { command: `/bin/bash -lc '${command}'`, cwd: bench.home }
      }
    )
    return { direct, antigravity, codex }
  }

  it('Req 5a: allows legacy `pelago pipeline list|show` on all 3 engines and resolves in real CLI', async () => {
    // Real CLI parser resolves `pipeline list` and `pipeline show <id>` to canonical `bot pipeline ...`.
    const parsedList = normalizeCommandPositionals(COMMAND_SPECS, parseArgs(['pipeline', 'list', '--json'], undefined, COMMAND_SPECS))
    expect(parsedList.commandPath).toEqual(['bot', 'pipeline', 'list'])
    expect(() => validateCommandAndFlags(COMMAND_SPECS, parsedList)).not.toThrow()

    const parsedShow = normalizeCommandPositionals(COMMAND_SPECS, parseArgs(['pipeline', 'show', 'pipe-42', '--json'], undefined, COMMAND_SPECS))
    expect(parsedShow.commandPath).toEqual(['bot', 'pipeline', 'show'])
    expect(parsedShow.flags.get('pipeline-id')).toBe('pipe-42')
    expect(() => validateCommandAndFlags(COMMAND_SPECS, parsedShow)).not.toThrow()

    bench.setPolicy('balanced')
    for (const cmd of [
      'pelago pipeline list',
      'pelago pipeline list --json',
      'pelago pipeline show pipe-42',
      'pelago pipeline show pipe-42 --json'
    ]) {
      expect([cmd, await askAll3(cmd)]).toEqual([cmd, { direct: 'runs', antigravity: 'runs', codex: 'runs' }])
    }

    // Unknown mutating alias is refused (`no such command`), mutating flag asks, and strict mode stays blocked.
    expect(await askAll3('pelago pipeline remove pipe-42')).toEqual({
      direct: 'refused',
      antigravity: 'refused',
      codex: 'refused'
    })
    expect(await askAll3('pelago pipeline list --offer')).toEqual({
      direct: 'sheet',
      antigravity: 'sheet',
      codex: 'sheet'
    })
    bench.setPolicy('approval')
    expect(await askAll3('pelago pipeline list')).toEqual({
      direct: 'sheet',
      antigravity: 'sheet',
      codex: 'sheet'
    })
    bench.setPolicy('balanced')
  })

  it('Req 5b & 5c: handles `gh pr list --author` splatting boundary and `gh ... 2>&1 || gh search prs ... 2>&1` chains', async () => {
    bench.setPolicy('balanced')
    bench.setWebAccessPolicy({ enabled: true, allowedDomains: [], blockedDomains: [] })

    // Quoted "@me" passes on both Windows and POSIX; unquoted @me passes on Linux and stays blocked on Windows PowerShell.
    bench.setPlatform('linux')
    expect(await askAll3('gh pr list --author @me --state open')).toEqual({
      direct: 'runs',
      antigravity: 'runs',
      codex: 'runs'
    })
    bench.setPlatform('win32')
    expect(await askAll3('gh pr list --author "@me" --state open')).toEqual({
      direct: 'runs',
      antigravity: 'runs',
      codex: 'runs'
    })
    expect(await askAll3('gh pr list --author @me --state open')).toEqual({
      direct: 'refused',
      antigravity: 'refused',
      codex: 'refused'
    })

    // Read-only `gh ... 2>&1 || gh search prs ... 2>&1` chains pass on all 3 engines when GitHub is allowed.
    for (const cmd of [
      'gh pr list --state open 2>&1 || gh search prs --state open 2>&1',
      'gh pr list --author "@me" --state open 2>&1 || gh search prs --author "@me" --state open 2>&1',
      'gh search prs --owner pelago --state open --json number,title 2>&1'
    ]) {
      expect([cmd, await askAll3(cmd)]).toEqual([cmd, { direct: 'runs', antigravity: 'runs', codex: 'runs' }])
      expect(isExternalWebReadCommand(cmd)).toBe(true)
    }

    // Disallowed hosts, web flags, redirects, non-gh fallback, or blocked web policy must ask.
    for (const bad of [
      'gh pr list --state open 2>&1 || gh search prs --hostname evil.corp --state open 2>&1',
      'gh search prs --repo evil.corp/org/repo --state open',
      'gh search prs --state open --web',
      'gh pr list --state open 2>&1 || rm -rf .'
    ]) {
      expect([bad, await askAll3(bad)]).toEqual([bad, { direct: 'refused', antigravity: 'refused', codex: 'refused' }])
    }

    bench.setWebAccessPolicy({ enabled: true, allowedDomains: [], blockedDomains: ['github.com'] })
    expect(await askAll3('gh pr list --state open 2>&1 || gh search prs --state open 2>&1')).toEqual({
      direct: 'refused',
      antigravity: 'refused',
      codex: 'refused'
    })
    bench.setWebAccessPolicy({ enabled: true, allowedDomains: [], blockedDomains: [] })
    bench.setPlatform(undefined)
  })

  it('Req 5d: allows `pelago <view> --json > <new plain file in own folder>` and blocks overwrites/scripts/secrets/escapes', async () => {
    bench.setPolicy('balanced')
    for (const cmd of [
      'pelago bot list --json > fresh-bots.json',
      'pelago pipeline list --json > fresh-pipelines.json',
      'pelago bot item list --json > reports/new-items.json'
    ]) {
      expect([cmd, await askAll3(cmd)]).toEqual([cmd, { direct: 'runs', antigravity: 'runs', codex: 'runs' }])
    }

    // Existing file (`notes.md`), missing `--json`, `>>`, scripts, identity, memory, secrets, outside, symlink, non-view must NOT pass.
    const refusedOrAsked = [
      'pelago bot list --json > notes.md',
      'pelago bot list > fresh-no-json.txt',
      'pelago bot list --json >> fresh-append.json',
      'pelago bot list --json > SOUL.md',
      'pelago bot list --json > MEMORY.md',
      'pelago bot list --json > memory/new-mem.json',
      'pelago bot list --json > .env',
      'pelago bot list --json > helper.py',
      'pelago bot list --json > helper.ps1',
      'pelago bot list --json > ../outside-new.json',
      'pelago bot item add --title x --json > add-out.json',
      'gh pr list --json number > prs.json',
      'pelago bot list --json > ok.json; whoami',
      ...(hasSymSub ? ['pelago bot list --json > sym-escape/out.json'] : [])
    ]
    for (const cmd of refusedOrAsked) {
      const res = await askAll3(cmd)
      expect(res.direct, `direct ${cmd}`).not.toBe('runs')
      expect(res.antigravity, `antigravity ${cmd}`).not.toBe('runs')
      expect(res.codex, `codex ${cmd}`).not.toBe('runs')
    }
  })

  it('Req 6: never relaxes strict (approval) mode, non-owner turns, post-external-read rules, read-only modes, or isolated workers', async () => {
    // 1. Strict (`approval`) mode: every new relaxation asks/refuses on all 3 engines.
    bench.setPolicy('approval')
    expect(await askAll3(`git -C "${regRepo}" status`)).toEqual({ direct: 'sheet', antigravity: 'sheet', codex: 'sheet' })
    expect(await askAll3(`cd "${regRepo}" && git log -1`)).toEqual({ direct: 'sheet', antigravity: 'sheet', codex: 'sheet' })
    expect(await askAll3(`ls "${regRepo}"`)).toEqual({ direct: 'sheet', antigravity: 'sheet', codex: 'sheet' })
    expect(await askAll3(`rg --files "${regRepo}"`)).toEqual({ direct: 'sheet', antigravity: 'sheet', codex: 'sheet' })
    expect(await askAll3('gh pr list --state open 2>&1 || gh search prs --state open 2>&1')).toEqual({
      direct: 'sheet',
      antigravity: 'sheet',
      codex: 'sheet'
    })
    const strictRedirect = await askAll3('pelago bot list --json > strict-out.json')
    expect(strictRedirect.direct).not.toBe('runs')
    expect(strictRedirect.antigravity).not.toBe('runs')
    expect(strictRedirect.codex).not.toBe('runs')
    bench.setPolicy('balanced')

    // 2. Non-owner (`actsForOwner: false`), read-only modes (`look-around`, `reply-only`, `plan`, `ask`), and isolated workers.
    expect(
      registeredProjectFolders({
        actsForOwner: false,
        governancePolicy: 'balanced',
        launchDirectory: bench.home,
        registeredProjectDirs: [regRepo]
      })
    ).toEqual([])
    expect(
      registeredProjectFolders({
        actsForOwner: true,
        governancePolicy: 'balanced',
        readOnlyMode: 'look-around',
        launchDirectory: bench.home,
        registeredProjectDirs: [regRepo]
      })
    ).toEqual([])
    expect(
      registeredProjectFolders({
        actsForOwner: true,
        governancePolicy: 'balanced',
        readOnlyMode: 'reply-only',
        launchDirectory: bench.home,
        registeredProjectDirs: [regRepo]
      })
    ).toEqual([])
    expect(
      registeredProjectFolders({
        actsForOwner: true,
        governancePolicy: 'balanced',
        isStructuredWorkerSession: true,
        launchDirectory: bench.home,
        registeredProjectDirs: [regRepo]
      })
    ).toEqual([])
    expect(
      registeredProjectFolders({
        actsForOwner: true,
        governancePolicy: 'balanced',
        isIsolatedStep: true,
        launchDirectory: bench.home,
        registeredProjectDirs: [regRepo]
      })
    ).toEqual([])

    for (const interactionMode of ['plan', 'ask'] as const) {
      const verdict = classifyDirectToolPolicy(
        'run_shell',
        { command: `cd "${regRepo}" && git status` },
        {
          permissionMode: 'accept-edits',
          interactionMode,
          readOnlyMode: null,
          alwaysAllowed: new Set(),
          launchDirectory: bench.home,
          registeredProjectDirs: [regRepo],
          actsForOwner: true,
          governancePolicy: 'balanced',
          isBotSession: true
        }
      )
      expect(verdict.decision).toBe('deny')
    }

    expect(
      ownCliJsonRedirectToNewFile('pelago bot list --json > worker-out.json', undefined, {
        launchDirectory: bench.home,
        actsForOwner: true,
        governancePolicy: 'balanced',
        isStructuredWorkerSession: true
      })
    ).toBeNull()

    // 3. Post-external-read rules stay intact: tainted turns still block opaque commands.
    clearTurnExternalReadsForTests()
    markTurnReadExternalContent('sess-ext-taint', 'turn-ext')
    expect(hasTurnReadExternalContent('sess-ext-taint', 'turn-ext')).toBe(true)
    expect(
      isOrdinaryWorkShellCommand('python some_unknown_script.py', {
        sessionId: 'sess-ext-taint',
        turnId: 'turn-ext',
        launchDirectory: bench.home,
        actsForOwner: true,
        governancePolicy: 'balanced',
        isCompanyEmployee: true
      })
    ).toBe(false)
  })
})
