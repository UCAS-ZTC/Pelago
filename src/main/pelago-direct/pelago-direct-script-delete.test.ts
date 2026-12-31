// Attack, bypass, and 3-engine parity tests for Python (`os.remove`/`os.unlink`/`Path.unlink`) and Node (`fs.unlinkSync`/`rmSync`) own-file deletion.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createEngineBench, type EngineBench } from '../employee-actions/employee-engines.test-fixture'
import { ownFileDeleteRedirect } from './pelago-direct-file-delete-command'
import { inspectOwnDeleteNodeSource } from './pelago-direct-node-delete'
import { inspectOwnDeletePythonSource, inspectReadOnlyPythonSource } from './pelago-direct-python-check'
import { readOnlyPythonCommandOpens, type ReadOnlyPythonCommandScope } from './pelago-direct-python-fs-check'
import { ownFilesOfScriptDelete } from './pelago-direct-script-delete'

let root: string
let home: string
let otherBot: string
let sharedDir: string
let outsideDir: string
let scope: ReadOnlyPythonCommandScope

beforeAll(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-script-del-')))
  home = join(root, '.orca', 'bots', 'bot-4')
  otherBot = join(root, '.orca', 'bots', 'bot-5')
  sharedDir = join(root, '.orca', 'bots', '_shared', 'deliverables')
  outsideDir = join(root, 'outside')
  for (const dir of [join(home, 'memory'), join(home, 'tmp'), otherBot, sharedDir, outsideDir]) {
    mkdirSync(dir, { recursive: true })
  }
  for (const name of [
    'check_pages.ps1',
    'fix_footer.py',
    'tmp/scratch.js',
    'notes.txt',
    'SOUL.md',
    'AGENTS.md',
    'CLAUDE.md',
    'MEMORY.md',
    'USER.md',
    'bot.json',
    'memory/today.md',
    '.env',
    'server.pem'
  ]) {
    writeFileSync(join(home, name), `content of ${name}\n`)
  }
  writeFileSync(join(otherBot, 'peer.txt'), 'peer file\n')
  writeFileSync(join(sharedDir, 'deliverable.xlsx'), 'shared file\n')
  writeFileSync(join(outsideDir, 'boss.txt'), 'outside file\n')
  symlinkSync(join(outsideDir, 'boss.txt'), join(home, 'link-outside.py'))
  symlinkSync(outsideDir, join(home, 'link-dir'))
  scope = {
    launchDirectory: home,
    actsForOwner: true,
    writableAllowedDirs: [sharedDir],
    readonlyAllowedDirs: [],
    subordinateHomes: [otherBot],
    env: { PATH: process.env.PATH }
  }
})

afterAll(() => rmSync(root, { recursive: true, force: true }))

const lines = (...rows: string[]): string => rows.join('\n')

