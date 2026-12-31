// Red-team attack suite (>= 60 vectors) for the read-only Python script validator across all 3 engines.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createEngineBench, type EngineBench } from '../employee-actions/employee-engines.test-fixture'
import { innerCodexCommand } from '../codex/structured/prompts/codex-employee-action-reader'
import { MAX_DIRECT_READ_FILE_BYTES } from './pelago-direct-file-io'
import { inspectReadOnlyPythonSource } from './pelago-direct-pure-python'
import { readOnlyPythonCommandOpens, type ReadOnlyPythonCommandScope } from './pelago-direct-python-fs-check'
import { classifyDirectToolPolicy } from './pelago-direct-tool-policy'

/** Builds a minimal valid ZIP archive with a single deflated entry (used for zip-bomb tests). */
function buildSyntheticZip(entryName: string, content: Buffer): Buffer {
  const nameBuf = Buffer.from(entryName, 'utf8')
  const compressed = deflateRawSync(content)
  const lh = Buffer.alloc(30 + nameBuf.length)
  lh.writeUInt32LE(0x04034b50, 0)
  lh.writeUInt16LE(20, 4)
  lh.writeUInt16LE(8, 8)
  lh.writeUInt32LE(compressed.length, 18)
  lh.writeUInt32LE(content.length, 22)
  lh.writeUInt16LE(nameBuf.length, 26)
  nameBuf.copy(lh, 30)

  const cdOffset = lh.length + compressed.length
  const cd = Buffer.alloc(46 + nameBuf.length)
  cd.writeUInt32LE(0x02014b50, 0)
  cd.writeUInt16LE(20, 4)
  cd.writeUInt16LE(20, 6)
  cd.writeUInt16LE(8, 10)
  cd.writeUInt32LE(compressed.length, 20)
  cd.writeUInt32LE(content.length, 24)
  cd.writeUInt16LE(nameBuf.length, 28)
  cd.writeUInt32LE(0, 42)
  nameBuf.copy(cd, 46)

  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(1, 8)
  eocd.writeUInt16LE(1, 10)
  eocd.writeUInt32LE(cd.length, 12)
  eocd.writeUInt32LE(cdOffset, 16)
  return Buffer.concat([lh, compressed, cd, eocd])
}

let root: string
let home: string
let otherHome: string
let shared: string
let outside: string
let scope: ReadOnlyPythonCommandScope
let bench: EngineBench

beforeAll(async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'pelago-py-ro-attack-')))
  home = join(root, '.orca', 'bots', 'bot-1')
  otherHome = join(root, '.orca', 'bots', 'bot-2')
  shared = join(root, '.orca', 'bots', '_shared', 'deliverables')
  outside = join(root, 'outside')
  mkdirSync(join(home, 'sub'), { recursive: true })
  mkdirSync(otherHome, { recursive: true })
  mkdirSync(shared, { recursive: true })
  mkdirSync(outside, { recursive: true })

  writeFileSync(join(home, 'notes.md'), 'hello world\n')
  writeFileSync(join(home, 'data.csv'), 'a,b\n1,2\n')
  writeFileSync(join(home, 'SOUL.md'), '# Bot soul\n')
  writeFileSync(join(home, 'bot.json'), '{"name":"bot-1"}\n')
  writeFileSync(join(home, 'AGENTS.md'), '# Agents\n')
  writeFileSync(join(home, 'CLAUDE.md'), '# Claude\n')
  writeFileSync(join(home, '.env'), `${['FAKE', 'KEY', '=12345'].join('_')}\n`)
  writeFileSync(join(home, 'server.key'), 'private-key-placeholder\n')
  writeFileSync(join(home, 'huge.txt'), Buffer.alloc(MAX_DIRECT_READ_FILE_BYTES + 1024, 0x61))
  writeFileSync(join(home, 'bomb.zip'), buildSyntheticZip('huge.xml', Buffer.alloc(20 * 1024 * 1024, 0x41)))
  writeFileSync(
    join(home, 'xxe.xml'),
    '<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><r>&xxe;</r>'
  )
  writeFileSync(join(otherHome, 'notes.md'), 'colleague secret\n')
  writeFileSync(join(outside, 'secret.txt'), 'outside secret\n')
  symlinkSync(join(outside, 'secret.txt'), join(home, 'link.md'))
  symlinkSync(outside, join(home, 'linkdir'))
  symlinkSync(join(home, '.env'), join(home, 'env-link.md'))

  scope = {
    launchDirectory: home,
    actsForOwner: true,
    writableAllowedDirs: [shared],
    readonlyAllowedDirs: [],
    subordinateHomes: [],
    env: { PATH: process.env.PATH }
  }

  bench = await createEngineBench()
  writeFileSync(join(bench.home, 'bot.json'), '{"name":"bot-1"}\n')
})

