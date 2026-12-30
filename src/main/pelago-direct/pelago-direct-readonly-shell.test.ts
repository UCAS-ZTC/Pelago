import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { scrubDirectToolText } from './pelago-direct-output-sanitizer'
import {
  buildSafeReadOnlyGitArgv,
  isStrictReadOnlyShellCommand,
  READONLY_GIT_NEGATIVE_PATHSPECS,
  safeReadOnlyGitConfigPrefix
} from './pelago-direct-readonly-shell'
import { runDirectSandboxedShell } from './pelago-direct-shell-runner'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('[R1-03] Read-only shell Git object bypass guard, negative pathspecs & secret scrubbing', () => {
  it('blocks Git <rev>:<path> sensitive object specs, pathspec magic, and external-trigger content commands', () => {
    const blockedAlways = [
      'git show HEAD:.env',
      'git show :.env',
      'git show :0:.env.production',
      'git show HEAD:.orca/bot-tools.json',
      'git show main:sub/.env',
      'git show HEAD:certs/server.key',
      'git show HEAD:.npmrc',
      'git show HEAD:config/id_rsa',
      'git diff -- :(glob)*env*',
      'git diff -- :(icase).env',
      'git diff -- .env',
      'git diff ../.env',
      'git log -p -- .env.local',
      'git -c core.pager=cat status',
      'cat .env'
    ]
    for (const cmd of blockedAlways) {
      expect(isStrictReadOnlyShellCommand(cmd), cmd).toBe(false)
      expect(isStrictReadOnlyShellCommand(cmd, { actsForOwner: true }), cmd).toBe(false)
      expect(isStrictReadOnlyShellCommand(cmd, { actsForOwner: false }), cmd).toBe(false)
    }

    // Owner-only safe read-only commands
    for (const cmd of [
      'pwd',
      'whoami',
      'hostname',
      'git status',
      'git diff src/index.ts',
      'git log -n 5 --oneline',
      'git show HEAD:README.md',
      'git branch --show-current'
    ]) {
      expect(isStrictReadOnlyShellCommand(cmd, { actsForOwner: true }), cmd).toBe(true)
    }

    // External/untrusted triggers: block content-emitting git commands (`show`, `diff`, `log -p`)
    expect(isStrictReadOnlyShellCommand('git show HEAD:README.md', { actsForOwner: false })).toBe(false)
    expect(isStrictReadOnlyShellCommand('git diff', { actsForOwner: false })).toBe(false)
    expect(isStrictReadOnlyShellCommand('git diff src/index.ts', { actsForOwner: false })).toBe(false)
    expect(isStrictReadOnlyShellCommand('git log -p -n 1', { actsForOwner: false })).toBe(false)
    expect(isStrictReadOnlyShellCommand('git log --patch -n 1', { actsForOwner: false })).toBe(false)
    expect(isStrictReadOnlyShellCommand('git log --format=%B -n 1', { actsForOwner: false })).toBe(false)

    // Metadata-only git commands still pass on external triggers
    expect(isStrictReadOnlyShellCommand('git status', { actsForOwner: false })).toBe(true)
    expect(isStrictReadOnlyShellCommand('git log -n 3 --oneline', { actsForOwner: false })).toBe(true)
    expect(isStrictReadOnlyShellCommand('git branch --show-current', { actsForOwner: false })).toBe(true)
  })

  it('builds safe direct git argv with hardened config overrides and negative exclusion pathspecs', () => {
    const prefix = safeReadOnlyGitConfigPrefix()
    expect(prefix).toContain('core.fsmonitor=false')
    expect(prefix).toContain('core.pager=cat')
    expect(prefix).toContain('diff.external=')
    expect(prefix).toContain('submodule.recurse=false')
    expect(prefix).toContain('--no-optional-locks')

    const diffArgv = buildSafeReadOnlyGitArgv('git diff', { actsForOwner: true })
    expect(diffArgv).not.toBeNull()
    expect(diffArgv?.slice(0, prefix.length)).toEqual(prefix)
    expect(diffArgv?.slice(prefix.length, prefix.length + 5)).toEqual([
      'diff', '--no-ext-diff', '--no-textconv', '--', '.'
    ])
    for (const spec of READONLY_GIT_NEGATIVE_PATHSPECS) {
      expect(diffArgv).toContain(spec)
    }

    const scopedDiff = buildSafeReadOnlyGitArgv('git diff -- src/index.ts', { actsForOwner: true })
    expect(scopedDiff?.slice(prefix.length, prefix.length + 5)).toEqual([
      'diff', '--no-ext-diff', '--no-textconv', '--', 'src/index.ts'
    ])
    expect(scopedDiff).toContain(':(exclude,glob,icase)**/.env')
    expect(scopedDiff).toContain(':(exclude,glob,icase)**/.orca/**')

    const logArgv = buildSafeReadOnlyGitArgv('git log -p -n 1', { actsForOwner: true })
    expect(logArgv?.slice(prefix.length, prefix.length + 8)).toEqual([
      'log', '--no-ext-diff', '--no-textconv', '-p', '-n', '1', '--', '.'
    ])
    expect(logArgv).toContain(':(exclude,glob,icase)**/.env')

    const showHeadArgv = buildSafeReadOnlyGitArgv('git show HEAD', { actsForOwner: true })
    expect(showHeadArgv?.slice(prefix.length, prefix.length + 6)).toEqual([
      'show', '--no-ext-diff', '--no-textconv', 'HEAD', '--', '.'
    ])
    expect(showHeadArgv).toContain(':(exclude,glob,icase)**/.env')

    const showBlobArgv = buildSafeReadOnlyGitArgv('git show HEAD:README.md', { actsForOwner: true })
    expect(showBlobArgv?.slice(prefix.length)).toEqual([
      'show', '--no-ext-diff', '--no-textconv', 'HEAD:README.md'
    ])

    // Read-only metadata subcommands (like `git status`) also use hardened direct git argv.
    const statusArgv = buildSafeReadOnlyGitArgv('git status', { actsForOwner: true })
    expect(statusArgv).toEqual([...prefix, 'status'])

    // Blocked commands still return null.
    expect(buildSafeReadOnlyGitArgv('git show HEAD:.env', { actsForOwner: true })).toBeNull()
    expect(buildSafeReadOnlyGitArgv('git show HEAD:.git/refs/../config', { actsForOwner: true })).toBeNull()
    expect(buildSafeReadOnlyGitArgv('git show HEAD:.git/FETCH_HEAD', { actsForOwner: true })).toBeNull()
    expect(buildSafeReadOnlyGitArgv('git diff', { actsForOwner: false })).toBeNull()
    expect(buildSafeReadOnlyGitArgv('git show HEAD', { actsForOwner: false })).toBeNull()
  })

  it('executes git diff and git log -p in a real git repo without leaking modified tracked .env secrets', async () => {
    const repoDir = makeTempDir('pelago-r1-03-git-')
    mkdirSync(join(repoDir, 'src'), { recursive: true })
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com'
    }
    execFileSync('git', ['init'], { cwd: repoDir, env: gitEnv, stdio: 'pipe' })
    writeFileSync(join(repoDir, '.env'), 'TOP_SECRET_ALPHA=initial_secret_000\n', 'utf8')
    writeFileSync(join(repoDir, 'src', 'a.ts'), 'export const value = 1\n', 'utf8')
    execFileSync('git', ['add', '.'], { cwd: repoDir, env: gitEnv, stdio: 'pipe' })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, env: gitEnv, stdio: 'pipe' })

    // Modify both `.env` and `src/a.ts`
    writeFileSync(join(repoDir, '.env'), 'TOP_SECRET_ALPHA=super_secret_leaked_999\n', 'utf8')
    writeFileSync(join(repoDir, 'src', 'a.ts'), 'export const value = 2\n', 'utf8')

    const diffRes = await runDirectSandboxedShell({
      launchDirectory: repoDir,
      sessionId: 'sess-r1-03',
      command: 'git diff',
      timeoutMs: 15_000
    })
    expect(diffRes.isError).toBe(false)
    expect(diffRes.combinedText).toContain('export const value = 2')
    expect(diffRes.combinedText).not.toContain('super_secret_leaked_999')
    expect(diffRes.combinedText).not.toContain('TOP_SECRET_ALPHA')

    const logRes = await runDirectSandboxedShell({
      launchDirectory: repoDir,
      sessionId: 'sess-r1-03',
      command: 'git log -p -n 1',
      timeoutMs: 15_000
    })
    expect(logRes.isError).toBe(false)
    expect(logRes.combinedText).toContain('export const value = 1')
    expect(logRes.combinedText).not.toContain('initial_secret_000')
    expect(logRes.combinedText).not.toContain('TOP_SECRET_ALPHA')
  })

  it('scrubs PEM private keys, credentialed DB/broker URIs, and .npmrc _authToken from tool output', () => {
    const pemBegin = ['-----BEGIN ', 'RSA PRIVATE KEY-----'].join('')
    const pemEnd = ['-----END ', 'RSA PRIVATE KEY-----'].join('')
    const pgUri = ['postgres', '://', 'admin', ':UltraSecret99@db.internal:5432/prod'].join('')
    const redisUri = ['redis', '://', 'default', ':RedisPass88@10.0.0.5:6379/0'].join('')
    const mongoUri = ['mongodb+srv', '://', 'root', ':MongoPass77@cluster.example.com/app'].join('')
    const sample = [
      pemBegin,
      'MIIEpAIBAAKCAQEAtokenBodySecretLine1234567890',
      pemEnd,
      `DATABASE_URL=${pgUri}`,
      `CACHE=${redisUri}`,
      `MONGO=${mongoUri}`,
      '//registry.npmjs.org/:_authToken=npm_RealAuthTokenValue123456'
    ].join('\n')

    const scrubbed = scrubDirectToolText(sample, [])
    expect(scrubbed).not.toContain('MIIEpAIBAAKCAQEAtokenBodySecretLine1234567890')
    expect(scrubbed).not.toContain('UltraSecret99')
    expect(scrubbed).not.toContain('RedisPass88')
    expect(scrubbed).not.toContain('MongoPass77')
    expect(scrubbed).not.toContain('npm_RealAuthTokenValue123456')
    expect(scrubbed).toContain('[redacted-secret]')
    expect(scrubbed).toContain('postgres://[redacted-credential]@db.internal:5432/prod')
    expect(scrubbed).toContain('redis://[redacted-credential]@10.0.0.5:6379/0')
    expect(scrubbed).toContain('mongodb+srv://[redacted-credential]@cluster.example.com/app')
    expect(scrubbed).toContain('_authToken=[REDACTED]')
  })

  it('[R2-02] blocks content-emitting git log flags on external triggers, git show rev mixing, and nested/uppercase tracked secrets in real git show/diff/log', async () => {
    const blockedExternalLog = [
      'git log -U1 -n 1',
      'git log -U -n 1',
      'git log --unified=2 -n 1',
      'git log --patch-with-stat -n 1',
      'git log --patch-with-raw -n 1',
      'git log --cc -n 1',
      'git log -c -n 1',
      'git log -m -n 1',
      'git log -W -n 1',
      'git log --function-context -n 1',
      'git log -L 1,5:src/a.ts',
      'git log --raw -n 1',
      'git log -p1',
      'git log -n1p',
      'git log -Ssecret -n 1',
      'git log -Gsecret -n 1',
      'git log --pretty=format:%B -n 1'
    ]
    for (const cmd of blockedExternalLog) {
      expect(isStrictReadOnlyShellCommand(cmd, { actsForOwner: false }), cmd).toBe(false)
    }

    for (const allowedExternalLog of [
      'git log -n 3 --oneline',
      'git log -5 --stat --name-only',
      'git log --max-count=2 --pretty=short --date=iso'
    ]) {
      expect(isStrictReadOnlyShellCommand(allowedExternalLog, { actsForOwner: false }), allowedExternalLog).toBe(true)
    }

    // Disallow mixing <rev>:<path> with another rev or pathspec in git show
    expect(isStrictReadOnlyShellCommand('git show HEAD:README.md HEAD', { actsForOwner: true })).toBe(false)
    expect(isStrictReadOnlyShellCommand('git show HEAD:README.md -- src/a.ts', { actsForOwner: true })).toBe(false)

    // Real git repo with nested and uppercase secret files
    const repoDir = makeTempDir('pelago-r2-02-git-')
    mkdirSync(join(repoDir, 'services', 'api'), { recursive: true })
    mkdirSync(join(repoDir, 'config'), { recursive: true })
    mkdirSync(join(repoDir, 'src'), { recursive: true })
    const gitEnv = {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com'
    }
    execFileSync('git', ['init'], { cwd: repoDir, env: gitEnv, stdio: 'pipe' })
    writeFileSync(join(repoDir, 'services', 'api', '.env'), 'NESTED_SECRET=nested_val_111\n', 'utf8')
    writeFileSync(join(repoDir, 'config', 'SECRET.ENV'), 'UPPER_SECRET=upper_val_222\n', 'utf8')
    writeFileSync(join(repoDir, 'config', 'Server.KEY'), 'KEY_BODY=key_val_333\n', 'utf8')
    writeFileSync(join(repoDir, 'src', 'app.ts'), 'export const v = 1\n', 'utf8')
    execFileSync('git', ['add', '.'], { cwd: repoDir, env: gitEnv, stdio: 'pipe' })
    execFileSync('git', ['commit', '-m', 'seed'], { cwd: repoDir, env: gitEnv, stdio: 'pipe' })

    const showRes = await runDirectSandboxedShell({
      launchDirectory: repoDir,
      sessionId: 'sess-r2-02',
      command: 'git show HEAD',
      timeoutMs: 15_000
    })
    expect(showRes.isError).toBe(false)
    expect(showRes.combinedText).toContain('export const v = 1')
    expect(showRes.combinedText).not.toContain('nested_val_111')
    expect(showRes.combinedText).not.toContain('upper_val_222')
    expect(showRes.combinedText).not.toContain('key_val_333')

    // Modify all nested/uppercase secrets + src/app.ts and check git diff
    writeFileSync(join(repoDir, 'services', 'api', '.env'), 'NESTED_SECRET=nested_mod_444\n', 'utf8')
    writeFileSync(join(repoDir, 'config', 'SECRET.ENV'), 'UPPER_SECRET=upper_mod_555\n', 'utf8')
    writeFileSync(join(repoDir, 'config', 'Server.KEY'), 'KEY_BODY=key_mod_666\n', 'utf8')
    writeFileSync(join(repoDir, 'src', 'app.ts'), 'export const v = 2\n', 'utf8')

    const diffRes = await runDirectSandboxedShell({
      launchDirectory: repoDir,
      sessionId: 'sess-r2-02',
      command: 'git diff',
      timeoutMs: 15_000
    })
    expect(diffRes.isError).toBe(false)
    expect(diffRes.combinedText).toContain('export const v = 2')
    expect(diffRes.combinedText).not.toContain('nested_mod_444')
    expect(diffRes.combinedText).not.toContain('upper_mod_555')
    expect(diffRes.combinedText).not.toContain('key_mod_666')
  })
})
