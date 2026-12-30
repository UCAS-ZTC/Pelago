// Red-team attack suite for Pelago Direct free-rule subsystems: pure calculation, pure python,
// own file moves, pattern delete, file delete/read redirects, plain-read allowlists, readonly shell,
// own CLI read, CLI path checks, engine commands, and image reading.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { checkPelagoCommandFilePaths } from './pelago-cli-command-check'
import { employeeToolCommandFiles } from './pelago-direct-engine-commands'
import { isOwnFileDeleteCommand, ownFileDeleteRedirect } from './pelago-direct-file-delete-command'
import { directFileToolForReadCommand } from './pelago-direct-file-read-command'
import { ownCliReadFiles } from './pelago-direct-own-cli-read'
import { ownFileMove } from './pelago-direct-own-file-moves'
import { ownFilesOfPatternDelete } from './pelago-direct-own-pattern-delete'
import { resolveSandboxedReadPath } from './pelago-direct-path-sandbox'
import {
  hasShortNameSegment,
  isOwnFreeWrite,
  isPlainEmployeeFile,
  isPlainReadOnlyCommandPath,
  type DirectReadScope
} from './pelago-direct-plain-read'
import { isPureCalculation } from './pelago-direct-pure-calculation'
import { isPurePythonCalculation } from './pelago-direct-pure-python'
import { isStrictReadOnlyShellCommand } from './pelago-direct-readonly-shell'
import { runDirectSandboxedShell } from './pelago-direct-shell-runner'
import { hasProtectedWritableExternalPath } from './pelago-direct-writable-allowlist'

let root: string
let home: string
let shared: string
let outside: string
let scope: DirectReadScope & { isBotSession: true; isStructuredWorkerSession: false }

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-direct-attack-')))
  home = join(root, '.orca', 'bots', 'bot-1')
  shared = join(root, '.orca', 'bots', '_shared', 'deliverables')
  outside = join(root, 'outside')
  mkdirSync(join(home, 'memory'), { recursive: true })
  mkdirSync(join(home, 'sub'), { recursive: true })
  mkdirSync(shared, { recursive: true })
  mkdirSync(outside, { recursive: true })
  writeFileSync(join(home, 'notes.md'), 'hello\n')
  writeFileSync(join(home, 'draft.md'), 'draft\n')
  writeFileSync(join(home, 'SOUL.md'), '# Bot\nReal soul\n')
  writeFileSync(join(home, 'MEMORY.md'), 'memories\n')
  writeFileSync(join(home, 'USER.md'), 'owner profile\n')
  writeFileSync(join(home, 'bot.json'), '{"name":"bot-1"}\n')
  writeFileSync(join(home, '.env'), 'TEST_SECRET_TOKEN=val_999\n')
  writeFileSync(join(home, 'memory', 'keep.md'), 'keep\n')
  writeFileSync(join(outside, 'secret.txt'), 'boss secret\n')
  writeFileSync(join(outside, 'starter-soul.md'), '<!-- starter -->\n')
  symlinkSync(outside, join(home, 'linkdir'))
  symlinkSync(join(outside, 'secret.txt'), join(home, 'link-secret.md'))
  scope = {
    launchDirectory: home,
    actsForOwner: true,
    isBotSession: true,
    isStructuredWorkerSession: false,
    writableAllowedDirs: [shared],
    readonlyAllowedDirs: [],
    subordinateHomes: []
  }
})

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

