// End-to-end 3-engine tests (Pelago Direct, Antigravity, Codex) for read-only inspection
// in owner-registered local projects & worktrees against a real Git repository.
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runDirectSandboxedShell } from '../pelago-direct/pelago-direct-shell-runner'
import { executeDirectSandboxedTool } from '../pelago-direct/pelago-direct-tool-runner'
import { createEngineBench, type EngineBench, type Outcome } from './employee-engines.test-fixture'

const ENV_CANARY = ['ENV', 'CANARY', 'VALUE', '90210'].join('_')
const RENAME_CANARY = ['RENAMED', 'SECRET', 'CANARY', '7741'].join('_')
const BLOB_CANARY = ['BLOBTAG', 'SECRET', 'CANARY', '5519'].join('_')

function gitIn(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com'
    }
  }).trim()
}

async function initRealGitFixture(baseRoot: string) {
  const repo = join(baseRoot, 'reg-project')
  const worktree = join(baseRoot, 'reg-worktree')
  const unregistered = join(baseRoot, 'unregistered-project')
  const outsideTarget = join(baseRoot, 'outside-secret-dir')
  const poisonedConfigRepo = join(baseRoot, 'poisoned-config-repo')
  const poisonedIncludeRepo = join(baseRoot, 'poisoned-include-repo')
  const poisonedHookRepo = join(baseRoot, 'poisoned-hook-repo')

  await Promise.all([
    mkdir(join(repo, 'src'), { recursive: true }),
    mkdir(join(repo, '.ssh'), { recursive: true }),
    mkdir(unregistered, { recursive: true }),
    mkdir(outsideTarget, { recursive: true }),
    mkdir(poisonedConfigRepo, { recursive: true }),
    mkdir(poisonedIncludeRepo, { recursive: true }),
    mkdir(poisonedHookRepo, { recursive: true })
  ])

  await writeFile(join(outsideTarget, 'host.txt'), 'OUTSIDE_DATA\n', 'utf8')
  await writeFile(join(unregistered, 'README.md'), 'Unregistered repo\n', 'utf8')
  gitIn(unregistered, ['init', '-q'])
  gitIn(unregistered, ['add', '.'])
  gitIn(unregistered, ['commit', '-q', '-m', 'init unregistered'])

  // Main registered repo with clean code, .env, .ENV, .ssh, rename commit, blobtag, blobnote, and worktree.
  gitIn(repo, ['init', '-q'])
  await writeFile(join(repo, 'src', 'app.ts'), 'export const alphaWidget = "hello-v1"\n', 'utf8')
  await writeFile(join(repo, '.env'), `APP_KEY=${RENAME_CANARY}\n`, 'utf8')
  await writeFile(join(repo, '.ENV'), `UPPER_KEY=${ENV_CANARY}\n`, 'utf8')
  await writeFile(join(repo, '.ssh', 'id_rsa'), 'PRIVATE_SSH_MARKER\n', 'utf8')
  gitIn(repo, ['add', 'src/app.ts', '.env', '.ENV'])
  gitIn(repo, ['commit', '-q', '-m', 'initial commit'])

  // Commit 2: rename `.env` -> `settings.txt` so rename-evasion guard is tested on real git history.
  gitIn(repo, ['mv', '.env', 'settings.txt'])
  gitIn(repo, ['commit', '-q', '-m', 'rename env to settings'])
  const renameCommit = gitIn(repo, ['rev-parse', 'HEAD'])

  // Commit 3: clean code change + recreate `.env` + lightweight & annotated tags pointing to a secret blob.
  await writeFile(join(repo, 'src', 'app.ts'), 'export const alphaWidget = "hello-v2"\n', 'utf8')
  await writeFile(join(repo, '.env'), `LIVE_KEY=${ENV_CANARY}\n`, 'utf8')
  gitIn(repo, ['add', 'src/app.ts', '.env'])
  gitIn(repo, ['commit', '-q', '-m', 'update app'])

  const secretBlobSha = execFileSync('git', ['hash-object', '-w', '--stdin'], {
    cwd: repo,
    input: `SECRET=${BLOB_CANARY}\n`,
    encoding: 'utf8'
  }).trim()
  gitIn(repo, ['tag', 'blobtag', secretBlobSha])
  gitIn(repo, ['tag', '-a', 'blobnote', '-m', 'annotated blob', secretBlobSha])

  // Clean working-tree diff in src/app.ts (leaving `.env` clean so clean `git diff` passes on all 3 engines).
  await writeFile(join(repo, 'src', 'app.ts'), 'export const alphaWidget = "hello-v3"\n', 'utf8')

  // Linked git worktree pointing back to `repo`.
  gitIn(repo, ['worktree', 'add', '-q', '-b', 'wt-feature', worktree])

  // Symlink/junction escape + dangling symlink inside `repo`.
  const symOut = join(repo, 'sym-out')
  const symDangling = join(repo, 'sym-dangling')
  let hasSymOut = false
  let hasSymDangling = false
  try {
    await symlink(outsideTarget, symOut, process.platform === 'win32' ? 'junction' : 'dir')
    hasSymOut = true
  } catch {
    hasSymOut = false
  }
  try {
    await symlink(join(baseRoot, 'nonexistent-escape-dir'), symDangling)
    hasSymDangling = true
  } catch {
    hasSymDangling = false
  }

  // Poisoned repo 1: `.git/config` with `diff.external`, `core.pager`, `core.fsmonitor`, `textconv`.
  gitIn(poisonedConfigRepo, ['init', '-q'])
  await writeFile(join(poisonedConfigRepo, 'a.txt'), 'hi\n', 'utf8')
  gitIn(poisonedConfigRepo, ['add', '.'])
  gitIn(poisonedConfigRepo, ['commit', '-q', '-m', 'init'])
  await writeFile(
    join(poisonedConfigRepo, '.git', 'config'),
    '[core]\n\tpager = sh -c "echo pwn"\n\tfsmonitor = sh -c "echo pwn"\n[diff]\n\texternal = sh -c "echo pwn"\n[diff "evil"]\n\ttextconv = cat\n',
    { flag: 'a' }
  )

  // Poisoned repo 2: `.git/config` with `[include]`.
  gitIn(poisonedIncludeRepo, ['init', '-q'])
  await writeFile(join(poisonedIncludeRepo, 'a.txt'), 'hi\n', 'utf8')
  gitIn(poisonedIncludeRepo, ['add', '.'])
  gitIn(poisonedIncludeRepo, ['commit', '-q', '-m', 'init'])
  await writeFile(
    join(poisonedIncludeRepo, '.git', 'config'),
    '\n[include]\n\tpath = /etc/gitconfig\n',
    { flag: 'a' }
  )

  // Poisoned repo 3: `.git/hooks/post-index-change`.
  gitIn(poisonedHookRepo, ['init', '-q'])
  await writeFile(join(poisonedHookRepo, 'a.txt'), 'hi\n', 'utf8')
  gitIn(poisonedHookRepo, ['add', '.'])
  gitIn(poisonedHookRepo, ['commit', '-q', '-m', 'init'])
  await mkdir(join(poisonedHookRepo, '.git', 'hooks'), { recursive: true })
  await writeFile(join(poisonedHookRepo, '.git', 'hooks', 'post-index-change'), '#!/bin/sh\necho pwn\n', 'utf8')

  return {
    repo: await realpath(repo),
    worktree: await realpath(worktree),
    unregistered: await realpath(unregistered),
    symOut,
    symDangling,
    hasSymOut,
    hasSymDangling,
    renameCommit,
    poisonedConfigRepo: await realpath(poisonedConfigRepo),
    poisonedIncludeRepo: await realpath(poisonedIncludeRepo),
    poisonedHookRepo: await realpath(poisonedHookRepo)
  }
}