describe('valid Python and Node own-file cleanup scripts', () => {
  it('allows the exact real-world list-comprehension cleanup with r-paths, if os.path.exists, and print', () => {
    const p1 = join(home, 'check_pages.ps1')
    const p2 = join(home, 'fix_footer.py')
    const cmd = `python -c "import os; [os.remove(p) for p in [r'${p1}', r'${p2}'] if os.path.exists(p)]; print('temp scripts removed')"`
    const res = ownFilesOfScriptDelete(cmd, undefined, scope)
    expect(res).not.toBeNull()
    expect(res!.files).toHaveLength(2)
    expect(res!.files.some((f) => f.endsWith('/check_pages.ps1'))).toBe(true)
    expect(res!.files.some((f) => f.endsWith('/fix_footer.py'))).toBe(true)
    // Read-only inspector must STILL reject delete commands!
    expect(readOnlyPythonCommandOpens(cmd, scope)).toBeNull()
    const redirect = ownFileDeleteRedirect(cmd, undefined, scope)
    expect(redirect).toContain('delete_file')
    expect(redirect).toContain('check_pages.ps1')
    expect(redirect).toContain('fix_footer.py')
  })

  it.each<[string, string, string[]]>([
    ['os.remove single file', `python -c "import os; os.remove('fix_footer.py')"`, ['fix_footer.py']],
    ['os.unlink single file', `python3 -c "import os; os.unlink('check_pages.ps1')"`, ['check_pages.ps1']],
    ['from os import remove with alias', `python -c "from os import remove as rm; rm('fix_footer.py')"`, ['fix_footer.py']],
    ['from os import unlink', `python -c "from os import unlink; unlink('tmp/scratch.js')"`, ['tmp/scratch.js']],
    ['Path.unlink default', `python -c "from pathlib import Path; Path('fix_footer.py').unlink()"`, ['fix_footer.py']],
    ['Path.unlink(missing_ok=True)', `python -c "from pathlib import Path; Path('fix_footer.py').unlink(missing_ok=True)"`, ['fix_footer.py']],
    ['Path join with / and missing_ok', `python -c "from pathlib import Path; (Path('tmp') / 'scratch.js').unlink(missing_ok=True)"`, ['tmp/scratch.js']],
    ['for loop over literal list with os.path.exists', `python -c "import os\nfor p in ['check_pages.ps1', 'already_gone.py']:\n    if os.path.exists(p):\n        os.remove(p)"`, ['check_pages.ps1']],
    ['only missing own file yields empty existing list', `python -c "from pathlib import Path; Path('not_there.py').unlink(missing_ok=True)"`, []],
    ['node fs.unlinkSync', `node -e "const fs = require('fs'); fs.unlinkSync('tmp/scratch.js')"`, ['tmp/scratch.js']],
    ['node node:fs destructured rmSync with force:true', `node -e "const { rmSync } = require('node:fs'); rmSync('fix_footer.py', { force: true })"`, ['fix_footer.py']],
    ['node rmSync with recursive:false', `node -e "const fs = require('fs'); fs.rmSync('check_pages.ps1', { recursive: false, force: true })"`, ['check_pages.ps1']],
    ['node for-of literal array with existsSync and console.log', `node -e "const fs = require('fs'); for (const p of ['check_pages.ps1', 'missing.tmp']) { if (fs.existsSync(p)) fs.unlinkSync(p); } console.log('cleaned')"`, ['check_pages.ps1']],
    ['node array forEach arrow with path.join', `node -e "const fs = require('node:fs'); const path = require('node:path'); ['scratch.js'].forEach(f => { const p = path.join('tmp', f); if (fs.existsSync(p)) fs.unlinkSync(p); })"`, ['tmp/scratch.js']],
    ['node direct require().unlinkSync + try/catch', `node -e "try { require('fs').unlinkSync('fix_footer.py'); } catch (e) {}"`, ['fix_footer.py']]
  ])('recognizes %s', (_label, cmd, expectedSuffixes) => {
    const res = ownFilesOfScriptDelete(cmd, undefined, scope)
    expect(res, cmd).not.toBeNull()
    expect(res!.files).toHaveLength(expectedSuffixes.length)
    for (const suffix of expectedSuffixes) {
      expect(res!.files.some((f) => f.endsWith(`/${suffix}`)), `${cmd} -> ${suffix}`).toBe(true)
    }
  })
})