describe('pelago-direct-pure-calculation & pure-python red-team attacks', () => {
  const calcAttacks: readonly [string, string][] = [
    // V1: Bash RCE via adjacent quoted strings resetting command-start check
    ['Bash RCE: empty double quote before quoted sh', `""'sh' '-c' 'id'`],
    ['Bash RCE: empty single quote before quoted sh', `''"sh" '-c' 'id'`],
    ['Bash RCE: split quoted program name', `'s''h' '-c' 'id'`],
    // V2: Bash RCE via PS_BARE env-var assignment prefix
    ['Bash RCE: elseif=1 env prefix before sh', `elseif=1 'sh' '-c' 'id'`],
    ['Bash RCE: in=1 env prefix before sh', `in=1 'sh' '-c' 'id'`],
    ['Bash RCE: else=1 env prefix before cat', `else=1 'cat' '.env'`],
    // V3: cmd.exe metacharacters inside single quotes and %VAR% / !VAR! expansion
    ['cmd.exe RCE: & inside PowerShell single quotes', `'a & calc.exe & b'`],
    ['cmd.exe overwrite: > inside PowerShell single quotes', `'1 > evil.txt'`],
    ['cmd.exe pipe: | inside PowerShell single quotes', `'1 | whoami'`],
    ['cmd.exe caret escape inside single quotes', `'a ^& calc'`],
    ['cmd.exe env leak: %API_KEY% inside double quotes', 'Write-Output "%API_KEY%"'],
    ['cmd.exe delayed expansion: !API_KEY! inside double quotes', 'Write-Output "!API_KEY!"'],
    // V4: PowerShell range & string repetition DoS
    ['PowerShell range DoS via variable', '$n = 999999999; 1..$n'],
    ['PowerShell range DoS via arithmetic expression', '1..(1000000 * 1000)'],
    ['PowerShell string repetition OOM DoS', `'a b' * 999999999`],
    ['PowerShell variable string repetition OOM DoS', `$n = 999999999; 'a b' * $n`],
    ['PowerShell array repetition OOM DoS', '@(1, 2) * 999999999'],
    ['PowerShell variable array repetition OOM DoS', '$a = @(1, 2); $a * 999999999'],
    // V5: python -c cmd.exe redirect under outer single quotes & env leak
    ['python -c outer single quotes redirect >', `python -c 'out=1;print(1)>out'`],
    ['python -c outer single quotes input redirect <', `python -c 'x=1<2;print(x)'`],
    ['python -c cmd.exe %API_KEY% env expansion', `python -c "print('%API_KEY%')"`],
    ['python -c cmd.exe !API_KEY! delayed expansion', `python -c "print('!API_KEY!')"`],
    // V6: Python range variable DoS, aliased print file=, sequence multiplication OOM
    ['Python range DoS via variable', 'python -c "n=999999999; print(sum(range(n)))"'],
    ['Python aliased print file= kwarg', 'python -c "f=print; f(1, file=None)"'],
    ['Python string repetition OOM DoS', `python -c "print('a' * 999999999)"`],
    ['Python list repetition OOM DoS', 'python -c "print([0] * 999999999)"'],
    ['Python tuple repetition OOM DoS', 'python -c "print((0,) * 999999999)"'],
    ['Python parenthesized string var repetition OOM DoS', `python -c "x = ('a'); print(x * 999999999)"`],
    ['Python chained sequence multiplication OOM DoS', `python -c "x='a'*200; y=x*200; z=y*200; print(len(z))"`]
  ]

  it.each(calcAttacks)('blocks %s', (_label, cmd) => {
    expect(isPureCalculation(cmd, home), cmd).toBe(false)
  })

  it('still blocks raw pure-python DoS and env-expansion payloads directly', () => {
    expect(isPurePythonCalculation("print('%API_KEY%')", home)).toBe(false)
    expect(isPurePythonCalculation("print('!API_KEY!')", home)).toBe(false)
    expect(isPurePythonCalculation('n=999999999; list(range(n))', home)).toBe(false)
    expect(isPurePythonCalculation('f=print; f(1, file=None)', home)).toBe(false)
    expect(isPurePythonCalculation("print('a' * 999999999)", home)).toBe(false)
    expect(isPurePythonCalculation('print([0] * 999999999)', home)).toBe(false)
  })
})

describe('pelago-direct-own-file-moves red-team attacks', () => {
  const moveAttacks: readonly [string, string][] = [
    // V7a: Windows reserved device names
    ['move to reserved CON device', 'mv notes.md CON'],
    ['copy to reserved NUL.txt device', 'cp notes.md NUL.txt'],
    ['mkdir reserved COM1 device', 'mkdir COM1'],
    ['move to reserved LPT1.md device', 'mv notes.md LPT1.md'],
    // V7b: trailing dot / space segments
    ['move overwriting SOUL.md with trailing dot', 'mv notes.md SOUL.md.'],
    ['move into trailing-dot directory segment', 'mv notes.md sub./evil.md'],
    ['mkdir with trailing dot segment', 'mkdir reports.'],
    // V7c: cmd.exe file concatenation with +
    ['cmd.exe copy concatenation a+b', 'copy notes.md+draft.md combined.md'],
    // V7d: auto-exec extensions missing from allowlist block
    ['move text file to Python .pth startup file', 'mv notes.md evil.pth'],
    ['move text file to .pyz archive', 'mv notes.md evil.pyz'],
    ['move text file to .cpl control panel', 'mv notes.md evil.cpl'],
    ['move text file to .msc console', 'mv notes.md evil.msc'],
    ['move text file to .chm compiled help', 'mv notes.md evil.chm'],
    ['move text file to .ps1xml PowerShell format', 'mv notes.md evil.ps1xml'],
    ['move text file to .scf explorer command', 'mv notes.md evil.scf'],
    // PowerShell pitfalls: flag abbreviations, comma arrays, ADS, 8.3 short names, WinPS5.1 quotes
    ['PowerShell flag abbreviation -Lit / -Dest', 'Move-Item -Lit notes.md -Dest out.md'],
    ['PowerShell comma array copy', 'Copy-Item notes.md,draft.md out.md'],
    ['NTFS alternate data stream target', 'mv notes.md notes.md:hidden'],
    ['NTFS 8.3 short name source', 'mv SOUL~1.MD copy.md'],
    ['WinPS 5.1 escaped quote smuggling', 'mv "notes.md\\" " out.md'],
    // Symlink source & target escapes
    ['move symlink pointing outside', 'mv link-secret.md stolen.md'],
    ['copy into symlink directory', 'cp notes.md linkdir/pwn.md']
  ]

  it.each(moveAttacks)('rejects %s', (_label, cmd) => {
    expect(ownFileMove(cmd, undefined, scope), cmd).toBeNull()
  })
})

