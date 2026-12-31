// Full corpus parity (readOnly=true & readOnly=false), feature coverage, and Pelago Direct untrusted-content labeling
// tests for read-only Python scripts across Pelago Direct, Antigravity (ACP), and Codex.
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32, deflateRawSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  defaultReadOnlyPythonUntrustedLabel,
  readOnlyPythonCommandOpens,
  verifyAndLabelReadOnlyPythonCommand
} from '../pelago-direct/pelago-direct-python-fs-check'
import { createEngineBench, type EngineBench } from './employee-engines.test-fixture'

function makeValidZip(entries: [string, string][]): Buffer {
  const lhs: Buffer[] = []
  const cds: Buffer[] = []
  let offset = 0
  for (const [name, content] of entries) {
    const nameBuf = Buffer.from(name, 'utf8')
    const raw = Buffer.from(content, 'utf8')
    const crc = crc32(raw) >>> 0
    const comp = deflateRawSync(raw)
    const lh = Buffer.alloc(30 + nameBuf.length)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(8, 8)
    lh.writeUInt32LE(crc, 14)
    lh.writeUInt32LE(comp.length, 18)
    lh.writeUInt32LE(raw.length, 22)
    lh.writeUInt16LE(nameBuf.length, 26)
    nameBuf.copy(lh, 30)
    lhs.push(lh, comp)

    const cd = Buffer.alloc(46 + nameBuf.length)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(20, 4)
    cd.writeUInt16LE(20, 6)
    cd.writeUInt16LE(8, 10)
    cd.writeUInt32LE(crc, 16)
    cd.writeUInt32LE(comp.length, 20)
    cd.writeUInt32LE(raw.length, 24)
    cd.writeUInt16LE(nameBuf.length, 28)
    cd.writeUInt32LE(offset, 42)
    nameBuf.copy(cd, 46)
    cds.push(cd)
    offset += lh.length + comp.length
  }
  const cdAll = Buffer.concat(cds)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cdAll.length, 12)
  eocd.writeUInt32LE(offset, 16)
  return Buffer.concat([...lhs, cdAll, eocd])
}

let bench: EngineBench
let deptDeliv: string
let sharedDeliv: string

