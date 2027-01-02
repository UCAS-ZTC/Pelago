// A script that runs in a shared folder of hundreds of files: what it costs when nothing there changes, and that
// everything it changes or takes away comes back byte for byte.
import { createHash, randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, open, readFile, rm, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { executeEmployeeFileUndo } from '../bots/pelago-org/pelago-employee-file-undo'
import { readContentAddressedBlob } from '../bots/pelago-org/pelago-exec-snapshot-blobs'
import {
  COMPANY_ENGINES,
  type CompanyBench,
  type CompanyEngine,
  createCompanyBench
} from './employee-company.test-fixture'

const FILES = 560
let bench: CompanyBench
let S: string
const nameOf = (at: number): string => `${at % 7 === 0 ? 'sub/' : ''}part-${at}.bin`

const fill = async (count: number): Promise<Map<string, Buffer>> => {
  await mkdir(join(S, 'sub'), { recursive: true })
  const contents = new Map(
    Array.from({ length: count }, (_, at) => [nameOf(at), randomBytes(500 + at * 7)] as const)
  )
  await Promise.all([...contents].map(([name, bytes]) => writeFile(join(S, name), bytes)))
  return contents
}
/** Runs a script of the employee's and gives back what the employee is told of the shared folder. */
const script = async (engine: CompanyEngine, code: string): Promise<string> => {
  await writeFile(join(bench.homes.alice, 'go.py'), code.replaceAll('S/', `${S}/`))
  const { ran, text } = await bench.run(engine, 'python3 go.py')
  expect(ran, text).toBe(true)
  if (engine === 'Pelago Direct') {
    return text
  }
  await expect.poll(() => bench.told.length, { timeout: 60_000 }).toBeGreaterThan(0)
  return bench.told.join('\n')
}
const undo = (name: string) =>
  executeEmployeeFileUndo(bench.runtime, {
    sessionId: 'chat-alice',
    turnId: bench.turnId(),
    botId: 'alice',
    rawPath: join(S, name),
    launchDirectory: bench.homes.alice,
    writableAllowedDirs: [S]
  })

beforeEach(async () => {
  bench = await createCompanyBench()
  S = bench.shared
})
afterEach(() => bench.dispose())

describe.each(COMPANY_ENGINES)('a script in a shared folder of hundreds of files, on %s', (engine) => {
  it('asks the records nothing about files that stay as they are', async () => {
    await fill(FILES)
    const asked = vi.spyOn(bench.store, 'listFileAudits')
    const tasks = vi.spyOn(bench.store, 'listDelegations')
    await writeFile(join(bench.homes.alice, 'go.py'), `print('${S}')`)
    expect((await bench.run(engine, 'python3 go.py')).ran).toBe(true)
    expect(asked.mock.calls.length + tasks.mock.calls.length).toBeLessThan(10)
  })

  it('can bring back all of them, also from a folder in it', { timeout: 120_000 }, async () => {
    const contents = await fill(300)
    const text = await script(
      engine,
      "import glob, os\nfor at, f in enumerate(sorted(glob.glob('S/**/*.bin', recursive=True))):\n" +
        "  os.remove(f) if at % 3 == 0 else open(f, 'w').write('x')"
    )
    expect(text).not.toContain('no copy was saved')
    await expect
      .poll(() => bench.store.listFileAudits(2000, 'part-').length, { timeout: 60_000 })
      .toBe(300)
    for (const { beforeJson } of bench.store.listFileAudits(2000, 'part-')) {
      const { blobId, sha256, path } = JSON.parse(beforeJson!)
      const before = contents.get(path.slice(S.length + 1).replaceAll('\\', '/'))!
      expect((await readContentAddressedBlob(blobId, sha256)).equals(before), path).toBe(true)
    }
    for (const name of [nameOf(0), nameOf(1), nameOf(2), nameOf(7)]) {
      expect(await undo(name), name).toMatchObject({ isError: false })
      expect((await readFile(join(S, name))).equals(contents.get(name)!), name).toBe(true)
    }
  })

  it('notices a change that leaves size and time as they were', async () => {
    await bench.tool('Pelago Direct', 'write_file', { path: join(S, 'theirs.txt'), content: 'bob' }, 'bob')
    const text = await script(
      engine,
      "import glob, os\nfor f in glob.glob('S/*heir*.txt'):\n  was = os.stat(f)\n" +
        "  open(f, 'w').write('xxx')\n  os.utime(f, ns=(was.st_atime_ns, was.st_mtime_ns))"
    )
    expect(text).toContain('"theirs.txt" in the shared folder (the work of Bob) has changed')
    expect(await undo('theirs.txt')).toMatchObject({ isError: false })
    expect(await readFile(join(S, 'theirs.txt'), 'utf8')).toBe('bob')
  })
})

it('knows whose a file was also when that was written down a moment late', async () => {
  const path = join(S, 'theirs.txt')
  await writeFile(path, 'bob')
  const sha256 = createHash('sha256').update('bob').digest('hex')
  const file = { path, displayPath: path, zoneKind: 'shared_deliverable' }
  bench.store.appendAudit(
    {
      actorKind: 'bot',
      actorBotId: 'bob',
      actorBotName: 'Bob',
      action: 'exec.file_write',
      targetId: path,
      summary: 'Created theirs.txt',
      beforeJson: JSON.stringify({ kind: 'exec_file_before', existed: false, sha256: null, byteLength: 0, ...file }),
      afterJson: JSON.stringify({ kind: 'exec_file_after', op: 'create', existed: true, sha256, byteLength: 3, ...file })
    },
    Date.now() + 60_000
  )
  const text = await script('Pelago Direct', "import glob\nfor f in glob.glob('S/*heir*'): open(f, 'w').write('x')")
  expect(text).toContain('"theirs.txt" in the shared folder (the work of Bob) has changed')
})

describe('the saved copies', () => {
  const copyOf = (content: string): string =>
    join(
      bench.root,
      '.orca',
      'pelago-rollback-blobs',
      `${createHash('sha256').update(content).digest('hex')}.blob`
    )
  const look = () => bench.run('Pelago Direct', `cat "${S}/a.txt" > out.txt && python3 none.py || echo "${S}"`)

  it('are written again when one was damaged or taken away meanwhile', async () => {
    await writeFile(join(S, 'a.txt'), 'first')
    await look()
    expect(await readFile(copyOf('first'), 'utf8')).toBe('first')
    await writeFile(copyOf('first'), 'wrong')
    await look()
    expect(await readFile(copyOf('first'), 'utf8')).toBe('first')
    await rm(copyOf('first'))
    await look()
    expect(await readFile(copyOf('first'), 'utf8')).toBe('first')
  })

  it('stay while a command relies on them, and the clean-up takes others', { timeout: 60_000 }, async () => {
    await writeFile(join(S, 'a.txt'), 'first')
    await look()
    const old = new Date(Date.now() - 48 * 3_600_000)
    await utimes(copyOf('first'), old, old)
    const others = [1, 2, 3, 4].map((at) => copyOf(`other ${at}`))
    const newer = new Date(Date.now() - 24 * 3_600_000)
    for (const path of others) {
      const file = await open(path, 'w')
      await file.truncate(300 * 1024 * 1024)
      await file.close()
      await utimes(path, newer, newer)
    }
    await writeFile(join(S, 'b.txt'), 'second')
    await writeFile(join(bench.homes.alice, 'go.py'), `import os\nos.remove('${S}/a.txt')`)
    expect((await bench.run('Pelago Direct', 'python3 go.py')).ran).toBe(true)
    await expect.poll(() => others.filter((path) => existsSync(path)).length).toBeLessThan(4)
    expect(existsSync(join(S, 'a.txt'))).toBe(false)
    expect(await undo('a.txt')).toMatchObject({ isError: false })
    expect(await readFile(join(S, 'a.txt'), 'utf8')).toBe('first')
  })
})