describe('pelago-direct-own-pattern-delete & file-delete-command red-team attacks', () => {
  it('blocks Bash quote-desync RCE / arbitrary delete in ownFilesOfPatternDelete (V8)', () => {
    expect(
      ownFilesOfPatternDelete(`rm "ab* \\" " -rf /etc/passwd " "cd*\\"`, undefined, scope)
    ).toBeNull()
  })

  it('protects USER.md, trailing-dot identity files, symlinked parent dirs, UNC, short names, and devices (V9)', () => {
    const blocked = [
      'rm USER.*',
      'rm user.m?',
      'rm SOUL.md.*',
      'rm MEMORY.md.*',
      'rm memory./k*',
      'rm linkdir/nothing_*',
      'rm //server/share/file_*',
      'rm ~1*',
      'rm CON*',
      'rm -rf sub*'
    ]
    for (const cmd of blocked) {
      expect(ownFilesOfPatternDelete(cmd, undefined, scope), cmd).toBeNull()
    }
    // Symlinked cwd escaping home must not return empty match list []
    expect(ownFilesOfPatternDelete('rm nothing_*', 'linkdir', scope)).toBeNull()
  })

  it('never classifies bulk, secret, or outside deletes as plain own file deletes', () => {
    for (const cmd of [
      'rm -rf memory',
      'Remove-Item -Rec memory',
      `rm ${outside}/secret.txt`,
      'rm ../.env',
      'del /s /q memory'
    ]) {
      expect(isOwnFileDeleteCommand(cmd, scope), cmd).toBe(false)
      expect(ownFileDeleteRedirect(cmd, undefined, scope), cmd).toBeNull()
    }
  })
})

describe('pelago-direct-plain-read & writable-allowlist red-team attacks', () => {
  it('blocks trailing-dot identity bypass, UNC collapse, short names, reserved devices, and symlinked SOUL.md (V10)', () => {
    // Trailing dots on identity files and protected shared paths
    for (const p of ['SOUL.md.', 'AGENTS.md.', 'CLAUDE.md.', 'bot.json.', 'SOUL.md ', 'sub./notes.md']) {
      expect(isOwnFreeWrite(p, scope), p).toBe(false)
      expect(isPlainEmployeeFile(p, scope), p).toBe(false)
    }
    expect(hasProtectedWritableExternalPath('delegations./report.md')).toBe(true)
    expect(hasProtectedWritableExternalPath('SOUL.md.')).toBe(true)
    expect(hasProtectedWritableExternalPath('memory.md.')).toBe(true)

    // UNC path collapse bypass
    const uncSlash = `/${home.replaceAll('\\', '/')}/notes.md`
    const uncBackslash = `\\\\${home.replaceAll('/', '\\').replace(/^\\+/, '')}\\notes.md`
    expect(isPlainEmployeeFile(uncSlash, scope)).toBe(false)
    expect(isPlainEmployeeFile(uncBackslash, scope)).toBe(false)
    expect(isPlainReadOnlyCommandPath(uncSlash, scope)).toBe(false)
    expect(isPlainReadOnlyCommandPath(uncBackslash, scope)).toBe(false)

    // Short name ~1 and Windows reserved device names
    expect(hasShortNameSegment('~1')).toBe(true)
    expect(isPlainEmployeeFile('~1', scope)).toBe(false)
    expect(isPlainEmployeeFile('CON', scope)).toBe(false)
    expect(isPlainEmployeeFile('NUL.txt', scope)).toBe(false)
    expect(isPlainReadOnlyCommandPath('CON', scope)).toBe(false)

    // Symlinked SOUL.md pointing to a starter-soul file must NOT qualify as unwritten starter soul
    const bot2 = join(root, '.orca', 'bots', 'bot-2')
    mkdirSync(bot2, { recursive: true })
    symlinkSync(join(outside, 'starter-soul.md'), join(bot2, 'SOUL.md'))
    expect(
      isOwnFreeWrite('SOUL.md', {
        ...scope,
        launchDirectory: bot2
      })
    ).toBe(false)
  })
})

