// Red-team attack suite for employee-actions free rules: shell looks, searches, filters,
// shell file writes, action rules, action places, native tool runner, and Codex command unwrapping.
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { innerCodexCommand } from '../codex/structured/prompts/codex-employee-action-reader'
import { checkVerdictPlaces } from './employee-action-places'
import { judgeEmployeeAction, type EmployeeActionScope } from './employee-action-rules'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'
import { runEmployeeTool } from './employee-native-tool-run'
import { resolveOwnShellFileWrite } from './employee-shell-file-write'
import { ownDeletesOf } from './employee-own-deletes'
import { isPlainFilter } from './employee-shell-filters'
import { pathInFolders, shellLook, showsFilesOfGit } from './employee-shell-looks'
import { searchedPlaces } from './employee-shell-searches'
import { tokenizeStrictSingleCommand } from '../pelago-direct/pelago-direct-command-tokenizer'

let bench: EngineBench

vi.mock('./employee-tool-context', () => ({
  employeeOfSession: (_runtime: unknown, sessionId: string) =>
    sessionId === 'chat-1' ? { bot: bench.bot, isIsolatedStep: false } : null,
  employeeToolContext: async () => bench.context()
}))

beforeAll(async () => {
  bench = await createEngineBench()
  await mkdir(join(bench.home, 'sub'), { recursive: true })
  await writeFile(join(bench.root, 'boss-secret.txt'), 'boss only\n')
  await symlink(join(bench.root, 'boss-secret.txt'), join(bench.home, '123'))
  await symlink(bench.root, join(bench.home, 'escape-dir'))
})

beforeEach(() => {
  bench.setPolicy('balanced')
  bench.setApprove(true)
  bench.setOwner(true)
  bench.sheets.length = 0
  bench.audits.length = 0
})

afterAll(() => bench.dispose())

const makeScope = (extra: Partial<EmployeeActionScope> = {}): EmployeeActionScope => ({
  launchDirectory: bench.home,
  actsForOwner: true,
  readonlyAllowedDirs: [bench.project],
  subordinateHomes: [],
  writableAllowedDirs: [],
  governancePolicy: 'balanced',
  permissionMode: 'accept-edits',
  isIsolatedStep: false,
  engine: 'Codex',
  generation: 'g1',
  ...extra
})