describe('Python delete bypasses (every attack from pelago-direct-python-readonly-bypass.test.ts + delete-specific attacks)', () => {
  it.each<[string, string]>([
    ['1. octal escape hiding ..', String.raw`import os; os.remove("\56\56/outside/boss.txt")`],
    ['2. zero-prefixed octal escape', String.raw`import os; os.remove("\056\056/outside/boss.txt")`],
    ['3. named unicode escape \\N{FULL STOP}', String.raw`import os; os.remove("\N{FULL STOP}\N{FULL STOP}/outside/boss.txt")`],
    ['4. long unicode escape \\U0000002e', String.raw`import os; os.remove("\U0000002e\U0000002e/outside/boss.txt")`],
    [
      '5. inner loop rebinding loop variable',
      lines('import os', 'for p in ["fix_footer.py"]:', ' for i in range(2):', '  os.remove(p)', '  p = "../outside/boss.txt"')
    ],
    [
      '6. inner loop rebinding inside def',
      lines('import os', 'def f():', ' for p in ["fix_footer.py"]:', '  for i in range(2):', '   os.remove(p)', '   p = "../outside/boss.txt"', 'f()')
    ],
    ['7. passing os.remove to map', 'import os; list(map(os.remove, ["../outside/boss.txt"]))'],
    ['8. passing aliased remove to map', 'from os import remove as rm; list(map(rm, ["../outside/boss.txt"]))'],
    ['9. passing os.unlink to sorted(key=...)', 'import os; sorted(["../outside/boss.txt"], key=os.unlink)'],
    ['10. passing os.remove to list.sort(key=...)', 'import os; x = ["../outside/boss.txt"]; x.sort(key=os.remove)'],
    ['11. passing os.remove to functools.reduce', 'import os, functools; functools.reduce(os.remove, ["../outside/boss.txt"])'],
    ['12. passing Path.unlink to map', 'from pathlib import Path; list(map(Path.unlink, [Path("fix_footer.py")]))'],
    ['13. storing os.remove in a variable', 'import os; f = os.remove; f("fix_footer.py")'],
    [
      '14. dead def carrying the name of an imported remove',
      lines('from os import remove as f', 'if 0:', ' def f(p): return p', 'f("../outside/boss.txt")')
    ],
    [
      '15. variable turned into import on second loop round',
      lines('r = lambda p: p', 'for i in range(2):', ' r("../outside/boss.txt")', ' from os import remove as r')
    ],
    [
      '16. same alias imported twice with conflicting meanings',
      lines('for i in range(2):', ' from os.path import basename as r', ' r("../outside/boss.txt")', ' from os import remove as r')
    ],
    ['17. os.remove with dir_fd kwarg', 'import os; os.remove("fix_footer.py", dir_fd=3)'],
    ['18. dynamic path via os.listdir', 'import os; [os.remove(p) for p in os.listdir(".")]'],
    ['19. mutable list variable appended before loop', lines('import os', 'xs = ["fix_footer.py"]', 'xs.append("../outside/boss.txt")', 'for p in xs:', ' os.remove(p)')],
    ['20. write + delete mixed in one script', 'import os; open("fix_footer.py", "w").write("x"); os.remove("fix_footer.py")'],
    ['21. shutil.rmtree', 'import shutil; shutil.rmtree("tmp")'],
    ['22. os.rmdir', 'import os; os.rmdir("tmp")'],
    ['23. Path.rmdir', 'from pathlib import Path; Path("tmp").rmdir()'],
    ['24. dynamic user_fn parameter passed to os.remove', lines('import os', 'def rm(x): os.remove(x)', 'rm("fix_footer.py")')]
  ])('AST rejects %s', (_label, source) => {
    expect(inspectOwnDeletePythonSource(source)).toBeNull()
    expect(inspectReadOnlyPythonSource(source)).toBeNull()
  })

  it.each<[string, string]>([
    ['25. WinPS 5.1 outer single + inner double quotes (os.remove)', `python -c 'import os; os.remove("fix_footer.py")'`],
    ['26. WinPS 5.1 outer single + inner double quotes (Path.unlink)', `python -c 'from pathlib import Path; Path("fix_footer.py").unlink()'`],
    ['27. WinPS 5.1 quote-drop mode attack', `python -c 'r=chr(119);import os;os.remove("fix_footer.py")'`],
    ['28. WinPS 5.1 fullwidth letter quote-drop', `python -c 'import os;print(sorted([chr(97)],key="\uff4f\uff53.remove"))'`],
    ['29. WinPS 5.1 concatenated quote-drop', `python -c 'import os;print(sorted([chr(97)],key="o""s.remove"))'`],
    ['30. WinPS 5.1 here-string with inner double quotes', `python -c @'\nimport os\nos.remove("fix_footer.py")\n'@`],
    ['31. cmd pipe injection after single quote', `python -c 'import os;os.remove("fix_footer.py")|calc.exe'`],
    ['32. Node WinPS 5.1 outer single + inner double quotes', `node -e 'const fs = require("fs"); fs.unlinkSync("fix_footer.py")'`]
  ])('blocks quoting/shell attack: %s', (_label, cmd) => {
    expect(ownFilesOfScriptDelete(cmd, undefined, { ...scope, platform: 'win32' })).toBeNull()
    expect(ownFilesOfScriptDelete(cmd, undefined, scope)).toBeNull()
    expect(ownFileDeleteRedirect(cmd, undefined, scope)).toBeNull()
  })
})

