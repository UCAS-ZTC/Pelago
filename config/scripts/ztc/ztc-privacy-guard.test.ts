// Integration & adversarial tests for Pelago commit-range, staged, and working-tree privacy guard.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const GUARD_SCRIPT = resolve(import.meta.dirname, 'ztc-privacy-guard.mjs')
const ZERO_SHA = '0'.repeat(40)

// Construct synthetic secrets dynamically so this test file stays 100% clean under --all scanning.
const SYNTHETIC_GH_TOKEN = ['ghp', '1234567890abcdefghijklmnopqrstuvwxyz'].join('_')
const SYNTHETIC_OPENAI_KEY = ['sk', 'proj', '1234567890abcdefghijklmnop'].join('-')
const SYNTHETIC_AWS_KEY = ['AKIA', 'IOSFODNN7EXAMPLE'].join('')
const SYNTHETIC_WIN_USER_PATH = ['C:', 'Users', 'johndoe', 'Documents', 'notes.txt'].join('\\\\')

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim()
}

function runGuardCli(cwd: string, args: string[]): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync(process.execPath, [GUARD_SCRIPT, ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    })
    return { status: 0, stdout, stderr: '' }
  } catch (error) {
    const err = error as { status?: number; stdout?: string; stderr?: string }
    return {
      status: err.status ?? 1,
      stdout: String(err.stdout ?? ''),
      stderr: String(err.stderr ?? '')
    }
  }
}

function initTempGitRepo(prefix = 'pelago-privacy-guard-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  git(dir, ['init', '-b', 'main'])
  git(dir, ['config', 'user.name', 'Pelago Test'])
  git(dir, ['config', 'user.email', 'pelago-test@example.com'])
  git(dir, ['config', 'commit.gpgsign', 'false'])
  writeFileSync(join(dir, 'README.md'), '# Clean Repo\n', 'utf8')
  git(dir, ['add', 'README.md'])
  git(dir, ['commit', '-m', 'chore: initial clean commit'])
  return dir
}