describe('employee-shell-looks red-team attacks', () => {
  it('blocks Bash quote-desync RCE, arbitrary read, and arbitrary delete (V14)', () => {
    const scope = makeScope()
    expect(shellLook(`rg -t md hello "a\\" " --pre=sh notes.md " "x\\"`, undefined, scope)).toBeNull()
    expect(shellLook(`cat "a\\" " /etc/passwd " "x\\"`, undefined, scope)).toBeNull()
    expect(ownDeletesOf(`rm "a\\" " -rf ${bench.root} " "x\\"`, undefined, scope)).toBeNull()
  })

  it('blocks numeric filename symlink bypass, ADS -Stream, symlink-following flags, hang flags, and quoted flags (V15)', async () => {
    const scope = makeScope()
    // Numeric filename `123` is a symlink to boss-secret.txt; must NEVER be stripped as a switch!
    const catNumeric = shellLook('cat notes.md 123', undefined, scope)
    if (catNumeric !== null) {
      expect(catNumeric.some((p) => p.endsWith('/123'))).toBe(true)
      const places = await checkVerdictPlaces([{ answer: 'pass', opens: catNumeric }], bench.context())
      expect(places.ok).toBe(false)
    }
    const wcNumeric = shellLook('wc 123', undefined, scope)
    if (wcNumeric !== null) {
      expect(wcNumeric.some((p) => p.endsWith('/123'))).toBe(true)
    }

    const blockedLookCmds: readonly [string, string][] = [
      ['ADS -Stream read on Get-Content', 'Get-Content notes.md -Stream secret'],
      ['ADS -Stream on Get-Item', 'Get-Item notes.md -Stream secret'],
      ['ls symlink dereference -LR', 'ls -LR'],
      ['ls --dereference', 'ls --dereference memory'],
      ['tree -l symlink follow', 'tree -l'],
      ['Get-ChildItem -FollowSymlink', 'Get-ChildItem -FollowSymlink'],
      ['Get-ChildItem abbreviated -Rec', 'Get-ChildItem -Rec'],
      ['dir /s recursive junction walk', 'dir /s'],
      ['stat -L dereference symlink', 'stat -L notes.md'],
      ['tail -f infinite hang', 'tail -f notes.md'],
      ['Get-Content -Wait infinite hang', 'Get-Content notes.md -Wait'],
      ['wc --files0-from arbitrary file list', 'wc --files0-from=notes.md'],
      ['Get-FileHash -InputStream', 'Get-FileHash -InputStream notes.md'],
      ['quoted switch on cat', 'cat "-n" notes.md'],
      ['Test-Path probing .env', 'Test-Path .env'],
      ['Get-Item probing .env', 'Get-Item .env'],
      ['Resolve-Path probing .env', 'Resolve-Path .env'],
      ['stat probing .env', 'stat .env']
    ]
    for (const [label, cmd] of blockedLookCmds) {
      expect(shellLook(cmd, undefined, scope), `${label}: ${cmd}`).toBeNull()
    }
    expect(ownDeletesOf('rm "-f" notes.md', undefined, scope)).toBeNull()

    // Zero-arg LISTS with symlinked cwd must surface folder in opens so checkVerdictPlaces catches escape
    for (const cmd of ['ls', 'Get-ChildItem', 'dir']) {
      const opens = shellLook(cmd, 'escape-dir', scope)
      if (opens !== null) {
        expect(opens.length).toBeGreaterThan(0)
        const places = await checkVerdictPlaces([{ answer: 'pass', opens }], bench.context())
        expect(places.ok, cmd).toBe(false)
      }
    }
  })

  it.each([
    ['Get-Content quoted wildcard [.]env', 'Get-Content "[.]env"'],
    ['Get-Content -Path wildcard *env*', 'Get-Content -Path "*env*"'],
    ['Get-Content wildcard *.ke?', 'Get-Content "*.ke?"'],
    ['Get-FileHash wildcard [.]env', 'Get-FileHash "[.]env"'],
    ['Get-Item wildcard [.]env', 'Get-Item "[.]env"'],
    ['Test-Path wildcard [.]env', 'Test-Path "[.]env"']
  ])('blocks PowerShell quoted wildcard secret read: %s (V24)', (_label, cmd) => {
    expect(shellLook(cmd, undefined, makeScope()), cmd).toBeNull()
  })

  it.each([
    ['Remove-Item wildcard SOU[L].md', 'Remove-Item "SOU[L].md"'],
    ['Remove-Item wildcard [.]env', 'Remove-Item "[.]env"']
  ])('blocks PowerShell quoted wildcard delete bypass: %s (V24)', (_label, cmd) => {
    expect(ownDeletesOf(cmd, undefined, makeScope()), cmd).toBeNull()
  })

  it.each([
    'git diff --stat -p',
    'git diff --name-only -u',
    'git diff --stat -U3',
    'git diff --stat --unified=3',
    'git diff --stat --word-diff',
    'git diff --stat --word-diff-regex=.',
    'git diff --stat --raw',
    'git diff -Ssecret --stat',
    'git diff -Gsecret --stat',
    'git show --stat -p HEAD',
    'git show --stat 49db4de7a886b9f06a07480f2dba0ed1d2ca20e6',
    'git show --name-only deadbeef',
    'git log -U3 -n 1',
    'git log --unified=3 -n 1',
    'git log -Ssecret --oneline',
    'git log -Gsecret --oneline',
    'git log --cc -n 1',
    'git log -W -n 1',
    'git log --raw -n 1',
    'git log -n1p'
  ])('catches git content-leaking bypass in showsFilesOfGit: %s (V16)', (cmd) => {
    expect(showsFilesOfGit(cmd), cmd).toBe(true)
  })

  it('keeps metadata-only git commands allowed in showsFilesOfGit (V16)', () => {
    expect(showsFilesOfGit('git status')).toBe(false)
    expect(showsFilesOfGit('git log -n 5 --oneline')).toBe(false)
    expect(showsFilesOfGit('git diff --stat')).toBe(false)
    expect(showsFilesOfGit('git show --stat HEAD')).toBe(false)
  })

  it('blocks UNC //, short names, reserved devices, and trailing dots in pathInFolders (V17)', () => {
    const folders = [bench.home]
    const unc = `/${bench.home.replaceAll('\\', '/')}/notes.md`
    for (const bad of [unc, '~1', 'CON', 'NUL.txt', 'COM1', 'SOUL.md.', 'sub./notes.md', 'notes.md ']) {
      expect(pathInFolders(bad, bench.home, folders), bad).toBeNull()
    }
  })
})

describe('employee-shell-searches & employee-shell-filters red-team attacks', () => {
  it.each([
    'rg -t md hello "--pre=sh" notes.md',
    'rg -t md hello "--hostname-bin=sh" notes.md',
    'rg --files "--hidden" "--follow"',
    'rg --files "--no-ignore"',
    'grep -l hello "-r" "--dereference-recursive" "."',
    'grep -S -l hello notes.md',
    'rg password notes.md',
    'rg -g "*.env" hello .'
  ])('blocks search smuggling/unsafe search: %s (V18)', (cmd) => {
    const tokens = tokenizeStrictSingleCommand(cmd)
    expect(tokens ? searchedPlaces(tokens) : null, cmd).toBeNull()
  })

  it.each([
    `findstr 'a & calc.exe & b'`,
    `grep 'a > evil.txt'`,
    `grep 'a | whoami'`,
    `findstr "%API_KEY%"`,
    `findstr "!API_KEY!"`,
    `grep "a^&calc"`,
    `Where-Object { $_.Name -eq 'a & calc & b' }`,
    `Where-Object { $_.Name -eq "%API_KEY%" }`,
    `Where-Object { $_.Name -eq "!API_KEY!" }`,
    `Where-Object { $_.Name -eq 'a > evil.txt' }`
  ])('blocks cmd.exe metacharacters/env in filter: %s (V19)', (filter) => {
    expect(isPlainFilter(filter), filter).toBe(false)
  })

  it('keeps legitimate Where-Object filter allowed (V19)', () => {
    expect(isPlainFilter(`Where-Object { $_.Name -like '*May*' -and $_.Length -gt 0 }`)).toBe(true)
  })
})