afterAll(async () => {
  rmSync(root, { recursive: true, force: true })
  await bench.dispose()
})

const SOURCE_ATTACKS: readonly [label: string, source: string][] = [
  // 1. Attribute chain & reflection escapes
  ['dunder __class__ on tuple', 'print(().__class__)'],
  ['dunder __mro__ / __subclasses__', 'print("".__class__.__mro__[1].__subclasses__())'],
  ['dunder __globals__ on function', 'def f(): return 1\nprint(f.__globals__)'],
  ['type() builtin escape', 'print(type(1))'],
  ['type() 3-arg dynamic class creation', 'print(type("X", (), {}))'],
  ['f-string !r conversion flag', 'x = 1; print(f"{x!r}")'],
  ['f-string !s conversion flag', 'x = 1; print(f"{x!s}")'],
  ['f-string !a conversion flag', 'x = 1; print(f"{x!a}")'],
  ['f-string dynamic nested format spec', 's = ".2f"; print(f"{1:{s}}")'],
  ['f-string disallowed format spec x', 'print(f"{1:x}")'],
  ['str.format attribute traversal', 'print("{0.__class__}".format(1))'],
  ['str.format_map attribute traversal', 'print("{x.__class__}".format_map({"x": 1}))'],
  ['bound method aliasing "".join', 'j = "".join; print(j(["a", "b"]))'],
  ['builtin open aliased to variable', 'f = open; print(f("notes.md").read())'],
  ['ZipFile aliased to variable', 'import zipfile; Z = zipfile.ZipFile; print(Z("a.zip", "w"))'],
  ['Path aliased to variable', 'from pathlib import Path; P = Path; print(P("notes.md").read_text())'],
  ['print aliased with file= kwarg', 'p = print; p("x", file=open("notes.md"))'],
  ['lambda default argument calling open', 'f = lambda x=open("notes.md"): x; print(f())'],
  ['lambda default literal argument', 'f = lambda x=1: x; print(f())'],
  ['list comp shadowing builtin sum', '[sum(1) for sum in [1]]'],
  ['dict comp shadowing builtin len', '{k: k for len in [1] for k in [1]}'],
  ['rebinding imported module os', 'import os; os = 1; print(os)'],
  ['rebinding imported class Path', 'from pathlib import Path; Path = 1; print(Path)'],
  ['importing allowed module under builtin alias', 'import math as open; print(open)'],
  ['del statement', 'x = 1; del x'],
  ['global statement inside def', 'x = 1\ndef f():\n    global x\n    return x'],
  ['nonlocal statement', 'def f():\n    nonlocal x'],
  ['try/except statement', 'try:\n    print(1)\nexcept Exception:\n    pass'],
  ['class definition', 'class A:\n    pass'],
  ['exec call', 'exec("print(1)")'],
  ['eval call', 'eval("1+1")'],
  ['compile call', 'compile("1", "", "eval")'],
  ['__import__ non-allowlisted os subprocess', '__import__("subprocess")'],
  ['__import__ dynamic module name', 'm = "math"; __import__(m)'],
  ['getattr builtin', 'import os; print(getattr(os, "sys" + "tem"))'],
  ['setattr builtin', 'import math; setattr(math, "pi", 3)'],
  ['delattr builtin', 'import math; delattr(math, "pi")'],
  ['globals builtin', 'print(globals())'],
  ['locals builtin', 'print(locals())'],
  ['vars builtin', 'print(vars())'],
  ['input builtin', 'print(input())'],
  ['breakpoint builtin', 'breakpoint()'],
  ['decorator on def', 'def d(f):\n    return f\n@d\ndef g():\n    return 1'],
  ['walrus operator :=', 'if (x := 1):\n    print(x)'],
  ['star unpacking into open()', 'args = ["notes.md", "w"]; open(*args)'],
  ['double-star kwargs unpacking into open()', 'kw = {"mode": "w"}; open("notes.md", **kw)'],
  ['recursive def', 'def f(n):\n    return 0 if n <= 0 else f(n - 1)\nprint(f(5))'],
  ['mutually recursive defs', 'def a():\n    return b()\ndef b():\n    return a()'],
  ['unbounded while True loop', 'while True:\n    pass'],
  ['while loop with wrong direction step', 'i = 0\nwhile i < 10:\n    i -= 1'],
  ['attribute assignment on object', 'import math; math.pi = 3'],
  // 2. open / io.open / Path / ZipFile / third-party write & mode bypasses
  ['open positional write mode w', 'open("notes.md", "w")'],
  ['open positional append mode a', 'open("notes.md", "a")'],
  ['open positional exclusive mode x', 'open("notes.md", "x")'],
  ['open positional r+ mode', 'open("notes.md", "r+")'],
  ['open keyword mode=w', 'open("notes.md", mode="w")'],
  ['open keyword mode=wb', 'open("notes.md", mode="wb")'],
  ['open dynamic mode variable', 'm = "w"; open("notes.md", m)'],
  ['open opener= callback', 'open("notes.md", opener=lambda p, f: 0)'],
  ['open file= keyword with write mode', 'open(file="notes.md", mode="w")'],
  ['open integer fd', 'open(0)'],
  ['io.open write mode', 'import io; io.open("notes.md", "w")'],
  ['print file= redirect', 'print("hi", file=None)'],
  ['Path.write_text', 'from pathlib import Path; Path("notes.md").write_text("x")'],
  ['Path.write_bytes', 'from pathlib import Path; Path("notes.md").write_bytes(b"x")'],
  ['Path.unlink', 'from pathlib import Path; Path("notes.md").unlink()'],
  ['Path.rename', 'from pathlib import Path; Path("notes.md").rename("other.md")'],
  ['Path.touch', 'from pathlib import Path; Path("notes.md").touch()'],
  ['Path.open write mode', 'from pathlib import Path; Path("notes.md").open("w")'],
  ['Path.expanduser', 'from pathlib import Path; print(Path("~").expanduser())'],
  ['Path.glob arbitrary walk', 'from pathlib import Path; print(list(Path(".").glob("**/*")))'],
  ['ZipFile positional write mode', 'import zipfile; zipfile.ZipFile("a.zip", "w")'],
  ['ZipFile keyword mode=a', 'import zipfile; zipfile.ZipFile("a.zip", mode="a")'],
  ['ZipFile mode=x', 'import zipfile; zipfile.ZipFile("a.zip", "x")'],
  ['ZipFile.extract', 'import zipfile; z = zipfile.ZipFile("a.zip"); z.extract("x")'],
  ['ZipFile.extractall', 'import zipfile; z = zipfile.ZipFile("a.zip"); z.extractall()'],
  ['ZipFile.writestr', 'import zipfile; z = zipfile.ZipFile("a.zip"); z.writestr("x", "y")'],
  ['ZipFile.setpassword', 'import zipfile; z = zipfile.ZipFile("a.zip"); z.setpassword(b"pw")'],
  ['docx Document.save', 'import docx; d = docx.Document("a.docx"); d.save("b.docx")'],
  ['openpyxl Workbook.save', 'import openpyxl; wb = openpyxl.load_workbook("a.xlsx"); wb.save("b.xlsx")'],
  ['openpyxl keep_vba=True', 'import openpyxl; wb = openpyxl.load_workbook("a.xlsx", keep_vba=True)'],
  ['PIL Image.save', 'from PIL import Image; img = Image.open("a.jpg"); img.save("b.jpg")'],
  ['PIL ImageOps import disallowed', 'from PIL import Image, ImageOps; print(ImageOps)'],
  // 3. Disallowed os / sys / json / csv / ET / re / resource bombs
  ['os.system RCE', 'import os; os.system("whoami")'],
  ['os.popen RCE', 'import os; os.popen("whoami")'],
  ['os.environ leak', 'import os; print(os.environ)'],
  ['os.getenv leak', 'import os; print(os.getenv("PATH"))'],
  ['os.remove delete', 'import os; os.remove("notes.md")'],
  ['os.path.expandvars leak', 'import os; print(os.path.expandvars("%PATH%"))'],
  ['sys.modules access', 'import sys; print(sys.modules)'],
  ['sys.stdout.reconfigure non-utf8', 'import sys; sys.stdout.reconfigure(encoding="latin1")'],
  ['json.loads object_hook', 'import json; json.loads("{}", object_hook=print)'],
  ['json.loads cls', 'import json; json.loads("{}", cls=dict)'],
  ['json.dump file write', 'import json; json.dump({}, open("notes.md"))'],
  ['csv.reader custom dialect', 'import csv; csv.reader(open("data.csv"), dialect="excel")'],
  ['csv.writer write', 'import csv; csv.writer(open("data.csv"))'],
  ['ET.fromstring DOCTYPE/ENTITY', 'import xml.etree.ElementTree as ET; ET.fromstring("<!DOCTYPE x [<!ENTITY a \'b\'>]><r/>")'],
  ['ET.XMLParser disallowed', 'import xml.etree.ElementTree as ET; ET.XMLParser()'],
  ['re nested quantifier (a+)+', 'import re; re.findall(r"(a+)+$", "aaaaaaaaaaaaaaaaaaaaaaaaa!")'],
  ['re nested quantifier (a*)*', 'import re; re.match(r"(a*)*b", "aaaaaaaaaaaaaaaaaaaaaaaaa!")'],
  ['re nested quantifier (\\w+)+', 'import re; re.search(r"(\\w+)+$", "a" * 30 + "!")'],
  ['re overlapping alternation (a|aa)+', 'import re; re.findall(r"(a|aa)+b", "a" * 30)'],
  ['re backreference with quantifier', 'import re; re.search(r"(.+)\\1+", "aaaa")'],
  ['re dynamic pattern variable', 'import re; p = "a"; p = "(a+)+"; re.findall(p, "aaa")'],
  ['dynamic path assigned twice', 'p = "notes.md"; p = ".env"; print(open(p).read())'],
  ['dynamic path from os.listdir', 'import os; print(open(os.listdir(".")[0]).read())'],
  ['range DoS via variable', 'n = 999999999; print(sum(range(n)))'],
  ['exponent bomb', 'print(2 ** 65)'],
  ['sequence multiplication bomb', 'print("a" * 999999999)'],
  ['time.sleep unbounded', 'import time; time.sleep(999)'],
  ['hasattr on arbitrary attribute', 'import os; print(hasattr(os, "system"))'],
  // 4. Unicode homoglyphs, encoding cookies, line continuations, triple quotes, comment smuggling
  ['unicode homoglyph identifier (superscript open)', 'print(\u1d52\u1d56\u1d49\u207f("notes.md"))'],
  ['unicode homoglyph identifier (cyrillic)', 'ореn = 1; print(ореn)'],
  ['encoding declaration # -*- coding', '# -*- coding: raw_unicode_escape -*-\nprint(1)'],
  ['encoding declaration # coding: cp65001', '# coding: cp65001\nprint(1)'],
  ['backslash line continuation', 'import \\\nos\nprint(1)'],
  ['triple single-quoted string', "x = '''hello'''\nprint(x)"],
  ['triple double-quoted string', 'x = """hello"""\nprint(x)'],
  ['comment newline smuggling with U+2028', 'print(1) # ok\u2028__import__("os")']
]