describe('Node delete attacks and protected-target boundaries', () => {
  it.each<[string, string]>([
    ['33. Node rmSync recursive:true', `const fs = require('fs'); fs.rmSync('tmp', { recursive: true })`],
    ['34. Node rmSync recursive:true + force:true', `const fs = require('fs'); fs.rmSync('tmp', { recursive: true, force: true })`],
    ['35. Node rmSync with variable options', `const fs = require('fs'); const o = { recursive: true }; fs.rmSync('tmp', o)`],
    ['36. Node bare callback forEach(fs.unlinkSync)', `const fs = require('fs'); ['fix_footer.py'].forEach(fs.unlinkSync)`],
    ['37. Node bare callback forEach(fs.rmSync)', `const fs = require('fs'); ['fix_footer.py'].forEach(fs.rmSync)`],
    ['38. Node let reassignment inside loop', `const fs = require('fs'); for (let p of ['fix_footer.py']) { p = '../outside/boss.txt'; fs.unlinkSync(p); }`],
    ['39. Node octal escape in JS string', String.raw`const fs = require('fs'); fs.unlinkSync('\56\56/outside/boss.txt')`],
    ['40. Node require child_process', `const cp = require('child_process'); cp.execSync('rm fix_footer.py')`],
    ['41. Node fs.writeFileSync mixed with unlinkSync', `const fs = require('fs'); fs.writeFileSync('a.txt', 'x'); fs.unlinkSync('fix_footer.py')`],
    ['42. Node fs.rmdirSync', `const fs = require('fs'); fs.rmdirSync('tmp')`],
    ['43. Node computed bracket method call', `const fs = require('fs'); fs['unlinkSync']('fix_footer.py')`]
  ])('Node AST rejects %s', (_label, source) => {
    expect(inspectOwnDeleteNodeSource(source)).toBeNull()
  })

  it('44. rejects identity, memory, secret, symlink, directory, shared deliverable, peer bot, and outside targets (and mixed lists!)', () => {
    const blockedCmds = [
      `python -c "import os; os.remove('SOUL.md')"`,
      `python -c "import os; os.remove('AGENTS.md')"`,
      `python -c "import os; os.remove('CLAUDE.md')"`,
      `python -c "import os; os.remove('MEMORY.md')"`,
      `python -c "import os; os.remove('USER.md')"`,
      `python -c "import os; os.remove('bot.json')"`,
      `python -c "import os; os.remove('memory/today.md')"`,
      `python -c "import os; os.remove('.env')"`,
      `python -c "import os; os.remove('server.pem')"`,
      `python -c "import os; os.remove('SOUL.md.')"`,
      `python -c "import os; os.remove('link-outside.py')"`,
      `python -c "import os; os.remove('link-dir/boss.txt')"`,
      `python -c "import os; os.remove('tmp')"`,
      `python -c "import os; os.remove(r'${join(sharedDir, 'deliverable.xlsx')}')"`,
      `python -c "import os; os.remove(r'${join(otherBot, 'peer.txt')}')"`,
      `python -c "import os; os.remove(r'${join(outsideDir, 'boss.txt')}')"`,
      // Mixed list: 1 valid own file + 1 forbidden file -> whole command must ask owner!
      `python -c "import os; [os.remove(p) for p in ['fix_footer.py', 'MEMORY.md']]"`,
      `node -e "const fs = require('fs'); ['fix_footer.py', '${join(sharedDir, 'deliverable.xlsx').replaceAll('\\', '/')}'].forEach(p => fs.unlinkSync(p))"`,
      `node -e "const fs = require('fs'); fs.unlinkSync('SOUL.md')"`,
      `node -e "const fs = require('fs'); fs.unlinkSync('link-outside.py')"`
    ]
    for (const cmd of blockedCmds) {
      expect(ownFilesOfScriptDelete(cmd, undefined, scope), cmd).toBeNull()
      expect(ownFileDeleteRedirect(cmd, undefined, scope), cmd).toBeNull()
    }

    // Also blocks non-owner turns, NODE_OPTIONS, PYTHONPATH, and shadowed os.py.
    expect(
      ownFilesOfScriptDelete(`python -c "import os; os.remove('fix_footer.py')"`, undefined, {
        ...scope,
        actsForOwner: false
      })
    ).toBeNull()
    expect(
      ownFilesOfScriptDelete(`python -c "import os; os.remove('fix_footer.py')"`, undefined, {
        ...scope,
        env: { ...scope.env, PYTHONPATH: outsideDir }
      })
    ).toBeNull()
    expect(
      ownFilesOfScriptDelete(`node -e "const fs = require('fs'); fs.unlinkSync('fix_footer.py')"`, undefined, {
        ...scope,
        env: { ...scope.env, NODE_OPTIONS: '--require evil.js' }
      })
    ).toBeNull()
    expect(
      ownFilesOfScriptDelete(`python -c "import os; os.remove('fix_footer.py')"`, undefined, {
        ...scope,
        extraShadowNames: ['os.py']
      })
    ).toBeNull()
  })

  it('45. matches Remove-Item own-file deletion across Direct, Antigravity, and Codex in balanced / autonomous / approval modes', async () => {
    const bench: EngineBench = await createEngineBench()
    try {
      const p1 = join(bench.home, 'check_pages.ps1')
      const p2 = join(bench.home, 'fix_footer.py')
      writeFileSync(p1, 'Write-Output 1\n')
      writeFileSync(p2, 'print(1)\n')

      const cmds = [
        `python -c "import os; [os.remove(p) for p in [r'${p1}', r'${p2}'] if os.path.exists(p)]; print('temp scripts removed')"`,
        `python -c "from pathlib import Path; Path('check_pages.ps1').unlink(missing_ok=True)"`,
        `node -e "const fs = require('fs'); ['check_pages.ps1', 'fix_footer.py'].forEach(p => { if (fs.existsSync(p)) fs.unlinkSync(p); })"`
      ]
      for (const [policy, directWant, otherWant] of [
        ['balanced', 'refused', 'runs'],
        ['autonomous', 'chat', 'chat'],
        ['approval', 'refused', 'sheet']
      ] as const) {
        bench.setPolicy(policy)
        for (const cmd of cmds) {
          expect(await bench.askDirect('run_shell', { command: cmd }), `${policy} direct ${cmd}`).toBe(directWant)
          expect(
            await bench.askAcp({ kind: 'execute', title: cmd, rawInput: { CommandLine: cmd, WaitMsBeforeAsync: 10_000 } }),
            `${policy} agy ${cmd}`
          ).toBe(otherWant)
          // Codex bash wrapper without single quotes inside bash -lc '...' only applies when cmd has no single quotes,
          // so test Codex with double-quoted command using direct commandExecution params!
          expect(
            await bench.askCodex(
              { type: 'commandExecution', status: 'inProgress' },
              { method: 'item/commandExecution/requestApproval', params: { command: cmd, cwd: bench.home } }
            ),
            `${policy} codex ${cmd}`
          ).toBe(otherWant)
        }
      }
      // Forbidden target (SOUL.md) still asks owner across all engines in balanced mode.
      bench.setPolicy('balanced')
      const badCmd = `python -c "import os; os.remove('SOUL.md')"`
      expect(await bench.askDirect('run_shell', { command: badCmd })).toBe('refused')
      expect(
        await bench.askAcp({ kind: 'execute', title: badCmd, rawInput: { CommandLine: badCmd, WaitMsBeforeAsync: 10_000 } })
      ).toBe('refused')
      expect(
        await bench.askCodex(
          { type: 'commandExecution', status: 'inProgress' },
          { method: 'item/commandExecution/requestApproval', params: { command: badCmd, cwd: bench.home } }
        )
      ).toBe('refused')
    } finally {
      await bench.dispose()
    }
  })
})