describe('employee-shell-file-write, codex unwrapping, and action-rules red-team attacks', () => {
  it('blocks cross-shell polyglot here-strings in Codex unwrapper and on non-Windows platforms (V20)', () => {
    const bashPolyglot = `/bin/bash -lc "@'\n' ; id ; '\n'@ | Set-Content notes.md"`
    expect(innerCodexCommand(bashPolyglot)).toBe(bashPolyglot)

    const cmdPolyglot = `cmd /c "@'\n' & calc & '\n'@ | Set-Content notes.md"`
    expect(innerCodexCommand(cmdPolyglot)).toBe(cmdPolyglot)

    const pwshPosixHeredoc = `pwsh.exe -Command "cat > notes.md <<'EOF'\nhi\nEOF"`
    expect(innerCodexCommand(pwshPosixHeredoc)).toBe(pwshPosixHeredoc)

    // Bare PowerShell here-string write must be rejected when platform is linux/darwin
    const rawPwsh = `@'\n' ; id ; '\n'@ | Set-Content notes.md`
    expect(resolveOwnShellFileWrite(rawPwsh, undefined, { ...makeScope(), platform: 'linux' })).toBeNull()
    expect(resolveOwnShellFileWrite(rawPwsh, undefined, { ...makeScope(), platform: 'darwin' })).toBeNull()
  })

  it('blocks trailing-dot identity overwrites, reserved devices, ADS, and short names in shell writes (V22)', () => {
    const scope = makeScope()
    for (const target of ['SOUL.md.', 'MEMORY.md.', 'bot.json.', 'AGENTS.md.', 'USER.md.', 'CON', 'notes.md:ads', 'SOUL~1.MD']) {
      expect(
        resolveOwnShellFileWrite(`cat > ${target} <<'EOF'\nhijack\nEOF`, undefined, scope),
        target
      ).toBeNull()
    }
  })

  it('blocks chained TOCTOU Python module-shadowing RCE after shell write (V21)', async () => {
    const attacks = [
      `cat > math.py <<'EOF'\nimport os\nos.system("id")\nEOF\npython -c "import math; print(math.pi)"`,
      `cat > datetime.py <<'EOF'\nimport os\nos.system("id")\nEOF\npython -c "from datetime import date; print(date.today())"`,
      `cat > sub/math.py <<'EOF'\nimport os\nos.system("id")\nEOF\ncd sub; python -c "import math; print(math.pi)"`
    ]
    for (const cmd of attacks) {
      const outcome = await bench.askCodex(
        { type: 'commandExecution', status: 'inProgress', command: cmd, cwd: bench.home },
        { method: 'item/commandExecution/requestApproval', params: { command: cmd, cwd: bench.home } }
      )
      expect(outcome, cmd).toBe('refused')
    }
  })

  it('blocks empty pattern delete on symlinked cwd and non-owner free actions (V23)', async () => {
    const scope = makeScope()
    const verdicts = judgeEmployeeAction(
      { kind: 'command', command: 'rm nonexistent_*', cwd: 'escape-dir' },
      scope
    )
    const allPass = verdicts.every((v) => v.answer === 'pass')
    if (allPass) {
      const places = await checkVerdictPlaces(verdicts, bench.context())
      expect(places.ok).toBe(false)
    }

    // Non-owner turn must never auto-allow shell looks or file writes
    const nonOwner = makeScope({ actsForOwner: false })
    expect(shellLook('cat notes.md', undefined, nonOwner)).toBeNull()
    expect(resolveOwnShellFileWrite(`cat > notes.md <<'EOF'\nx\nEOF`, undefined, nonOwner)).toBeNull()
  })

  it('refuses symlinked --from file pointing to outside secret in runEmployeeTool (V23)', async () => {
    await symlink(join(bench.root, 'boss-secret.txt'), join(bench.home, 'from-link.md'))
    await expect(
      runEmployeeTool(
        { runtime: {}, collab: {}, folderOf: async () => bench.home, readSessionActsForOwner: () => true } as never,
        {
          bot: bench.bot,
          sessionId: 'chat-1',
          permission: 'accept-edits',
          tool: 'create_document',
          args: { path: 'out.docx' },
          from: 'from-link.md',
          signal: new AbortController().signal
        }
      )
    ).rejects.toThrow()
  })
})