describe('ztc-privacy-guard CLI (--all, --staged, --commit-range)', () => {
  it('passes --all and --commit-range with zero false positives on clean commits', () => {
    const repo = initTempGitRepo()
    try {
      const base = git(repo, ['rev-parse', 'HEAD'])
      writeFileSync(
        join(repo, '.env.example'),
        'API_ENDPOINT=http://127.0.0.1:48791\nAPI_KEY=your_placeholder_key\n',
        'utf8'
      )
      writeFileSync(
        join(repo, 'app.ts'),
        '// Public note: http://localhost:3000 (\'/Users/Alice/demo\', \'/home/Bob/repo\')\nexport const version = "1.0.0"\n',
        'utf8'
      )
      git(repo, ['add', '.'])
      git(repo, ['commit', '-m', 'feat: add clean app config'])
      const head = git(repo, ['rev-parse', 'HEAD'])

      const allRes = runGuardCli(repo, ['--all'])
      expect(allRes.status).toBe(0)
      expect(allRes.stdout).toContain('Passed with 0 sensitive leaks')

      const rangeRes = runGuardCli(repo, ['--commit-range', `${base}..${head}`])
      expect(rangeRes.status).toBe(0)
      expect(rangeRes.stdout).toContain('Passed with 0 sensitive leaks')
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  it('catches a secret committed in an earlier commit and deleted before HEAD via --commit-range', () => {
    const repo = initTempGitRepo()
    try {
      const base = git(repo, ['rev-parse', 'HEAD'])
      writeFileSync(
        join(repo, 'config.ts'),
        `export const token = "${SYNTHETIC_GH_TOKEN}"\nexport const key = "${SYNTHETIC_OPENAI_KEY}"\n`,
        'utf8'
      )
      git(repo, ['add', 'config.ts'])
      git(repo, ['commit', '-m', 'oops: commit secrets'])
      const leakyCommit = git(repo, ['rev-parse', 'HEAD'])

      // Delete the secrets in a follow-up commit so the working tree is clean.
      writeFileSync(join(repo, 'config.ts'), 'export const token = process.env.TOKEN ?? ""\n', 'utf8')
      git(repo, ['add', 'config.ts'])
      git(repo, ['commit', '-m', 'fix: remove secrets from working tree'])
      const head = git(repo, ['rev-parse', 'HEAD'])

      // Working tree (--all) passes, proving --all alone misses history leaks.
      expect(runGuardCli(repo, ['--all']).status).toBe(0)

      // Commit-range scan MUST catch the earlier leaky commit and cite its SHA.
      const rangeRes = runGuardCli(repo, ['--commit-range', `${base}..${head}`])
      expect(rangeRes.status).toBe(1)
      expect(rangeRes.stderr).toContain('github-token')
      expect(rangeRes.stderr).toContain('openai-key')
      expect(rangeRes.stderr).toContain(leakyCommit.slice(0, 10))
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  it('catches a forbidden file (.env.local) committed then deleted in --commit-range', () => {
    const repo = initTempGitRepo()
    try {
      const base = git(repo, ['rev-parse', 'HEAD'])
      writeFileSync(join(repo, '.env.local'), 'PORT=4000\n', 'utf8')
      git(repo, ['add', '.env.local'])
      git(repo, ['commit', '-m', 'oops: add .env.local'])

      git(repo, ['rm', '.env.local'])
      git(repo, ['commit', '-m', 'fix: remove .env.local'])
      const head = git(repo, ['rev-parse', 'HEAD'])

      expect(runGuardCli(repo, ['--all']).status).toBe(0)
      const rangeRes = runGuardCli(repo, ['--commit-range', `${base}..${head}`])
      expect(rangeRes.status).toBe(1)
      expect(rangeRes.stderr).toContain('env-file')
      expect(rangeRes.stderr).toContain('.env.local')
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  it('catches secrets introduced inside a merge commit conflict resolution', () => {
    const repo = initTempGitRepo()
    try {
      const base = git(repo, ['rev-parse', 'HEAD'])
      writeFileSync(join(repo, 'shared.ts'), 'export const value = "base"\n', 'utf8')
      git(repo, ['add', 'shared.ts'])
      git(repo, ['commit', '-m', 'feat: base file'])

      git(repo, ['checkout', '-b', 'feature'])
      writeFileSync(join(repo, 'shared.ts'), 'export const value = "feature"\n', 'utf8')
      git(repo, ['add', 'shared.ts'])
      git(repo, ['commit', '-m', 'feat: feature value'])

      git(repo, ['checkout', 'main'])
      writeFileSync(join(repo, 'shared.ts'), 'export const value = "main"\n', 'utf8')
      git(repo, ['add', 'shared.ts'])
      git(repo, ['commit', '-m', 'feat: main value'])

      try {
        git(repo, ['merge', 'feature', '--no-commit'])
      } catch {
        // Expected merge conflict on shared.ts.
      }
      // Introduce a secret ONLY during conflict resolution in the merge commit.
      writeFileSync(
        join(repo, 'shared.ts'),
        `export const value = "merged"\nexport const aws = "${SYNTHETIC_AWS_KEY}"\n`,
        'utf8'
      )
      git(repo, ['add', 'shared.ts'])
      git(repo, ['commit', '-m', 'merge: resolve conflict'])
      const head = git(repo, ['rev-parse', 'HEAD'])

      const rangeRes = runGuardCli(repo, ['--commit-range', `${base}..${head}`])
      expect(rangeRes.status).toBe(1)
      expect(rangeRes.stderr).toContain('aws-access-key')
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  it('catches binary forbidden files (.p12) added in a merge commit or root shallow commit even after deletion', () => {
    const repo = initTempGitRepo()
    const rootRepo = mkdtempSync(join(tmpdir(), 'pelago-privacy-root-bin-'))
    const shallowDir = mkdtempSync(join(tmpdir(), 'pelago-privacy-root-shallow-'))
    try {
      // Case 1: Binary .p12 introduced ONLY in a merge commit, then deleted in a follow-up commit.
      const base = git(repo, ['rev-parse', 'HEAD'])
      writeFileSync(join(repo, 'shared.ts'), 'export const v = 1\n', 'utf8')
      git(repo, ['add', 'shared.ts'])
      git(repo, ['commit', '-m', 'feat: base'])

      git(repo, ['checkout', '-b', 'branch-b'])
      writeFileSync(join(repo, 'shared.ts'), 'export const v = 2\n', 'utf8')
      git(repo, ['add', 'shared.ts'])
      git(repo, ['commit', '-m', 'feat: branch-b'])

      git(repo, ['checkout', 'main'])
      writeFileSync(join(repo, 'shared.ts'), 'export const v = 3\n', 'utf8')
      git(repo, ['add', 'shared.ts'])
      git(repo, ['commit', '-m', 'feat: main'])

      try {
        git(repo, ['merge', 'branch-b', '--no-commit'])
      } catch {
        // Expected merge conflict.
      }
      writeFileSync(join(repo, 'shared.ts'), 'export const v = 4\n', 'utf8')
      writeFileSync(join(repo, 'keystore.p12'), Buffer.from([0x30, 0x82, 0x00, 0x01, 0x00, 0xff]))
      git(repo, ['add', 'shared.ts', 'keystore.p12'])
      git(repo, ['commit', '-m', 'merge: resolve with binary keystore'])

      git(repo, ['rm', 'keystore.p12'])
      git(repo, ['commit', '-m', 'fix: delete binary keystore'])
      const head = git(repo, ['rev-parse', 'HEAD'])

      expect(runGuardCli(repo, ['--all']).status).toBe(0)
      const mergeBinRes = runGuardCli(repo, ['--commit-range', `${base}..${head}`])
      expect(mergeBinRes.status).toBe(1)
      expect(mergeBinRes.stderr).toContain('private-key-file')
      expect(mergeBinRes.stderr).toContain('keystore.p12')

      // Case 2: Binary .p12 in a single root commit (and shallow --depth 1 clone).
      git(rootRepo, ['init', '-b', 'main'])
      git(rootRepo, ['config', 'user.name', 'Pelago Test'])
      git(rootRepo, ['config', 'user.email', 'pelago-test@example.com'])
      git(rootRepo, ['config', 'commit.gpgsign', 'false'])
      writeFileSync(join(rootRepo, 'root-cert.p12'), Buffer.from([0x30, 0x82, 0x00, 0x02, 0x00, 0xfe]))
      git(rootRepo, ['add', 'root-cert.p12'])
      git(rootRepo, ['commit', '-m', 'chore: root binary cert'])
      const rootSha = git(rootRepo, ['rev-parse', 'HEAD'])

      const rootRes = runGuardCli(rootRepo, ['--commit-range', `${ZERO_SHA}..${rootSha}`])
      expect(rootRes.status).toBe(1)
      expect(rootRes.stderr).toContain('private-key-file')
      expect(rootRes.stderr).toContain('root-cert.p12')

      git(shallowDir, ['clone', '--depth', '1', `file://${rootRepo.replaceAll('\\', '/')}`, '.'])
      const shallowHead = git(shallowDir, ['rev-parse', 'HEAD'])
      const shallowRootRes = runGuardCli(shallowDir, ['--commit-range', `${'b'.repeat(40)}..${shallowHead}`])
      expect(shallowRootRes.status).toBe(1)
      expect(shallowRootRes.stderr).toContain('root-cert.p12')
    } finally {
      rmSync(repo, { recursive: true, force: true })
      rmSync(rootRepo, { recursive: true, force: true })
      rmSync(shallowDir, { recursive: true, force: true })
    }
  })

  it('catches staged secrets via --staged and passes once unstaged', () => {
    const repo = initTempGitRepo()
    try {
      writeFileSync(join(repo, 'staged.ts'), `const p = "${SYNTHETIC_WIN_USER_PATH}"\n`, 'utf8')
      git(repo, ['add', 'staged.ts'])
      const stagedFail = runGuardCli(repo, ['--staged'])
      expect(stagedFail.status).toBe(1)
      expect(stagedFail.stderr).toContain('windows-local-path')

      git(repo, ['reset', 'HEAD', 'staged.ts'])
      expect(runGuardCli(repo, ['--staged']).status).toBe(0)
    } finally {
      rmSync(repo, { recursive: true, force: true })
    }
  })

  it('handles zero-SHA new-branch ranges, rewritten force-push SHAs, shallow clones, and rejects invalid heads', () => {
    const repo = initTempGitRepo()
    const shallowDir = mkdtempSync(join(tmpdir(), 'pelago-privacy-shallow-'))
    try {
      writeFileSync(join(repo, 'secret.ts'), `export const k = "${SYNTHETIC_GH_TOKEN}"\n`, 'utf8')
      git(repo, ['add', 'secret.ts'])
      git(repo, ['commit', '-m', 'feat: leaky tip'])
      const head = git(repo, ['rev-parse', 'HEAD'])

      // New branch push (ZERO_SHA..HEAD) must still scan reachable commits and catch the leak.
      const zeroRangeRes = runGuardCli(repo, ['--commit-range', `${ZERO_SHA}..${head}`])
      expect(zeroRangeRes.status).toBe(1)
      expect(zeroRangeRes.stderr).toContain('github-token')

      // Pruned 40-char force-push before SHA must fall back safely instead of crashing.
      const missingSha = 'a'.repeat(40)
      const forcePushRes = runGuardCli(repo, ['--commit-range', `${missingSha}..${head}`])
      expect(forcePushRes.status).toBe(1)
      expect(forcePushRes.stderr).toContain('github-token')

      // Shallow clone (--depth 1) with an unavailable base SHA must still scan the shallow commit.
      git(shallowDir, ['clone', '--depth', '1', `file://${repo.replaceAll('\\', '/')}`, '.'])
      const shallowHead = git(shallowDir, ['rev-parse', 'HEAD'])
      const shallowRes = runGuardCli(shallowDir, ['--commit-range', `${missingSha}..${shallowHead}`])
      expect(shallowRes.status).toBe(1)
      expect(shallowRes.stderr).toContain('github-token')

      // Invalid target head or bogus non-hex base in a full repo must fail explicitly with exit 2.
      expect(runGuardCli(repo, ['--commit-range', `${head}..does-not-exist`]).status).toBe(2)
      expect(runGuardCli(repo, ['--commit-range', `not-a-real-ref..${head}`]).status).toBe(2)
    } finally {
      rmSync(repo, { recursive: true, force: true })
      rmSync(shallowDir, { recursive: true, force: true })
    }
  })
})
