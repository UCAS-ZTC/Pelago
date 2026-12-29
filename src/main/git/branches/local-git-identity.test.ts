import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GitSetLocalIdentity } from '../../../shared/rpc-contract/source-control/git-params'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { setRuntimeDesktopSurface } from '../../runtime/construction/runtime-desktop-surface'
import type { RpcContext } from '../../runtime/rpc/core'
import { GIT_BRANCH_METHODS } from '../../runtime/rpc/methods/source-control/git/git-branch-methods'
import { attachBotCliAuthToContext } from '../../runtime/rpc/server/bot-cli-auth-tokens'
import { previewLocalBranchMerge } from './local-branch-merge'
import { hasGitCommitterIdentity } from './local-branch-merge-helpers'
import {
  buildLocalGitIdentityEmail,
  sanitizeLocalGitIdentityName,
  setLocalGitIdentity
} from './local-git-identity'

const ENV_KEYS_TO_ISOLATE = [
  'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_NOSYSTEM',
  'GIT_AUTHOR_NAME',
  'GIT_AUTHOR_EMAIL',
  'GIT_COMMITTER_NAME',
  'GIT_COMMITTER_EMAIL',
  'EMAIL'
] as const

const tempDirs: string[] = []
let savedEnv: Record<string, string | undefined> = {}
let globalConfigPath = ''

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: process.env
  }).trim()
}

function makeIsolatedRepoWithoutIdentity(): { repoDir: string; worktreeDir: string } {
  const root = mkdtempSync(join(tmpdir(), 'pelago-local-id-repo-'))
  tempDirs.push(root)
  const repoDir = join(root, 'repo')
  const worktreeDir = join(root, 'wt-feat')
  git(root, ['init', '-b', 'main', repoDir])
  writeFileSync(join(repoDir, 'index.ts'), 'export const a = 1\n', 'utf8')
  git(repoDir, ['add', '.'])
  // Use one-shot -c flags so neither .git/config nor global gitconfig stores any user identity.
  git(repoDir, [
    '-c',
    'user.name=Init',
    '-c',
    'user.email=init@localhost',
    'commit',
    '-m',
    'initial'
  ])
  git(repoDir, ['worktree', 'add', '-b', 'feat/change', worktreeDir, 'main'])
  writeFileSync(join(worktreeDir, 'index.ts'), 'export const a = 2\n', 'utf8')
  git(worktreeDir, ['add', '.'])
  git(worktreeDir, [
    '-c',
    'user.name=Init',
    '-c',
    'user.email=init@localhost',
    'commit',
    '-m',
    'feat change'
  ])
  return { repoDir, worktreeDir }
}

beforeEach(() => {
  savedEnv = {}
  for (const key of ENV_KEYS_TO_ISOLATE) {
    savedEnv[key] = process.env[key]
    delete process.env[key]
  }
  const envRoot = mkdtempSync(join(tmpdir(), 'pelago-git-env-'))
  tempDirs.push(envRoot)
  globalConfigPath = join(envRoot, 'gitconfig-global')
  writeFileSync(globalConfigPath, '', 'utf8')
  process.env.GIT_CONFIG_GLOBAL = globalConfigPath
  process.env.GIT_CONFIG_NOSYSTEM = '1'
  setRuntimeDesktopSurface(null)
})