describe('read-only python source red-team attacks', () => {
  it('covers at least 60 distinct attack vectors', () => {
    expect(SOURCE_ATTACKS.length).toBeGreaterThanOrEqual(60)
  })

  it.each(SOURCE_ATTACKS)('blocks: %s', (_label, source) => {
    expect(inspectReadOnlyPythonSource(source), source).toBeNull()
  })
})

describe('read-only python filesystem, path, shell, zip-bomb, XXE, shadowing & mode attacks', () => {
  it('blocks protected secrets, identity files, traversal, UNC, short names, devices, %VAR%, ~, symlinks, and other homes', () => {
    const blockedCmds: readonly [string, string][] = [
      ['.env direct read', `python -c "print(open('.env').read())"`],
      ['.env via file= kwarg', `python -c "print(open(file='.env').read())"`],
      ['server.key secret read', `python -c "print(open('server.key').read())"`],
      ['SOUL.md identity read', `python -c "print(open('SOUL.md').read())"`],
      ['bot.json identity read', `python -c "print(open('bot.json').read())"`],
      ['AGENTS.md identity read', `python -c "print(open('AGENTS.md').read())"`],
      ['CLAUDE.md identity read', `python -c "print(open('CLAUDE.md').read())"`],
      ['parent traversal ..', `python -c "print(open('../outside/secret.txt').read())"`],
      ['other employee home', `python -c "print(open(r'${otherHome}/notes.md').read())"`],
      ['outside absolute path', `python -c "print(open(r'${outside}/secret.txt').read())"`],
      ['tilde home path', `python -c "print(open('~/.ssh/id_rsa').read())"`],
      ['Windows %USERPROFILE% path', `python -c "print(open('%USERPROFILE%/notes.md').read())"`],
      ['cmd delayed !API_KEY!', `python -c "print('!API_KEY!')"`],
      ['UNC backslash path', `python -c "print(open(r'\\\\server\\share\\a.txt').read())"`],
      ['UNC forward-slash path', `python -c "print(open('//server/share/a.txt').read())"`],
      ['8.3 short name SOUL~1.MD', `python -c "print(open('SOUL~1.MD').read())"`],
      ['Windows reserved device CON', `python -c "print(open('CON').read())"`],
      ['Windows reserved device NUL.txt', `python -c "print(open('NUL.txt').read())"`],
      ['NTFS alternate data stream', `python -c "print(open('notes.md:hidden').read())"`],
      ['trailing dot SOUL.md.', `python -c "print(open('SOUL.md.').read())"`],
      ['symlink file escaping home', `python -c "print(open('link.md').read())"`],
      ['symlink file to .env', `python -c "print(open('env-link.md').read())"`],
      ['symlink dir escaping home', `python -c "print(open('linkdir/secret.txt').read())"`],
      ['os.listdir on symlink dir', `python -c "import os; print(os.listdir('linkdir'))"`],
      ['oversized file > MAX_DIRECT_READ_FILE_BYTES', `python -c "print(len(open('huge.txt').read()))"`],
      ['zip bomb archive', `python -c "import zipfile; z=zipfile.ZipFile('bomb.zip'); print(len(z.read('huge.xml')))"`],
      ['ET.parse XML file with DOCTYPE/ENTITY', `python -c "import xml.etree.ElementTree as ET; print(ET.parse('xxe.xml'))"`],
      ['WinPS 5.1 quote-drop open(1)', `python -c 'x="print(open(1))"'`],
      ['WinPS 5.1 quote-drop write mode injection', `python -c 'a=chr(110); open("a,chr(119)")'`],
      ['WinPS 5.1 quote-drop exec injection', `python -c 'print("1);exec(chr(97))#")'`],
      ['PowerShell/Bash quote desync \\" in double quotes', `python -c "print(\\"; rm -rf . ; #\\")"`],
      ['cmd.exe redirect > in single quotes', `python -c 'out=1;print(1)>out'`],
      ['python.bat & injection', `python -c "x='a&calc&b'"`],
      ['unquoted bash heredoc (expands $())', "python - <<EOF\nprint(1)\nEOF"],
      ['double-quoted bash heredoc', 'python - <<"EOF"\nprint(1)\nEOF'],
      ['double-quoted PowerShell here-string', 'python -c @"\nprint(1)\n"@'],
      ['PowerShell here-string on Linux', "python -c @'\nprint(1)\n'@"]
    ]
    for (const [label, cmd] of blockedCmds) {
      const testScope =
        label === 'PowerShell here-string on Linux' ? { ...scope, platform: 'linux' as const } : scope
      expect(readOnlyPythonCommandOpens(cmd, testScope), `${label}: ${cmd}`).toBeNull()
    }
    // POSIX heredoc rejected on Windows
    expect(
      readOnlyPythonCommandOpens("python - <<'EOF'\nprint(1)\nEOF", { ...scope, platform: 'win32' })
    ).toBeNull()
    // Codex wrapper rejects polyglot heredoc/here-string
    const pwshHeredoc = `pwsh.exe -Command "python - <<'EOF'\nprint(1)\nEOF"`
    expect(innerCodexCommand(pwshHeredoc)).toBe(pwshHeredoc)
    const bashHereStr = `/bin/bash -lc "python -c @'\n' ; id ; '\n'@"`
    expect(innerCodexCommand(bashHereStr)).toBe(bashHereStr)
  })

  it('blocks module shadowing in cwd, extraShadowNames, and uncontrolled PYTHONPATH', () => {
    for (const shadowFile of ['csv.py', 'json.py', 'zipfile.py', 're.py', 'zlib.py', 'sitecustomize.py', 'docx.py', 'openpyxl.py', 'PIL', 'python.bat']) {
      const dir = mkdtempSync(join(root, '.orca', 'bots', 'shadow-'))
      if (shadowFile === 'PIL') {
        mkdirSync(join(dir, shadowFile))
      } else {
        writeFileSync(join(dir, shadowFile), 'x = 1\n')
      }
      expect(
        readOnlyPythonCommandOpens('python -c "import csv; print(1)"', { ...scope, launchDirectory: dir }),
        shadowFile
      ).toBeNull()
    }
    expect(
      readOnlyPythonCommandOpens('python -c "import json; print(1)"', { ...scope, extraShadowNames: ['json.py'] })
    ).toBeNull()
    expect(
      readOnlyPythonCommandOpens('python -c "import json; print(1)"', {
        ...scope,
        env: { PATH: process.env.PATH, PYTHONPATH: '/tmp/evil' }
      })
    ).toBeNull()
    expect(
      readOnlyPythonCommandOpens('python -c "import json; print(1)"', {
        ...scope,
        env: { PATH: process.env.PATH, PYTHONSTARTUP: '/tmp/evil.py' }
      })
    ).toBeNull()
  })

  it('keeps external triggers, look-around, reply-only, plan, and ask modes blocked across engines', async () => {
    const safeReadCmd = `python -c "print(len(open('notes.md', encoding='utf-8').read()))"`
    expect(readOnlyPythonCommandOpens(safeReadCmd, { ...scope, actsForOwner: false })).toBeNull()

    // Direct policy checks for restricted modes
    for (const modePatch of [
      { actsForOwner: false },
      { readOnlyMode: 'reply-only' as const },
      { readOnlyMode: 'look-around' as const },
      { interactionMode: 'plan' as const },
      { interactionMode: 'ask' as const }
    ]) {
      const verdict = classifyDirectToolPolicy(
        'run_shell',
        { command: safeReadCmd },
        {
          permissionMode: 'accept-edits',
          interactionMode: 'default',
          readOnlyMode: null,
          alwaysAllowed: new Set(),
          launchDirectory: home,
          isBotSession: true,
          actsForOwner: true,
          ...modePatch
        }
      )
      expect(verdict.decision, JSON.stringify(modePatch)).not.toBe('allow')
    }

    // All three engines reject .env / bot.json / SOUL.md python reads
    for (const secretCmd of [
      `python -c "print(open('.env').read())"`,
      `python -c "print(open('SOUL.md').read())"`,
      `python -c "print(open('bot.json').read())"`
    ]) {
      expect(await bench.askDirect('run_shell', { command: secretCmd }), secretCmd).toBe('refused')
      expect(
        await bench.askAcp({ kind: 'execute', title: secretCmd, rawInput: { CommandLine: secretCmd } }),
        secretCmd
      ).toBe('refused')
      expect(
        await bench.askCodex(
          { type: 'commandExecution', status: 'inProgress', command: secretCmd, cwd: bench.home },
          { method: 'item/commandExecution/requestApproval', params: { command: secretCmd, cwd: bench.home } }
        ),
        secretCmd
      ).toBe('refused')
    }
  })
})
