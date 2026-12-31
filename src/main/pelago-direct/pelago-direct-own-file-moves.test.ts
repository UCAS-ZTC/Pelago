// Unit, security-fence, real-path, audit, and 3-engine parity tests for own-file moves, copies, and mkdir.
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { starterSoul } from '../../shared/bot-soul'
import { createEngineBench } from '../employee-actions/employee-engines.test-fixture'
import { textFileRefusal } from './pelago-direct-bot-text-file'
import {
  ownFileMove,
  parseOwnFileMoveCommand,
  type OwnFileMoveScope
} from './pelago-direct-own-file-moves'
import { capturePreExecutionAuditState } from './pelago-direct-tool-exec-audit'

describe('pelago-direct-own-file-moves', () => {
  let root: string
  let home: string
  let deliverables: string
  let exportsDir: string
  let subHome: string
  let peerHome: string
  let outsideDir: string
  let scope: OwnFileMoveScope

  beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'pelago-own-moves-')))
    home = join(root, '.orca', 'bots', 'bot-1')
    deliverables = join(root, '.orca', 'bots', '_shared', 'deliverables')
    exportsDir = join(root, '.orca', 'bots', '_shared', 'exports')
    subHome = join(root, '.orca', 'bots', 'bot-sub')
    peerHome = join(root, '.orca', 'bots', 'bot-peer')
    outsideDir = join(root, 'outside')

    await Promise.all([
      mkdir(join(home, 'plans'), { recursive: true }),
      mkdir(join(home, 'memory'), { recursive: true }),
      mkdir(join(home, 'existing-dir'), { recursive: true }),
      mkdir(join(deliverables, 'delegations'), { recursive: true }),
      mkdir(exportsDir, { recursive: true }),
      mkdir(subHome, { recursive: true }),
      mkdir(peerHome, { recursive: true }),
      mkdir(join(outsideDir, 'nested'), { recursive: true })
    ])

    await Promise.all([
      writeFile(join(home, 'notes.md'), 'notes'),
      writeFile(join(home, 'draft.md'), 'draft'),
      writeFile(join(home, 'bars.py'), 'print(1)\n'),
      writeFile(join(home, 'run.sh'), 'echo hi\n'),
      writeFile(join(home, 'SOUL.md'), starterSoul('Nora')),
      writeFile(join(home, 'MEMORY.md'), '# memory\n'),
      writeFile(join(home, 'memory', '2027-01.md'), 'daily'),
      writeFile(join(home, '.env'), 'SECRET=1\n'),
      writeFile(join(home, 'plans', 'brief.md'), 'brief'),
      writeFile(join(home, 'plans', 'existing.md'), 'exists'),
      writeFile(join(home, 'existing-dir', 'draft.md'), 'already in dir'),
      writeFile(join(deliverables, '2027-01-04春节后盘点表.xlsx'), 'xlsx-bytes'),
      writeFile(join(deliverables, 'delegations', 'd1.md'), 'host managed'),
      writeFile(join(exportsDir, 'weekly.csv'), 'a,b\n1,2\n'),
      writeFile(join(exportsDir, '.env'), 'EXPORT_SECRET=1\n'),
      writeFile(join(subHome, 'report.md'), 'subordinate report'),
      writeFile(join(subHome, '.env'), 'SUB_SECRET=1\n'),
      writeFile(join(peerHome, 'peer.md'), 'peer file'),
      writeFile(join(outsideDir, 'secret.txt'), 'outside'),
      writeFile(join(outsideDir, 'nested', 'deep.md'), 'deep outside')
    ])

    await Promise.all([
      symlink(join(outsideDir, 'secret.txt'), join(home, 'link-file.md')),
      symlink(join(outsideDir, 'missing.txt'), join(home, 'dangling-link.md')),
      symlink(outsideDir, join(home, 'link-dir'))
    ])

    scope = {
      launchDirectory: home,
      actsForOwner: true,
      isBotSession: true,
      isStructuredWorkerSession: false,
      writableAllowedDirs: [deliverables],
      readonlyAllowedDirs: [exportsDir, subHome],
      subordinateHomes: [subHome]
    }
  })

  afterAll(() => rm(root, { recursive: true, force: true }))

  describe('allowed single move, rename, copy, and mkdir commands', () => {
    it('recognizes the chief-of-staff Move-Item Chinese xlsx rename in shared deliverables (real disk & Windows syntax)', () => {
      const from = join(deliverables, '2027-01-04春节后盘点表.xlsx')
      const to = join(deliverables, '2027-01-04打烊后盘点表.xlsx')
      expect(
        ownFileMove(`Move-Item -LiteralPath '${from}' -Destination '${to}'`, undefined, scope)
      ).toEqual({ kind: 'move', from, to })

      // Pure syntax check on the exact Windows backslash single-quoted & double-quoted forms.
      const winFrom = 'D:\\data\\.orca\\bots\\_shared\\deliverables\\2027-01-04春节后盘点表.xlsx'
      const winTo = 'D:\\data\\.orca\\bots\\_shared\\deliverables\\2027-01-04打烊后盘点表.xlsx'
      expect(
        parseOwnFileMoveCommand(`Move-Item -LiteralPath '${winFrom}' -Destination '${winTo}'`)
      ).toEqual({ kind: 'move', from: winFrom, to: winTo })
      expect(
        parseOwnFileMoveCommand(`Move-Item -LiteralPath "${winFrom}" -Destination "${winTo}"`)
      ).toEqual({ kind: 'move', from: winFrom, to: winTo })

      // Rename-Item inside shared deliverables resolves NewName relative to dirname(from), not cwd.
      expect(
        ownFileMove(
          `Rename-Item -LiteralPath '${from}' -NewName '2027-01-04打烊后盘点表.xlsx'`,
          undefined,
          scope
        )
      ).toEqual({ kind: 'move', from, to })
    })

    it.each([
      ['mv positional', 'mv notes.md notes-final.md', 'move', 'notes.md', 'notes-final.md'],
      ['move positional', 'move notes.md notes-final.md', 'move', 'notes.md', 'notes-final.md'],
      ['mi positional', 'mi notes.md notes-final.md', 'move', 'notes.md', 'notes-final.md'],
      ['Move-Item positional', 'Move-Item notes.md notes-final.md', 'move', 'notes.md', 'notes-final.md'],
      ['Move-Item -Path -Destination', 'Move-Item -Path notes.md -Destination notes-final.md', 'move', 'notes.md', 'notes-final.md'],
      ['Move-Item reordered flags', 'Move-Item -Destination notes-final.md -LiteralPath notes.md', 'move', 'notes.md', 'notes-final.md'],
      ['Move-Item into existing folder', 'Move-Item notes.md existing-dir', 'move', 'notes.md', 'existing-dir/notes.md'],
      ['mv into existing folder with trailing slash', 'mv notes.md existing-dir/', 'move', 'notes.md', 'existing-dir/notes.md'],
      ['mv from subfolder to dot (home)', 'mv plans/brief.md .', 'move', 'plans/brief.md', 'brief.md'],
      ['Rename-Item -LiteralPath -NewName', 'Rename-Item -LiteralPath plans/brief.md -NewName brief-v2.md', 'move', 'plans/brief.md', 'plans/brief-v2.md'],
      ['ren positional', 'ren notes.md notes-v2.md', 'move', 'notes.md', 'notes-v2.md'],
      ['rni positional', 'rni notes.md notes-v2.md', 'move', 'notes.md', 'notes-v2.md'],
      ['rename same script extension .py -> .py', 'mv bars.py bars-v2.py', 'move', 'bars.py', 'bars-v2.py'],
      ['disarm script extension .py -> .txt', 'mv bars.py bars.txt', 'move', 'bars.py', 'bars.txt'],
      ['cp own file', 'cp notes.md notes-copy.md', 'copy', 'notes.md', 'notes-copy.md'],
      ['Copy-Item -LiteralPath -Destination', 'Copy-Item -LiteralPath notes.md -Destination notes-copy.md', 'copy', 'notes.md', 'notes-copy.md'],
      ['copy alias', 'copy notes.md notes-copy.md', 'copy', 'notes.md', 'notes-copy.md'],
      ['cpi alias', 'cpi notes.md notes-copy.md', 'copy', 'notes.md', 'notes-copy.md'],
      ['copy MEMORY.md is allowed', 'cp MEMORY.md memory-backup.md', 'copy', 'MEMORY.md', 'memory-backup.md'],
      ['copy inside memory/ is allowed', 'Copy-Item memory/2027-01.md jan-copy.md', 'copy', 'memory/2027-01.md', 'jan-copy.md']
    ] as const)('allows %s', (_label, cmd, kind, relFrom, relTo) => {
      expect(ownFileMove(cmd, undefined, scope)).toEqual({
        kind,
        from: join(home, relFrom),
        to: join(home, relTo)
      })
    })

    it('allows copying from read-only shared exports and subordinate homes into own folder or deliverables', () => {
      const exportFile = join(exportsDir, 'weekly.csv')
      const subFile = join(subHome, 'report.md')
      expect(ownFileMove(`cp '${exportFile}' weekly-copy.csv`, undefined, scope)).toEqual({
        kind: 'copy',
        from: exportFile,
        to: join(home, 'weekly-copy.csv')
      })
      expect(
        ownFileMove(`Copy-Item -LiteralPath '${subFile}' -Destination '${deliverables}'`, undefined, scope)
      ).toEqual({
        kind: 'copy',
        from: subFile,
        to: join(deliverables, 'report.md')
      })
    })

    it('allows creating folders in own home or writable deliverables (including nested and existing real dir)', () => {
      expect(ownFileMove('mkdir reports', undefined, scope)).toEqual({
        kind: 'mkdir',
        to: join(home, 'reports')
      })
      expect(ownFileMove('mkdir -p reports/2027/q1', undefined, scope)).toEqual({
        kind: 'mkdir',
        to: join(home, 'reports', '2027', 'q1')
      })
      expect(ownFileMove('md reports', undefined, scope)).toEqual({
        kind: 'mkdir',
        to: join(home, 'reports')
      })
      expect(
        ownFileMove('New-Item -ItemType Directory -Path reports -Name 2027 -Force', undefined, scope)
      ).toEqual({
        kind: 'mkdir',
        to: join(home, 'reports', '2027')
      })
      expect(
        ownFileMove('New-Item -ItemType Directory -Path . -Name reports', undefined, scope)
      ).toEqual({
        kind: 'mkdir',
        to: join(home, 'reports')
      })
      expect(
        ownFileMove(`New-Item -ItemType Directory -Path '${deliverables}' -Name 2027-01 -Force`, undefined, scope)
      ).toEqual({
        kind: 'mkdir',
        to: join(deliverables, '2027-01')
      })
      expect(ownFileMove('mkdir -p existing-dir', undefined, scope)).toEqual({
        kind: 'mkdir',
        to: join(home, 'existing-dir'),
        toIsExistingDir: true
      })
    })

    it('resolves relative paths from an allowed cwd subfolder', () => {
      expect(ownFileMove('mv brief.md brief-v2.md', 'plans', scope)).toEqual({
        kind: 'move',
        from: join(home, 'plans', 'brief.md'),
        to: join(home, 'plans', 'brief-v2.md')
      })
    })
  })

  describe('disallowed commands (all must return null)', () => {
    it.each([
      ['overwrite existing target file', () => 'mv notes.md draft.md'],
      ['overwrite existing target with cp', () => 'cp notes.md draft.md'],
      ['overwrite inside existing directory', () => 'mv draft.md existing-dir'],
      ['Rename-Item onto existing file', () => 'Rename-Item notes.md draft.md'],
      ['Rename-Item onto existing directory', () => 'Rename-Item notes.md existing-dir'],
      ['Rename-Item with path separator in NewName', () => 'Rename-Item notes.md plans/new.md'],
      ['move outside workspace (absolute)', () => `mv notes.md '${join(outsideDir, 'moved.md')}'`],
      ['move outside workspace (relative ..)', () => 'mv notes.md ../outside-new.md'],
      ['relative path containing .. even returning inside home', () => 'mv notes.md plans/../renamed.md'],
      ['source relative path containing ..', () => 'mv plans/../notes.md renamed.md'],
      ['mkdir with .. segment', () => 'mkdir plans/../newdir'],
      ['source is .env', () => 'mv .env env-copy.txt'],
      ['copy from .env', () => 'cp .env env-copy.txt'],
      ['copy from subordinate .env', () => `cp '${join(subHome, '.env')}' sub-env.txt`],
      ['target is .env', () => 'mv notes.md .env'],
      ['target is SOUL.md (even starter soul)', () => 'mv notes.md SOUL.md'],
      ['source is starter SOUL.md', () => 'mv SOUL.md soul-old.md'],
      ['target is AGENTS.md', () => 'mv notes.md AGENTS.md'],
      ['target is CLAUDE.md', () => 'mv notes.md CLAUDE.md'],
      ['target is bot.json', () => 'mv notes.md bot.json'],
      ['target is dot-prefixed name', () => 'mv notes.md .hidden'],
      ['mkdir dot-prefixed folder', () => 'mkdir .hidden'],
      ['wildcards unquoted *', () => 'mv *.md existing-dir'],
      ['wildcards inside single quotes for Move-Item -Path', () => "Move-Item -Path '*.md' -Destination existing-dir"],
      ['wildcards ? inside quotes', () => "cp 'notes?.md' existing-dir"],
      ['wildcards [] inside quotes', () => "mv 'notes[1].md' new.md"],
      ['Copy-Item with -Recurse', () => 'Copy-Item -Recurse plans plans-copy'],
      ['cp with -r', () => 'cp -r plans plans-copy'],
      ['cp with -R', () => 'cp -R plans plans-copy'],
      ['mv with -f', () => 'mv -f notes.md notes-new.md'],
      ['cp with -f', () => 'cp -f notes.md notes-new.md'],
      ['Move-Item with -Force', () => 'Move-Item -Force notes.md notes-new.md'],
      ['Copy-Item with -Force', () => 'Copy-Item -Force notes.md notes-new.md'],
      ['Rename-Item with -Force', () => 'Rename-Item -Force notes.md notes-new.md'],
      ['mv with any switch (-i)', () => 'mv -i notes.md notes-new.md'],
      ['mv with PowerShell -Path switch (ambiguous in Bash)', () => 'mv -Path notes.md -Destination notes-new.md'],
      ['cp with -p switch', () => 'cp -p notes.md notes-new.md'],
      ['source is symlink', () => 'mv link-file.md renamed.md'],
      ['copy source is symlink', () => 'cp link-file.md copied.md'],
      ['target is dangling symlink', () => 'mv notes.md dangling-link.md'],
      ['target is symlink to directory', () => 'mv notes.md link-dir'],
      ['target parent is symlink directory', () => 'mv notes.md link-dir/renamed.md'],
      ['mkdir onto symlink', () => 'mkdir link-dir'],
      ['mkdir onto existing regular file', () => 'mkdir notes.md'],
      ['move MEMORY.md away', () => 'mv MEMORY.md memory-old.md'],
      ['move file inside memory/ away', () => 'mv memory/2027-01.md jan-moved.md'],
      ['Rename-Item inside memory/', () => 'Rename-Item memory/2027-01.md 2027-01-old.md'],
      ['rename .md to .ps1', () => 'mv notes.md evil.ps1'],
      ['rename .md to .bat', () => 'mv notes.md evil.bat'],
      ['rename .md to .cmd', () => 'mv notes.md evil.cmd'],
      ['rename .md to .exe', () => 'mv notes.md evil.exe'],
      ['rename .md to .sh', () => 'mv notes.md evil.sh'],
      ['rename .md to .js', () => 'mv notes.md evil.js'],
      ['rename .md to .mjs', () => 'mv notes.md evil.mjs'],
      ['rename .md to .cjs', () => 'mv notes.md evil.cjs'],
      ['rename .md to .py', () => 'mv notes.md evil.py'],
      ['rename .md to .vbs', () => 'mv notes.md evil.vbs'],
      ['rename .md to .lnk', () => 'mv notes.md evil.lnk'],
      ['rename .md to .url', () => 'mv notes.md evil.url'],
      ['rename .sh to different script .ps1', () => 'mv run.sh run.ps1'],
      ['rename .md to trailing-dot .ps1.', () => 'mv notes.md evil.ps1.'],
      ['copy .md to .ps1', () => 'cp notes.md evil.ps1'],
      ['two commands with semicolon', () => 'mv notes.md notes-new.md; rm draft.md'],
      ['two commands with &&', () => 'mv notes.md notes-new.md && ls'],
      ['pipe', () => 'mv notes.md notes-new.md | cat'],
      ['redirection', () => 'mv notes.md notes-new.md > out.txt'],
      ['variable expansion', () => 'mv $src notes-new.md'],
      ['PowerShell array comma', () => 'Move-Item notes.md,draft.md existing-dir'],
      ['Bash backslash trap: unquoted backslash hides SOUL.md', () => 'mv notes.md S\\OUL.md'],
      ['Bash backslash trap: unquoted backslash path', () => 'mv plans\\brief.md plans\\brief2.md'],
      ['Bash backslash trap: double backslash in double quotes', () => 'mv "notes.md" "plans\\\\renamed.md"'],
      ['Bash backslash trap: escaped quote in double quotes', () => 'mv "notes.md" "plans\\"renamed.md"'],
      ['Bash backslash trap: trailing backslash in single quotes', () => "mv 'notes.md' 'plans\\'"],
      ['Bash backslash trap: quoted backslash on POSIX scope', () => "mv 'notes.md' 'plans\\renamed.md'"],
      ['Bash backslash trap: double-quoted backslash on POSIX scope', () => 'mv "notes.md" "plans\\renamed.md"'],
      ['target is another employee folder (peer)', () => `mv notes.md '${join(peerHome, 'notes.md')}'`],
      ['target is subordinate employee folder', () => `cp notes.md '${join(subHome, 'notes.md')}'`],
      ['mkdir inside another employee folder', () => `mkdir '${join(peerHome, 'sub')}'`],
      ['target is read-only shared exports folder', () => `mv notes.md '${join(exportsDir, 'notes.md')}'`],
      ['move from read-only shared exports folder', () => `mv '${join(exportsDir, 'weekly.csv')}' weekly-moved.csv`],
      ['target is host-managed delegations/ in shared deliverables', () => `mv notes.md '${join(deliverables, 'delegations', 'notes.md')}'`],
      ['source does not exist', () => 'mv nonexistent.md new.md'],
      ['source is a directory', () => 'mv plans plans2'],
      ['target parent folder does not exist', () => 'mv notes.md missing-parent/notes.md'],
      ['New-Item without -ItemType Directory', () => 'New-Item -Path reports'],
      ['New-Item -ItemType File', () => 'New-Item -ItemType File -Path new.md'],
      ['New-Item -ItemType SymbolicLink', () => 'New-Item -ItemType SymbolicLink -Path link2'],
      ['mkdir -p with multiple targets (ambiguous in PowerShell)', () => 'mkdir -p dir1 dir2'],
      ['mkdir with trailing -p (fails in PowerShell)', () => 'mkdir dir1 -p'],
      ['quoted command name (string in PowerShell, exec in Bash)', () => "'mv' notes.md notes-new.md"]
    ])('rejects %s', (_label, makeCmd) => {
      expect(ownFileMove(makeCmd(), undefined, scope)).toBeNull()
    })

    it('rejects external triggers, non-bot sessions, isolated workers, and outside cwd', () => {
      expect(ownFileMove('mv notes.md notes-new.md', undefined, { ...scope, actsForOwner: false })).toBeNull()
      expect(ownFileMove('mv notes.md notes-new.md', undefined, { ...scope, isBotSession: false })).toBeNull()
      expect(
        ownFileMove('mv notes.md notes-new.md', undefined, { ...scope, isStructuredWorkerSession: true })
      ).toBeNull()
      expect(ownFileMove('mv notes.md notes-new.md', outsideDir, scope)).toBeNull()
      expect(ownFileMove('mv notes.md notes-new.md', '..', scope)).toBeNull()
    })
  })

  describe('real-path symlink protection and audit parity across engines', () => {
    it('blocks deep symlink ancestor escape via textFileRefusal on Direct and checkVerdictPlaces on other engines', async () => {
      const bench = await createEngineBench()
      try {
        await mkdir(join(bench.root, 'ext', 'sub'), { recursive: true })
        await writeFile(join(bench.root, 'ext', 'sub', 'from.md'), 'outside')
        await symlink(join(bench.root, 'ext'), join(bench.home, 'linked'))

        const moveOut = 'mv notes.md linked/sub/moved.md'
        const copyFromOut = 'cp linked/sub/from.md copied.md'
        const mkdirOut = 'mkdir linked/sub/newdir'

        // Pelago Direct real-path precheck refuses all three before spawning the shell.
        const directScope = {
          launchDirectory: bench.home,
          actsForOwner: true,
          isBotHomeSession: true
        }
        expect(await textFileRefusal(moveOut, directScope)).toContain('Nothing was run')
        expect(await textFileRefusal(copyFromOut, directScope)).toContain('Nothing was run')
        expect(await textFileRefusal(mkdirOut, directScope)).toContain('Nothing was run')

        // Other engines (Antigravity / Codex) catch the same symlink via checkVerdictPlaces and ask the owner.
        for (const cmd of [moveOut, copyFromOut, mkdirOut]) {
          expect(
            await bench.askAcp({
              kind: 'execute',
              title: cmd,
              rawInput: { CommandLine: cmd, WaitMsBeforeAsync: 10_000 }
            }),
            cmd
          ).toBe('refused')
        }
      } finally {
        await bench.dispose()
      }
    })

    it('runs single-quoted Move-Item in shared deliverables on all three engines in balanced/autonomous and asks in strict mode, and never skips audit', async () => {
      const bench = await createEngineBench()
      try {
        const shared = join(bench.root, '.orca', 'bots', '_shared', 'deliverables')
        await mkdir(shared, { recursive: true })
        const src = join(shared, '2027-01-04春节后盘点表.xlsx')
        await writeFile(src, 'xlsx')
        bench.ownSharedFiles.add(src)
        bench.setWritableAllowedDirs([shared])

        for (const perm of ['accept-edits', 'ask'] as const) {
          bench.setPermission(perm)
          for (const [policy, expected] of [
            ['balanced', 'runs'],
            ['autonomous', 'runs'],
            ['approval', 'sheet']
          ] as const) {
            bench.setPolicy(policy)
            // Distinct destination per matrix cell avoids tripping the 8-repeat-in-a-row turn guard.
            const dst = join(shared, `2027-01-04打烊后盘点表-${perm}-${policy}.xlsx`)
            const cmd = `Move-Item -LiteralPath '${src}' -Destination '${dst}'`
            const codexWrapped = `"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoProfile -Command "${cmd}"`
            expect(
              await bench.askDirect('run_shell', { command: cmd }),
              `direct ${perm} ${policy}`
            ).toBe(expected)
            expect(
              await bench.askAcp({
                kind: 'execute',
                title: cmd,
                rawInput: { CommandLine: cmd, WaitMsBeforeAsync: 10_000 }
              }),
              `acp ${perm} ${policy}`
            ).toBe(expected)
            expect(
              await bench.askCodex(
                { type: 'commandExecution', status: 'inProgress', command: codexWrapped, cwd: bench.home },
                { method: 'item/commandExecution/requestApproval', params: { command: codexWrapped, cwd: bench.home } }
              ),
              `codex ${perm} ${policy}`
            ).toBe(expected)
          }
        }

        const dst = join(shared, '2027-01-04打烊后盘点表.xlsx')
        const cmd = `Move-Item -LiteralPath '${src}' -Destination '${dst}'`

        // Verify Pelago Direct audit does NOT skip workspace fingerprinting for own file moves/copies/mkdir.
        const pre = await capturePreExecutionAuditState(
          { callId: 'c1', name: 'run_shell', argsJson: JSON.stringify({ command: cmd }) },
          { command: cmd },
          bench.context(),
          false
        )
        expect(pre.workspaceBefore).not.toBeNull()

        // Verify other engines also record an exec.shell audit entry when an allowed move finishes.
        bench.setPolicy('balanced')
        bench.audits.length = 0
        await bench.desk.answer({
          sessionId: 'chat-1',
          turnId: 'turn-1',
          engine: 'Antigravity',
          generation: 'g1',
          callId: 'move-audit-1',
          folder: bench.home,
          permission: 'accept-edits',
          action: { kind: 'command', command: cmd, cwd: bench.home },
          signal: new AbortController().signal
        })
        bench.desk.ended({
          sessionId: 'chat-1',
          callId: 'move-audit-1',
          folder: bench.home,
          failed: false,
          action: { kind: 'command', command: cmd, cwd: bench.home }
        })
        await expect.poll(() => bench.audits.some((entry) => entry.kind === 'exec.shell')).toBe(true)
      } finally {
        await bench.dispose()
      }
    })
  })
})