afterEach(() => {
  setRuntimeDesktopSurface(null)
  for (const key of ENV_KEYS_TO_ISOLATE) {
    if (savedEnv[key] === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = savedEnv[key]
    }
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('repo-local Git identity setup & previewLocalBranchMerge hasIdentity', () => {
  it('sanitizes names and generates lowercase alphanumeric-hyphen @localhost emails with owner fallback', () => {
    expect(sanitizeLocalGitIdentityName('  <Pelago>\r\n ')).toBe('Pelago')
    expect(buildLocalGitIdentityEmail('Pelago')).toBe('pelago@localhost')
    expect(buildLocalGitIdentityEmail('Alice   Smith!')).toBe('alice-smith@localhost')
    expect(buildLocalGitIdentityEmail('张总')).toBe('owner@localhost')
    expect(buildLocalGitIdentityEmail('---')).toBe('owner@localhost')
    expect(() => sanitizeLocalGitIdentityName('  <>\n ')).toThrow(/empty/i)
    expect(() => sanitizeLocalGitIdentityName('a'.repeat(81))).toThrow(/80/)
  })

  it('reports hasIdentity=false alongside target_dirty and missing_git_identity without altering check order', async () => {
    const { repoDir, worktreeDir } = makeIsolatedRepoWithoutIdentity()

    const noIdPreview = await previewLocalBranchMerge({
      worktreeId: 'wt-feat',
      worktreePath: worktreeDir,
      repoPath: repoDir,
      isMainWorktree: false
    })
    expect(noIdPreview.canMerge).toBe(false)
    expect(noIdPreview.blockedCode).toBe('missing_git_identity')
    expect(noIdPreview.hasIdentity).toBe(false)

    // When main checkout also has unsaved changes, target_dirty still wins while hasIdentity=false is preserved.
    writeFileSync(join(repoDir, 'draft.txt'), 'unsaved\n', 'utf8')
    const bothBlocked = await previewLocalBranchMerge({
      worktreeId: 'wt-feat',
      worktreePath: worktreeDir,
      repoPath: repoDir,
      isMainWorktree: false
    })
    expect(bothBlocked.canMerge).toBe(false)
    expect(bothBlocked.blockedCode).toBe('target_dirty')
    expect(bothBlocked.hasIdentity).toBe(false)
    expect(bothBlocked.targetDirtyFiles).toEqual(['draft.txt'])
  })

  it('writes only --local user.name and user.email without touching GIT_CONFIG_GLOBAL', async () => {
    const { repoDir, worktreeDir } = makeIsolatedRepoWithoutIdentity()
    expect(await hasGitCommitterIdentity(repoDir)).toBe(false)

    const res = await setLocalGitIdentity(repoDir, '  <Pelago Boss>\n')
    expect(res).toEqual({ ok: true, name: 'Pelago Boss', email: 'pelago-boss@localhost' })
    expect(git(repoDir, ['config', '--local', '--get', 'user.name'])).toBe('Pelago Boss')
    expect(git(repoDir, ['config', '--local', '--get', 'user.email'])).toBe('pelago-boss@localhost')
    expect(readFileSync(globalConfigPath, 'utf8')).toBe('')
    expect(await hasGitCommitterIdentity(repoDir)).toBe(true)

    const preview = await previewLocalBranchMerge({
      worktreeId: 'wt-feat',
      worktreePath: worktreeDir,
      repoPath: repoDir,
      isMainWorktree: false
    })
    expect(preview.hasIdentity).toBe(true)
    expect(preview.canMerge).toBe(true)
  })

  it('refuses to overwrite when identity is already configured locally or globally', async () => {
    const { repoDir } = makeIsolatedRepoWithoutIdentity()
    git(repoDir, ['config', '--local', 'user.name', 'Existing Owner'])
    git(repoDir, ['config', '--local', 'user.email', 'existing@example.com'])

    await expect(setLocalGitIdentity(repoDir, 'Pelago')).rejects.toThrow(/already configured/i)
    expect(git(repoDir, ['config', '--local', '--get', 'user.name'])).toBe('Existing Owner')
    expect(git(repoDir, ['config', '--local', '--get', 'user.email'])).toBe('existing@example.com')

    // Also refuse when configured via global git config.
    const { repoDir: repo2 } = makeIsolatedRepoWithoutIdentity()
    writeFileSync(
      globalConfigPath,
      '[user]\n\tname = Global User\n\temail = global@example.com\n',
      'utf8'
    )
    const beforeLocalConfig = readFileSync(join(repo2, '.git', 'config'), 'utf8')
    await expect(setLocalGitIdentity(repo2, 'Pelago')).rejects.toThrow(/already configured/i)
    expect(readFileSync(join(repo2, '.git', 'config'), 'utf8')).toBe(beforeLocalConfig)
  })

  it('git.setLocalIdentity RPC validates params, allows desktop owner, and rejects employee/bot-cli/agent/browser callers', async () => {
    const { repoDir, worktreeDir } = makeIsolatedRepoWithoutIdentity()
    const method = GIT_BRANCH_METHODS.find((m) => m.name === 'git.setLocalIdentity')!
    expect(method).toBeDefined()
    expect(method.permission).toBe('workspace')

    // Schema strips whitespace/newlines/<>, enforces 1..80 chars, and drops unknown keys.
    expect(
      GitSetLocalIdentity.parse({
        worktree: 'id:wt-feat',
        name: '  <Alice>\n ',
        extraIgnored: 'nope'
      })
    ).toEqual({ worktree: 'id:wt-feat', name: 'Alice' })
    expect(GitSetLocalIdentity.safeParse({ worktree: 'id:wt-feat', name: '  <>\n' }).success).toBe(
      false
    )
    expect(
      GitSetLocalIdentity.safeParse({ worktree: 'id:wt-feat', name: 'x'.repeat(81) }).success
    ).toBe(false)

    const runtime = {
      showManagedWorktree: vi.fn(async () => ({
        id: 'wt-feat',
        repoId: 'repo-1',
        path: worktreeDir,
        isMainWorktree: false,
        baseRef: 'main'
      })),
      listRepos: vi.fn(() => [
        {
          id: 'repo-1',
          path: repoDir,
          kind: 'git',
          worktreeBaseRef: 'main'
        }
      ])
    } as unknown as OrcaRuntimeService

    // Employee bot-cli session is rejected.
    const botSessionCtx = {
      runtime,
      caller: { kind: 'local-cli' },
      callerScope: { kind: 'bot-cli' }
    } as unknown as RpcContext
    attachBotCliAuthToContext(botSessionCtx, { kind: 'session', sessionId: 'sess-employee-1' })
    await expect(
      method.handler({ worktree: 'id:wt-feat', name: 'Pelago' }, botSessionCtx)
    ).rejects.toThrow(/desktop owner/i)

    // Paired agent and browser callers are rejected.
    const agentCtx = {
      runtime,
      caller: { kind: 'paired-device', agent: true },
      pairedDeviceId: 'dev-1',
      callerScope: { kind: 'runtime-paired', browser: false }
    } as unknown as RpcContext
    await expect(
      method.handler({ worktree: 'id:wt-feat', name: 'Pelago' }, agentCtx)
    ).rejects.toThrow(/desktop owner/i)

    const browserCtx = {
      runtime,
      caller: { kind: 'paired-device' },
      pairedDeviceId: 'web-1',
      callerScope: { kind: 'runtime-paired', browser: true }
    } as unknown as RpcContext
    await expect(
      method.handler({ worktree: 'id:wt-feat', name: 'Pelago' }, browserCtx)
    ).rejects.toThrow(/desktop owner/i)

    // Local desktop owner succeeds and writes only repo-local config.
    const desktopCtx = {
      runtime,
      caller: { kind: 'desktop' }
    } as unknown as RpcContext
    const out = await method.handler({ worktree: 'id:wt-feat', name: '张老板' }, desktopCtx)
    expect(out).toEqual({ ok: true, name: '张老板', email: 'owner@localhost' })
    expect(readFileSync(globalConfigPath, 'utf8')).toBe('')

    // Second call is rejected because identity is now already configured.
    await expect(
      method.handler({ worktree: 'id:wt-feat', name: 'Other' }, desktopCtx)
    ).rejects.toThrow(/already configured/i)
  })
})