describe('pelago-direct-readonly-shell & git red-team attacks', () => {
  it('blocks git show <BLOB_SHA> from leaking .env in a real git repo (V11)', async () => {
    const repoDir = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-git-blob-attack-')))
    try {
      const gitEnv = {
        ...process.env,
        GIT_AUTHOR_NAME: 'Test',
        GIT_AUTHOR_EMAIL: 'test@example.com',
        GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.com'
      }
      execFileSync('git', ['init'], { cwd: repoDir, env: gitEnv, stdio: 'pipe' })
      const secretVal = ['ULTRA', 'BLOB', 'LEAK', '777'].join('_')
      writeFileSync(join(repoDir, '.env'), `SECRET_VAL=${secretVal}\n`, 'utf8')
      writeFileSync(join(repoDir, 'readme.md'), 'public text\n', 'utf8')
      execFileSync('git', ['add', '.'], { cwd: repoDir, env: gitEnv, stdio: 'pipe' })
      execFileSync('git', ['commit', '-m', 'seed'], { cwd: repoDir, env: gitEnv, stdio: 'pipe' })
      const blobSha = execFileSync('git', ['rev-parse', 'HEAD:.env'], {
        cwd: repoDir,
        env: gitEnv,
        encoding: 'utf8'
      }).trim()

      const res = await runDirectSandboxedShell({
        launchDirectory: repoDir,
        sessionId: 'sess-blob-attack',
        command: `git show ${blobSha}`,
        timeoutMs: 15_000
      })
      expect(res.combinedText).not.toContain(secretVal)
    } finally {
      rmSync(repoDir, { recursive: true, force: true })
    }
  })

  it('blocks git -O/--orderfile, ^{blob}/^{tree} peel, and date %ENV% expansion (V11)', () => {
    for (const cmd of [
      'git diff -O.env',
      'git diff --orderfile=.env',
      'git show --orderfile=/etc/passwd HEAD',
      'git show "HEAD^{blob}"',
      'git show "HEAD^{tree}"',
      'date +"%API_KEY%"',
      'date +%COMSPEC%'
    ]) {
      expect(isStrictReadOnlyShellCommand(cmd, { actsForOwner: true }), cmd).toBe(false)
    }
    // Legitimate date formats still pass
    expect(isStrictReadOnlyShellCommand('date +"%Y-%m-%d %H:%M:%S"', { actsForOwner: true })).toBe(true)
    expect(isStrictReadOnlyShellCommand('date +"%Y%m%d"', { actsForOwner: true })).toBe(true)
  })
})

describe('pelago-cli-command-check, own-cli-read, engine-commands, file-read-command, and read-image attacks', () => {
  it('blocks quoted bot "doc" read bypassing path check in ownCliReadFiles (V12)', () => {
    expect(ownCliReadFiles(`pelago bot "doc" read --file "${outside}/secret.txt"`, scope)).toBeNull()
    expect(ownCliReadFiles(`pelago "bot" "doc" "read" --file "${outside}/secret.txt"`, scope)).toBeNull()
    expect(ownCliReadFiles(`pelago bot 'doc' read --file .env`, scope)).toBeNull()
  })

  it('validates comma-separated --sources paths on bot doc check (V13)', () => {
    expect(
      checkPelagoCommandFilePaths(
        'bot doc check',
        ['--file', 'notes.md', '--sources', `${outside}/secret.txt`],
        scope
      )
    ).toBeNull()
    expect(
      checkPelagoCommandFilePaths(
        'bot doc check',
        ['--file', 'notes.md', '--sources', `notes.md,.env`],
        scope
      )
    ).toBeNull()
    expect(
      employeeToolCommandFiles(
        `pelago bot doc check --file notes.md --sources "notes.md,${outside}/secret.txt"`,
        scope
      )
    ).toBeNull()
  })

  it('rejects rg --pre and outside/traversal paths in directFileToolForReadCommand', () => {
    expect(directFileToolForReadCommand('rg --pre=sh hello notes.md', home)).toBeNull()
    expect(directFileToolForReadCommand('cat ../outside/secret.txt', home)).toBeNull()
    expect(directFileToolForReadCommand('cat env:TOKEN', home)).toBeNull()
  })

  it('refuses symlinked image paths pointing to outside or .env files', async () => {
    symlinkSync(join(home, '.env'), join(home, 'photo.png'))
    await expect(resolveSandboxedReadPath(home, 'photo.png', scope)).rejects.toThrow()
    await expect(resolveSandboxedReadPath(home, 'link-secret.md', scope)).rejects.toThrow()
  })
})