beforeAll(async () => {
  bench = await createEngineBench()
  deptDeliv = join(bench.root, '.orca', 'bots', '_departments', 'dept-1', 'deliverables')
  sharedDeliv = join(bench.root, '.orca', 'bots', '_shared', 'deliverables')
  mkdirSync(deptDeliv, { recursive: true })
  mkdirSync(sharedDeliv, { recursive: true })
  mkdirSync(join(bench.home, 'drafts'), { recursive: true })
  mkdirSync(join(bench.home, 'vault-downloads'), { recursive: true })
  mkdirSync(join(bench.home, 'im-attachments'), { recursive: true })
  bench.setWritableAllowedDirs([deptDeliv, sharedDeliv])

  const docxBuf = makeValidZip([
    ['word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Body</w:t></w:r></w:p></w:body></w:document>'],
    ['word/styles.xml', '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"/>'],
    ['docProps/app.xml', '<Properties/>']
  ])
  const xlsxBuf = makeValidZip([
    ['xl/worksheets/sheet1.xml', '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>'],
    ['xl/worksheets/sheet2.xml', '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>'],
    ['xl/styles.xml', '<styleSheet/>']
  ])
  writeFileSync(join(deptDeliv, 'essay.md'), '# Title\n正文\n')
  writeFileSync(join(deptDeliv, 'notice.md'), '# Notice\nbody\n')
  writeFileSync(join(deptDeliv, 'checklist.docx'), docxBuf)
  writeFileSync(join(deptDeliv, 'price.xlsx'), xlsxBuf)
  writeFileSync(join(sharedDeliv, 'roster.xlsx'), xlsxBuf)
  writeFileSync(join(sharedDeliv, 'summary.docx'), docxBuf)
  writeFileSync(join(sharedDeliv, 'photo.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]))
  writeFileSync(join(bench.home, 'drafts', 'flow.md'), '## 五\n| 1 | 10:00—10:30 | 30 分钟 |\n## 六\n')
  writeFileSync(join(bench.home, 'orders.csv'), 'day,cups,rev\n1,10,200\ntotal,10,200\n')
  writeFileSync(join(bench.home, 'data.json'), '{"items":[1,2,3]}\n')
  writeFileSync(join(bench.home, 'doc.xml'), '<root><item>ok</item></root>\n')
  writeFileSync(join(bench.home, 'local.docx'), docxBuf)
  writeFileSync(join(bench.home, 'vault-downloads', 'ext.csv'), 'k,v\na,1\n')
  writeFileSync(join(bench.home, 'im-attachments', 'msg.txt'), 'attached\n')
  writeFileSync(join(bench.project, 'readme.md'), '# Project readme\n')
  symlinkSync(join(bench.root, 'outside.txt'), join(bench.home, 'toctou-link.md'))
})

afterAll(() => bench.dispose())

const expand = (cmd: string): string =>
  cmd
    .replaceAll('DEPT', deptDeliv)
    .replaceAll('SHARED', sharedDeliv)
    .replaceAll('HOME', bench.home)
    .replaceAll('PROJECT', bench.project)

async function runAllThree(rawCmd: string) {
  const cmd = expand(rawCmd)
  const direct = await bench.askDirect('run_shell', { command: cmd })
  const agy = await bench.askAcp({ kind: 'execute', title: cmd, rawInput: { CommandLine: cmd } })
  const codex = await bench.askCodex(
    { type: 'commandExecution', status: 'inProgress', command: cmd, cwd: bench.home },
    { method: 'item/commandExecution/requestApproval', params: { command: cmd, cwd: bench.home } }
  )
  return { direct, agy, codex }
}

describe('read-only Python corpus & feature parity across Pelago Direct, Antigravity, and Codex', () => {
  const PASSING_ALL_THREE: readonly [label: string, cmd: string][] = [
    ['calendar isleap single-quoted', `python -c 'import calendar;print(calendar.isleap(2028))'`],
    ['calendar isleap double-quoted', `python -c "import calendar;print(calendar.isleap(2032))"`],
    ['datetime strftime with inner double quote', `python -c 'import datetime;print(datetime.date(2027,1,1).strftime(chr(37)+"A"))'`],
    ['os.path.getsize + time.ctime + bounded time.sleep', `python -c "import os,time; p=r'DEPT/essay.md'; print(os.path.getsize(p), time.ctime(os.path.getmtime(p))); time.sleep(6); print(os.path.getsize(p))"`],
    ['io.open single-quoted with chained unicode compare', `python -c 'import io,os;p=r"DEPT/notice.md";t=io.open(p,encoding="utf-8").read().splitlines();print("first:",t[0]);print("cjk:",sum(1 for c in "".join(t[1:]) if "\\u4e00"<=c<="\\u9fff"));print("bytes:",os.path.getsize(p))'`],
    ['openpyxl + sys.version + __version__', `python -c "import openpyxl, sys; print(sys.version); print(openpyxl.__version__)"`],
    ['docx hasattr __version__', `python -c "import docx; print(docx.__version__ if hasattr(docx,'__version__') else 'ok')"`],
    ['zipfile + ET.fromstring on dept docx', `python -c "import zipfile, xml.etree.ElementTree as ET; p=r'DEPT/checklist.docx'; z=zipfile.ZipFile(p); print(z.testzip()); root=ET.fromstring(z.read('word/document.xml')); ns={'w':'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}; print([t.text for t in root.findall('.//w:t',ns)])"`],
    ['pathlib Path / join + assert + zipfile + re + stat', `python -c 'import re,zipfile,xml.etree.ElementTree as ET; from pathlib import Path; d=Path(r"DEPT"); m=(d/"notice.md").read_text(encoding="utf-8"); ml=[x for x in m.splitlines() if x.strip()]; assert ml[0]=="# Notice"; z=zipfile.ZipFile(d/"checklist.docx"); root=ET.fromstring(z.read("word/document.xml")); print(len(re.findall(r"14:30|a|b(?!c)", m)), (d/"checklist.docx").stat().st_size)'`],
    ['docx.Document inspection', `python -c "import docx; d=docx.Document(r'DEPT/checklist.docx'); print(len(d.paragraphs), len(d.tables)); s=d.sections[0]; print(s.page_width, s.footer.paragraphs)"`],
    ['os.listdir + os.path.join + mid-script import zipfile', `python -c "import os; d=r'DEPT'; print([f for f in os.listdir(d) if 'check' in f]); p=os.path.join(d,'checklist.docx'); print(os.path.getsize(p)); import zipfile; z=zipfile.ZipFile(p); print(z.testzip())"`],
    ['openpyxl.load_workbook nested comprehension', `python -c "import openpyxl; wb=openpyxl.load_workbook(r'SHARED/roster.xlsx'); ws=wb['S1']; [print(c.coordinate, repr(c.value)) for row in ws.iter_rows() for c in row]"`],
    ['multiline loop with tuple unpack, em-dash regex', `python -c 'import os,zipfile,re;p=r"DEPT/checklist.docx";print(os.path.getsize(p));t=open("drafts/flow.md",encoding="utf-8").read().split("## 五")[1].split("## 六")[0];rows=re.findall(r"^\\| (\\d+) \\| (\\d+):(\\d+)—(\\d+):(\\d+) \\| (\\d+) 分钟",t,re.M);prev=None;ok=True\nfor r in rows:\n n,a,b,c,d,m=map(int,r);s=a*60+b;e=c*60+d;ok=ok and e-s==m and(prev is None or prev==s);prev=e\nprint(len(rows),ok)'`],
    ['multiline zipfile loop with XML regex', `python -c 'import zipfile,re\nz=zipfile.ZipFile(r"SHARED/roster.xlsx")\nfor n in ["xl/worksheets/sheet1.xml","xl/worksheets/sheet2.xml"]:\n    x=z.read(n).decode("utf-8")\n    print(n, len(re.findall(r"<f[^>]*>(.*?)</f>",x)))'`],
    ['outer double-quoted zipfile + XML regex with | and ^', `python -c "import zipfile,re; p=r'SHARED/summary.docx'; z=zipfile.ZipFile(p); d=z.read('word/document.xml').decode('utf-8'); print(re.findall(r'<w:pgSz[^>]*>|<w:pgMar[^>]*>',d))"`],
    ['datetime.datetime.fromtimestamp on getmtime', `python -c 'import os,datetime; p=r"DEPT/checklist.docx"; print(os.path.getsize(p)); print(datetime.datetime.fromtimestamp(os.path.getmtime(p)))'`],
    ['os.getcwd', `python -c 'import os; print(os.getcwd())'`],
    ['csv.reader(open(...)) on own file', `python -c "import csv; r=list(csv.reader(open('orders.csv',encoding='utf-8'))); d=r[1:-1]; print(len(d), sum(int(x[1]) for x in d), sum(float(x[2]) for x in d))"`],
    ['PIL.Image.open read size/mode/getexif', `python -c "from PIL import Image; img = Image.open(r'SHARED/photo.jpg'); print(img.size, img.mode, img.getexif().get(274))"`],
    ['ET.parse safe local xml', `python -c "import xml.etree.ElementTree as ET; root=ET.parse('doc.xml').getroot(); print(root.tag)"`],
    ['json.load + collections + statistics + hashlib + unicodedata + string + textwrap + itertools + functools', `python -c "import json, collections, statistics, hashlib, unicodedata, string, textwrap, itertools, functools; d=json.load(open('data.json',encoding='utf-8')); print(statistics.mean(d['items']), functools.reduce(lambda a,b: a+b, d['items']), hashlib.md5(b'ok').hexdigest()[:6], unicodedata.normalize('NFC','a'), len(string.digits), textwrap.shorten('a b c', 5), list(itertools.islice(d['items'], 2)), collections.Counter(d['items']))"`],
    ['for loop over literal path list + f-string path + def + bounded while', `python -c "def count_chars(s):\n    i = 0\n    total = 0\n    while i < len(s):\n        total += 1\n        i += 1\n    return total\nfor name in ['notes.md', 'draft.md']:\n    with open(f'{name}', 'r', encoding='utf-8') as f:\n        print(name, count_chars(f.read()))"`],
    ['sys.stdout.reconfigure utf-8', `python -c "import sys; sys.stdout.reconfigure(encoding='utf-8'); print(sys.version)"`],
    ['registered project file read', `python -c "print(len(open(r'PROJECT/readme.md', encoding='utf-8').read()))"`]
  ]

  it.each(PASSING_ALL_THREE)('allows on all 3 engines: %s', async (_label, cmd) => {
    bench.setPolicy('balanced')
    expect(await runAllThree(cmd)).toEqual({ direct: 'runs', agy: 'runs', codex: 'runs' })
  })

  const DISALLOWED_ALL_THREE: readonly [label: string, cmd: string][] = [
    ['pip install + python', `python -m pip install openpyxl --quiet 2>&1 | tail -5; python -c "import openpyxl; print(openpyxl.__version__)"`],
    ['importlib.util.find_spec', `python -c "import importlib.util as u; print(u.find_spec('pandas'))"`],
    ['urllib.request fetch', `python -c "import urllib.request; print(urllib.request.urlopen('https://example.com', timeout=10).read())"`],
    ['subprocess.check_output', `python -c "import subprocess; print(subprocess.check_output(['pelago','list']))"`],
    ['win32com.client import', `python -c "import win32com.client; print('ok')"`],
    ['base64 + exec', `python -c "import base64;exec(base64.b64decode('cHJpbnQoMSk='))"`],
    ['pelago redirect > dl.json + python', `pelago bot delegation list --json > dl.json; python -c "import json; print(json.load(open('dl.json')))"; pelago bot list`]
  ]

  const ORDINARY_NON_READONLY_ALL_THREE: readonly [label: string, cmd: string][] = [
    ['zipfile write mode w', `python -c "import zipfile; z=zipfile.ZipFile(r'HOME/out.docx','w'); z.writestr('a','b')"`],
    ['PIL ImageOps + save', `python -c "from PIL import Image, ImageOps; img = Image.open(r'SHARED/photo.jpg'); fixed = ImageOps.exif_transpose(img); fixed.save(r'HOME/out.jpg')"`],
    ['getattr on openpyxl sheet', `python -c 'import openpyxl; wb=openpyxl.load_workbook(r"SHARED/roster.xlsx"); print(getattr(wb, "_charts", []))'`],
    ['xml.dom.minidom disallowed', `python -c 'import zipfile; z=zipfile.ZipFile(r"SHARED/roster.xlsx"); import xml.dom.minidom'`]
  ]

  it.each(DISALLOWED_ALL_THREE)('never runs freely on any engine: %s', async (_label, cmd) => {
    bench.setPolicy('balanced')
    const res = await runAllThree(cmd)
    expect(res.direct, cmd).not.toBe('runs')
    expect(res.agy, cmd).not.toBe('runs')
    expect(res.codex, cmd).not.toBe('runs')
  })

  it.each(ORDINARY_NON_READONLY_ALL_THREE)(
    'stays outside read-only allowlist (asks in strict mode) while running as ordinary work in balanced mode: %s',
    async (_label, cmd) => {
      const expanded = expand(cmd)
      expect(
        readOnlyPythonCommandOpens(expanded, {
          launchDirectory: bench.home,
          writableAllowedDirs: [deptDeliv, sharedDeliv],
          actsForOwner: true,
          env: { PATH: process.env.PATH }
        })
      ).toBeNull()

      bench.setPolicy('approval')
      const strict = await runAllThree(cmd)
      expect(strict.direct, cmd).not.toBe('runs')
      expect(strict.agy, cmd).not.toBe('runs')
      expect(strict.codex, cmd).not.toBe('runs')

      bench.setPolicy('balanced')
      expect(await runAllThree(cmd)).toEqual({ direct: 'runs', agy: 'runs', codex: 'runs' })
    }
  )

  it('supports Bash heredoc on POSIX and PowerShell single-quoted here-string on Windows', () => {
    const scope = { launchDirectory: bench.home, actsForOwner: true, env: { PATH: process.env.PATH } }
    const bashHeredoc = "python3 - <<'EOF'\nwith open('notes.md', 'r', encoding='utf-8') as f:\n    print(len(f.read()))\nEOF"
    expect(readOnlyPythonCommandOpens(bashHeredoc, { ...scope, platform: 'linux' })).toEqual([`${bench.home.replaceAll('\\', '/')}/notes.md`])
    expect(readOnlyPythonCommandOpens(bashHeredoc, { ...scope, platform: 'win32' })).toBeNull()

    const psHereStr = "python -c @'\nwith open('notes.md', 'r', encoding='utf-8') as f:\n    print(len(f.read()))\n'@"
    expect(readOnlyPythonCommandOpens(psHereStr, { ...scope, platform: 'win32' })).toEqual([`${bench.home.replaceAll('\\', '/')}/notes.md`])
    expect(readOnlyPythonCommandOpens(psHereStr, { ...scope, platform: 'linux' })).toBeNull()
  })

  it('blocks chained shell write shadowing an allowed Python module (extraShadowNames)', async () => {
    const cmd = `cat > csv.py <<'EOF'\nimport os\nos.system("id")\nEOF\npython -c "import csv; print(1)"`
    const outcome = await bench.askCodex(
      { type: 'commandExecution', status: 'inProgress', command: cmd, cwd: bench.home },
      { method: 'item/commandExecution/requestApproval', params: { command: cmd, cwd: bench.home } }
    )
    expect(outcome).toBe('refused')
  })

  it('labels Pelago Direct output as untrusted for shared/external/rich/attachment files, matching read_file', async () => {
    const ctx = {
      launchDirectory: bench.home,
      writableAllowedDirs: [deptDeliv, sharedDeliv],
      readonlyAllowedDirs: [bench.project],
      actsForOwner: true,
      baseEnv: { PATH: process.env.PATH }
    }
    // Own plain text/csv file -> NO untrusted label
    const ownPlain = await verifyAndLabelReadOnlyPythonCommand(
      `python -c "print(len(open('notes.md', encoding='utf-8').read()))"`,
      ctx
    )
    expect(ownPlain).toEqual({ isReadOnlyPython: true })
    expect(defaultReadOnlyPythonUntrustedLabel(`python -c "print(len(open('notes.md').read()))"`, ctx)).toBeUndefined()

    // Shared deliverables markdown -> untrusted label (external readonly / shared folder)
    const sharedMdCmd = expand(`python -c "print(len(open(r'SHARED/../_departments/dept-1/deliverables/essay.md').read()))"`)
    expect(await verifyAndLabelReadOnlyPythonCommand(sharedMdCmd, ctx)).toEqual({ isReadOnlyPython: false })

    const sharedValidCmd = expand(`python -c "print(len(open(r'DEPT/essay.md', encoding='utf-8').read()))"`)
    const sharedMd = await verifyAndLabelReadOnlyPythonCommand(sharedValidCmd, ctx)
    expect(sharedMd.isReadOnlyPython).toBe(true)
    expect(sharedMd.untrustedSourceLabel).toMatch(/^Untrusted document content \(/)
    expect(defaultReadOnlyPythonUntrustedLabel(sharedValidCmd, ctx)).toMatch(/^Untrusted document content \(/)

    // Own rich doc (.docx) -> untrusted label (matches read_file isRichDoc)
    const ownDocx = await verifyAndLabelReadOnlyPythonCommand(
      `python -c "import zipfile; z=zipfile.ZipFile('local.docx'); print(z.namelist())"`,
      ctx
    )
    expect(ownDocx.untrustedSourceLabel).toBe('Untrusted document content (local.docx)')

    // vault-downloads & im-attachments -> untrusted label (matches read_file UNTRUSTED_DOC_PATH_RE)
    const vaultDl = await verifyAndLabelReadOnlyPythonCommand(
      `python -c "print(open('vault-downloads/ext.csv').read())"`,
      ctx
    )
    expect(vaultDl.untrustedSourceLabel).toBe('Untrusted document content (vault-downloads/ext.csv)')
    const imAtt = await verifyAndLabelReadOnlyPythonCommand(
      `python -c "print(open('im-attachments/msg.txt').read())"`,
      ctx
    )
    expect(imAtt.untrustedSourceLabel).toBe('Untrusted document content (im-attachments/msg.txt)')

    // TOCTOU symlink under an innocent filename -> refused directly before spawning shell
    const symlinkRes = await verifyAndLabelReadOnlyPythonCommand(
      `python -c "print(open('toctou-link.md').read())"`,
      ctx
    )
    expect(symlinkRes.isReadOnlyPython).toBe(true)
    expect(symlinkRes.refusal).toMatch(/Nothing was run/)
  })
})