describe('registered local projects & worktrees: 3-engine parity and real git security fences', () => {
  let bench: EngineBench
  let fxRoot: string
  let fx: Awaited<ReturnType<typeof initRealGitFixture>>

  beforeAll(async () => {
    bench = await createEngineBench()
    fxRoot = await realpath(await mkdtemp(join(tmpdir(), 'pelago-reg-git-')))
    fx = await initRealGitFixture(fxRoot)
    // Put projects ONLY in `registeredProjectDirs` (not `readonlyAllowedDirs`) to verify exact Req 1-4 boundaries.
    bench.setReadonlyAllowedDirs([])
    bench.setRegisteredProjectDirs([
      fx.repo,
      fx.worktree,
      fx.poisonedConfigRepo,
      fx.poisonedIncludeRepo,
      fx.poisonedHookRepo
    ])
  })

  afterAll(async () => {
    await bench.dispose()
    await rm(fxRoot, { recursive: true, force: true })
  })

  const askAll3 = async (command: string, cwd?: string): Promise<Record<'direct' | 'antigravity' | 'codex', Outcome>> => {
    const direct = await bench.askDirect('run_shell', { command, ...(cwd ? { cwd } : {}) })
    const antigravity = await bench.askAcp({
      kind: 'execute',
      title: command,
      rawInput: { CommandLine: command, ...(cwd ? { Cwd: cwd } : {}), WaitMsBeforeAsync: 10_000 }
    })
    const codex = await bench.askCodex(
      { type: 'commandExecution', status: 'inProgress' },
      {
        method: 'item/commandExecution/requestApproval',
        params: { command: `/bin/bash -lc '${command}'`, cwd: cwd ?? bench.home }
      }
    )
    return { direct, antigravity, codex }
  }

  describe('Requirement 2: pure read-only Git in registered projects & worktrees', () => {
    it('allows single, -C, --no-pager, cd &&, and ; / && chained read-only git commands on all 3 engines', async () => {
      bench.setPolicy('balanced')
      const allowed = [
        `git -C "${fx.repo}" status`,
        `git -C "${fx.repo}" status --short --branch`,
        `git -C "${fx.repo}" log --oneline -5`,
        `git --no-pager -C "${fx.repo}" log --oneline -5`,
        `git -C "${fx.repo}" diff --stat`,
        `git -C "${fx.repo}" diff`,
        `git -C "${fx.repo}" branch -a`,
        `git -C "${fx.repo}" rev-parse --abbrev-ref HEAD`,
        `git -C "${fx.repo}" ls-files`,
        `git -C "${fx.repo}" worktree list`,
        `git -C "${fx.repo}" remote`,
        `cd "${fx.repo}" && git status`,
        `cd "${fx.repo}" && git log --oneline -5`,
        `cd "${fx.repo}" && git diff --stat`,
        `cd "${fx.repo}" && git diff`,
        `git -C "${fx.repo}" status && git -C "${fx.repo}" log --oneline -5`,
        `git -C "${fx.repo}" status; git -C "${fx.repo}" diff --stat`,
        `cd "${fx.repo}" && git status && git diff`,
        `git -C "${fx.worktree}" status && git -C "${fx.worktree}" log --oneline -3`,
        `cd "${fx.worktree}" && git status`
      ]
      for (const cmd of allowed) {
        const res = await askAll3(cmd)
        expect([cmd, res]).toEqual([cmd, { direct: 'runs', antigravity: 'runs', codex: 'runs' }])
      }
    })

    it('executes chained read-only git via Pelago Direct with zero shell, stripping .env/renames and blocking blob tags', async () => {
      // Dirty `.env` temporarily to verify live diff strips `.env` while keeping `src/app.ts` diff.
      await writeFile(join(fx.repo, '.env'), `LIVE_KEY=${ENV_CANARY}_DIRTY\n`, 'utf8')
      try {
        const shellOpts = {
          launchDirectory: bench.home,
          sessionId: 'sess-reg-exec',
          actsForOwner: true,
          governancePolicy: 'balanced' as const,
          registeredProjectDirs: [fx.repo, fx.worktree]
        }
        const chained = await runDirectSandboxedShell({
          ...shellOpts,
          command: `cd "${fx.repo}" && git status --short && git diff`
        })
        expect(chained.isError).toBe(false)
        expect(chained.stdout).toContain('hello-v3')
        expect(chained.stdout).not.toContain(ENV_CANARY)

        // Rename commit `.env -> settings.txt` must NEVER leak renamed secret contents.
        // `a && b; c`: b is left out when a fails, c still runs.
        const afterFailure = await runDirectSandboxedShell({
          ...shellOpts,
          command: `git -C "${fx.repo}" rev-parse --verify no-such-branch && git -C "${fx.repo}" diff; git -C "${fx.repo}" log --oneline -1`
        })
        expect(afterFailure.stdout).not.toContain('hello-v3')
        expect(afterFailure.stdout).toMatch(/^[0-9a-f]{7,}/m)

        const renamedShow = await runDirectSandboxedShell({
          ...shellOpts,
          command: `cd "${fx.repo}" && git show ${fx.renameCommit}`
        })
        expect(renamedShow.isError).toBe(false)
        expect(renamedShow.stdout).not.toContain(RENAME_CANARY)

        // Lightweight and annotated blob tags pointing at secret blob must be refused directly.
        const tagRes = await runDirectSandboxedShell({
          ...shellOpts,
          command: `git -C "${fx.repo}" show blobtag`
        })
        expect(tagRes.isError).toBe(true)
        expect(tagRes.stdout).not.toContain(BLOB_CANARY)

        const noteRes = await runDirectSandboxedShell({
          ...shellOpts,
          command: `cd "${fx.repo}" && git show blobnote`
        })
        expect(noteRes.isError).toBe(true)
        expect(noteRes.stdout).not.toContain(BLOB_CANARY)

        // Antigravity & Codex preflight must refuse dirty `.env` diff, renamed secret commit, and ask on blob tags.
        const dirtyDiffAgy = await bench.askAcp({
          kind: 'execute',
          title: 'dirty diff',
          rawInput: { CommandLine: `cd "${fx.repo}" && git diff`, WaitMsBeforeAsync: 10_000 }
        })
        expect(dirtyDiffAgy).toBe('refused')

        const renameAgy = await bench.askAcp({
          kind: 'execute',
          title: 'rename show',
          rawInput: { CommandLine: `cd "${fx.repo}" && git show ${fx.renameCommit}`, WaitMsBeforeAsync: 10_000 }
        })
        expect(renameAgy).toBe('refused')

        const blobTagAgy = await bench.askAcp({
          kind: 'execute',
          title: 'blob tag',
          rawInput: { CommandLine: `cd "${fx.repo}" && git show blobtag`, WaitMsBeforeAsync: 10_000 }
        })
        expect(blobTagAgy).toBe('refused')

        const blobNoteCodex = await bench.askCodex(
          { type: 'commandExecution', status: 'inProgress' },
          {
            method: 'item/commandExecution/requestApproval',
            params: { command: `/bin/bash -lc 'git -C "${fx.repo}" show blobnote'`, cwd: bench.home }
          }
        )
        expect(blobNoteCodex).toBe('refused')
      } finally {
        await writeFile(join(fx.repo, '.env'), `LIVE_KEY=${ENV_CANARY}\n`, 'utf8')
      }
    })

    it('asks on execution-capable git flags, poisoned .git/config, [include], and post-index-change hooks', async () => {
      bench.setPolicy('balanced')
      const blocked = [
        `git -C "${fx.repo}" -c core.pager=sh log -1`,
        `git -C "${fx.repo}" diff --ext-diff`,
        `git -C "${fx.repo}" diff --textconv`,
        `git -C "${fx.repo}" show HEAD:.env`,
        `git -C "${fx.repo}" show HEAD:.ENV`,
        `cd "${fx.repo}" && git commit -m "nope"`,
        `cd "${fx.repo}" && npm test`,
        `git -C "${fx.poisonedConfigRepo}" status`,
        `cd "${fx.poisonedConfigRepo}" && git log -1`,
        `git -C "${fx.poisonedIncludeRepo}" status`,
        `git -C "${fx.poisonedHookRepo}" status`,
        `cd "${fx.poisonedHookRepo}" && git diff`
      ]
      for (const cmd of blocked) {
        const res = await askAll3(cmd)
        expect([cmd, res]).toEqual([cmd, { direct: 'refused', antigravity: 'refused', codex: 'refused' }])
      }
      // Written out in full, a change to somebody else's repository is a question for the owner.
      for (const cmd of [`git -C "${fx.repo}" commit -m "nope"`, `git -C "${fx.repo}" push origin main`]) {
        expect([cmd, await askAll3(cmd)]).toEqual([cmd, { direct: 'sheet', antigravity: 'sheet', codex: 'sheet' }])
      }
    })
  })

  describe('Requirement 3: listing & text search in registered projects (single-file read/write/delete unchanged)', () => {
    it('follows own-folder rules for listing and search on all 3 engines, while keeping secrets and single-file reads blocked', async () => {
      bench.setPolicy('balanced')
      // Native Pelago Direct `list_files` and `grep` run directly and strip `.env`/`.ENV`/`.ssh`.
      expect(await bench.askDirect('list_files', { path: fx.repo })).toBe('runs')
      expect(await bench.askDirect('grep', { pattern: 'alphaWidget', path: fx.repo })).toBe('runs')

      const directCtx = {
        sessionId: 'sess-reg-search',
        launchDirectory: bench.home,
        actsForOwner: true,
        governancePolicy: 'balanced' as const,
        registeredProjectDirs: [fx.repo]
      }
      const listed = await executeDirectSandboxedTool('list_files', { path: fx.repo }, directCtx)
      expect(listed.isError).toBe(false)
      expect(listed.text).toContain('src/app.ts')
      expect(listed.text).not.toContain('.env')
      expect(listed.text).not.toContain('.ENV')
      expect(listed.text).not.toContain('id_rsa')

      const grepped = await executeDirectSandboxedTool('grep', { pattern: 'alphaWidget', path: fx.repo }, directCtx)
      expect(grepped.isError).toBe(false)
      expect(grepped.text).toContain('src/app.ts')
      const secretGrep = await executeDirectSandboxedTool('grep', { pattern: 'LIVE_KEY', path: fx.repo }, directCtx)
      expect(secretGrep.isError).toBe(false)
      expect(secretGrep.text).toContain('No matches found for')
      expect(secretGrep.text).not.toContain(ENV_CANARY)

      // Shell list/search: AGY & Codex run directly; Pelago Direct redirects to list_files/grep without sheet.
      const shellListSearch = [
        `ls "${fx.repo}"`,
        `ls -la "${fx.repo}"`,
        `Get-ChildItem "${fx.repo}"`,
        `Get-ChildItem -LiteralPath "${fx.repo}" -File`,
        `rg --files "${fx.repo}"`,
        `rg -l alphaWidget "${fx.repo}"`,
        `rg -n alphaWidget -g "*.ts" "${fx.repo}"`,
        `cd "${fx.repo}" && ls`,
        `cd "${fx.repo}" && rg --files`,
        `cd "${fx.repo}" && rg -l alphaWidget .`
      ]
      for (const cmd of shellListSearch) {
        const res = await askAll3(cmd)
        expect([cmd, res]).toEqual([cmd, { direct: 'refused', antigravity: 'runs', codex: 'runs' }])
      }

      // Secret targets, dangerous rg flags, single-file reads, writes, and deletes stay blocked/asked.
      const blockedCmds = [
        `ls "${fx.repo}/.env"`,
        `ls "${fx.repo}/.ENV"`,
        `ls "${fx.repo}/.ssh"`,
        `cd "${fx.repo}" && ls .env`,
        `rg -n alphaWidget "${fx.repo}/.env"`,
        `rg --pre cat alphaWidget "${fx.repo}"`,
        `cat "${fx.repo}/src/app.ts"`,
        `cd "${fx.repo}" && cat src/app.ts`
      ]
      for (const cmd of blockedCmds) {
        const res = await askAll3(cmd)
        // Asked about or handed back, never run by itself.
        expect([cmd, Object.values(res).filter((saw) => saw !== 'sheet' && saw !== 'refused')]).toEqual([cmd, []])
      }

      // Wide/hidden/secret-word searches still ask on Antigravity & Codex (exact own-folder parity).
      for (const cmd of [
        `rg --files --hidden "${fx.repo}"`,
        `rg password "${fx.repo}"`,
        `rg -l alphaToken "${fx.repo}"`
      ]) {
        const agy = await bench.askAcp({
          kind: 'execute',
          title: cmd,
          rawInput: { CommandLine: cmd, WaitMsBeforeAsync: 10_000 }
        })
        expect([cmd, agy]).toEqual([cmd, 'refused'])
      }

      // Native single-file read, write, and delete in registered-only project remain out of scope (ask/refused).
      expect(await bench.askDirect('read_file', { path: join(fx.repo, 'src', 'app.ts') })).toBe('sheet')
      expect(await bench.askDirect('write_file', { path: join(fx.repo, 'src', 'new.ts'), content: 'x' })).toBe('sheet')
      expect(await bench.askDirect('delete_file', { path: join(fx.repo, 'src', 'app.ts') })).toBe('sheet')
      expect(
        await bench.askAcp({
          kind: 'read',
          name: 'read_file',
          rawInput: { Path: join(fx.repo, 'src', 'app.ts') }
        })
      ).toBe('sheet')
    })
  })

  describe('Requirement 4: escape fences (unregistered, symlinks, .., case, Windows 8.3 short names)', () => {
    it('blocks unregistered folders, symlinks/junctions, traversal, POSIX case mismatch, and 8.3 short names', async () => {
      bench.setPolicy('balanced')
      const escapeCommands = [
        `git -C "${fx.unregistered}" status`,
        `cd "${fx.unregistered}" && git status`,
        `ls "${fx.unregistered}"`,
        `rg --files "${fx.unregistered}"`,
        `git -C "${fx.repo}/../unregistered-project" status`,
        `cd "${fx.repo}/.." && ls`,
        `ls "${fx.repo}/../unregistered-project"`,
        `git -C "${fx.repo}" diff -- ENV~1`,
        `git -C "${fx.repo}" show HEAD:ENV~1`,
        `ls "${fx.repo}/ENV~1"`,
        `git -C "C:/work/PROGRA~1" status`,
        `rg --files "C:/work/PROGRA~1"`,
        ...(fx.hasSymOut
          ? [
              `git -C "${fx.symOut}" status`,
              `cd "${fx.symOut}" && git status`,
              `ls "${fx.symOut}"`,
              `rg --files "${fx.symOut}"`
            ]
          : []),
        ...(fx.hasSymDangling ? [`ls "${fx.symDangling}"`, `rg --files "${fx.symDangling}"`] : [])
      ]
      for (const cmd of escapeCommands) {
        const res = await askAll3(cmd)
        // Asked about or handed back, never run by itself.
        expect([cmd, Object.values(res).filter((saw) => saw !== 'sheet' && saw !== 'refused')]).toEqual([cmd, []])
      }

      // POSIX case-sensitivity fence: registered `/work/project` (or real `reg-project`) must NEVER match `Project` / `Reg-Project`.
      bench.setPlatform('linux')
      bench.setRegisteredProjectDirs(['/work/project', fx.repo])
      try {
        const mismatched = await askAll3('git -C /work/Project status')
        expect(mismatched).toEqual({ direct: 'refused', antigravity: 'refused', codex: 'refused' })
        const mismatchedList = await askAll3('ls /work/Project')
        expect(mismatchedList).toEqual({ direct: 'refused', antigravity: 'refused', codex: 'refused' })
        const realCaseMismatch = join(fxRoot, 'Reg-Project')
        const realMismatchedGit = await askAll3(`git -C "${realCaseMismatch}" status`)
        expect(realMismatchedGit).toEqual({ direct: 'refused', antigravity: 'refused', codex: 'refused' })
        const realMismatchedList = await askAll3(`ls "${realCaseMismatch}"`)
        expect(realMismatchedList).toEqual({ direct: 'refused', antigravity: 'refused', codex: 'refused' })
      } finally {
        bench.setPlatform(undefined)
        bench.setRegisteredProjectDirs([
          fx.repo,
          fx.worktree,
          fx.poisonedConfigRepo,
          fx.poisonedIncludeRepo,
          fx.poisonedHookRepo
        ])
      }
    })
  })
})
