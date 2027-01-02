// The backup after the move: changes are seen, a file can be taken over without losing either version,
// and the folder may go only when nothing needs it.
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { buildCompany, put, sealingStore, type TestCompany } from './data-move-company.test-fixture'
import { quietControl } from './data-move-control'
import { realDataMoveDisk } from './data-move-disk'
import { noKeys } from './data-move-keys'
import {
  deleteOldFolders,
  isOrcaInstalled,
  programsNamingOldFolder,
  setOldFolderTrash,
  whyOldFolderStays
} from './data-move-old-folder'
import { dataMovePlan, type DataMovePlan } from './data-move-plan'
import { visitDataMove } from './data-move-session'
import { exactTree } from './data-move-tree.test-fixture'
import { keepTimesAndRights } from './data-move-copy'
import {
  isSameTime,
  readOldFolderWatch,
  takeOverOldFile,
  watchOldFolders,
  type OldFolderWatch
} from './data-move-watch'

let root = ''
let company: TestCompany
let plan: DataMovePlan

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'pelago-watch-'))
  setSecretStore(sealingStore())
  company = await buildCompany(root, 'two')
  plan = dataMovePlan(company)
  await visitDataMove({
    plan,
    disk: realDataMoveDisk,
    keys: noKeys,
    volumes: async () => 'ok',
    control: quietControl,
    now: () => new Date(),
    openOneKey: async () => 'nothing-sealed'
  })
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  _resetSecretStoreForTests()
})

const look = (countsAsStart = true) =>
  watchOldFolders(plan, realDataMoveDisk, new Date(), countsAsStart) as Promise<OldFolderWatch>
const inOld = (...parts: string[]) => join(company.fromHome, 'bots', 'lin', ...parts)
const inNew = (...parts: string[]) => join(company.toHome, 'bots', 'lin', ...parts)

it('sees nothing where nothing happened, and every kind of change', async () => {
  expect(await look()).toMatchObject({ starts: 1, changes: [], moreChanges: 0 })
  // Codex goes on writing its history, which is one file under three names.
  put(join(company.outside, 'sessions', '2026', 'rollout-1.jsonl'), 'much more than before')
  put(inOld('MEMORY.md'), `- written by a script into ${inOld()}\n`)
  put(inOld('fresh.txt'), 'fresh')
  rmSync(inOld('report.py'))
  put(join(company.data, 'orca-stats.json'), '{"an earlier version":"ran"}')
  const watch = await look()
  expect(watch.starts).toBe(2)
  expect(watch.changes).toHaveLength(4)
  expect(watch.changes).toEqual(
    expect.arrayContaining([
      { path: inOld('MEMORY.md'), kind: 'changed', canTake: true },
      { path: inOld('fresh.txt'), kind: 'new', canTake: true },
      { path: inOld('report.py'), kind: 'gone', canTake: false },
      { path: join(company.data, 'orca-stats.json'), kind: 'changed', canTake: false }
    ])
  )
})

it('takes a file over, with the paths led to the new folder, and both versions when both changed', async () => {
  put(inOld('MEMORY.md'), `- see ${inOld('a.md')}\n`)
  put(inOld('work', 'empty.txt'), 'from the old folder')
  put(inNew('work', 'empty.txt'), 'from the new folder')
  await look()
  const before = exactTree([company.fromHome])
  expect(await takeOverOldFile(plan, inOld('MEMORY.md'), realDataMoveDisk)).toEqual({
    path: inNew('MEMORY.md'),
    beside: false
  })
  expect(readFileSync(inNew('MEMORY.md'), 'utf8')).toBe(`- see ${inNew('a.md')}\n`)
  const kept = await takeOverOldFile(plan, inOld('work', 'empty.txt'), realDataMoveDisk)
  expect(kept).toEqual({ path: inNew('work', 'empty (old folder).txt'), beside: true })
  expect(readFileSync(kept.path, 'utf8')).toBe('from the old folder')
  expect(readFileSync(inNew('work', 'empty.txt'), 'utf8')).toBe('from the new folder')
  expect(exactTree([company.fromHome])).toEqual(before)
  expect((await look()).changes).toEqual([])
  // Changed once more, it is shown once more.
  put(inOld('MEMORY.md'), 'and again')
  expect((await look()).changes).toHaveLength(1)
})

it('a copy has the time of its original, whatever the fraction of the millisecond', async () => {
  for (let index = 0; index < 50; index++) {
    const source = put(join(root, 'times', `${index}`))
    utimesSync(source, 1_798_000_000 + index * 0.00037, 1_798_000_000 + index * 0.00037)
    const copy = put(join(root, 'copies', `${index}`))
    await keepTimesAndRights(source, copy)
    const [from, to] = [source, copy].map((path) => statSync(path, { bigint: true }).mtimeNs)
    expect(isSameTime(from, to), String(from - to)).toBe(true)
  }
})

it('takes over only what it has shown', async () => {
  await look()
  const outside = put(join(root, 'secret.txt'), 'x')
  for (const path of [outside, inOld('..', '..', '..', '..', 'secret.txt'), inOld('SOUL.md')]) {
    await expect(takeOverOldFile(plan, path, realDataMoveDisk)).rejects.toMatchObject({
      reason: 'file-unreadable'
    })
  }
})

it('the backup may go only when every condition is met', () => {
  const clean = {
    report: {
      finishedAt: '2027-01-02T00:00:00Z',
      remarks: { notCopied: [], linksNotMade: [] }
    } as unknown as Parameters<typeof whyOldFolderStays>[0]['report'],
    watch: { checkedAt: '', starts: 5, changes: [], moreChanges: 0, taken: {} },
    now: new Date('2027-01-16T00:00:00Z'),
    orcaInstalled: false,
    programs: [],
    terminals: 'none' as const
  }
  expect(whyOldFolderStays(clean)).toBeNull()
  const change = { path: 'x', kind: 'new' as const, canTake: false }
  for (const [facts, why] of [
    [{ now: new Date('2027-01-15T23:00:00Z') }, 'too-early'],
    // A clock that was set back does not make the backup old enough.
    [{ now: new Date('2026-01-01T00:00:00Z') }, 'too-early'],
    [{ watch: { ...clean.watch, starts: 4 } }, 'too-early'],
    [{ watch: null }, 'too-early'],
    [{ watch: { ...clean.watch, changes: [change] } }, 'changed'],
    [
      { report: { ...clean.report, remarks: { ...clean.report.remarks, linksNotMade: ['l'] } } },
      'incomplete'
    ],
    [{ orcaInstalled: true }, 'orca-installed'],
    [{ programs: ['settings.json'] }, 'named-by-programs'],
    [{ terminals: 'idle' as const }, 'terminals-open']
  ] as [Partial<Parameters<typeof whyOldFolderStays>[0]>, string][]) {
    expect(whyOldFolderStays({ ...clean, ...facts })).toBe(why)
  }
})

it('finds the programs that still start something from the old folder', async () => {
  const home = join(root, 'home me')
  const script = `${company.fromHome}\\agent-hooks\\claude-hook.cmd`
  const encoded = Buffer.from(
    `$scriptPath = Join-Path $homePath '\\.orca\\agent-hooks\\x.cmd'; exit 0`,
    'utf16le'
  )
  put(
    join(home, '.claude', 'settings.json'),
    JSON.stringify({ hooks: { Stop: [{ command: script }] } })
  )
  put(
    join(home, '.factory', 'hooks.json'),
    `powershell -EncodedCommand ${encoded.toString('base64')}`
  )
  put(
    join(home, '.cursor', 'mcp.json'),
    JSON.stringify({ mcpServers: { a: { env: { ORCA_USER_DATA_PATH: company.fromData } } } })
  )
  // A place where Codex once worked is history and starts nothing.
  put(join(home, '.codex', 'config.toml'), `[projects.'${company.fromHome}/bots/lin']\n`)
  put(join(home, '.gemini', 'settings.json'), JSON.stringify({ hook: '/x/.pelago/agent-hooks/y' }))
  expect(
    (await programsNamingOldFolder(plan, home)).map((path) => path.slice(home.length + 1))
  ).toEqual([
    join('.claude', 'settings.json'),
    join('.cursor', 'mcp.json'),
    join('.factory', 'hooks.json')
  ])
})

it('deletes into the recycle bin, and for good only when asked for it', async () => {
  const watch = await look()
  setOldFolderTrash(() => Promise.reject(new Error('too big')))
  expect(await deleteOldFolders(plan, watch, false, new Date())).toBe('too-big')
  expect(existsSync(company.fromHome)).toBe(true)
  expect(await deleteOldFolders(plan, watch, true, new Date())).toBe('deleted')
  expect(existsSync(company.fromHome)).toBe(false)
  expect(existsSync(company.fromData!)).toBe(false)
  // What links of the old folder led to is still there.
  expect(existsSync(join(company.toHome, 'bots', '_shared', 'skills', 'report', 'SKILL.md'))).toBe(
    true
  )
  expect(existsSync(join(company.outside, 'sessions', '2026', 'rollout-1.jsonl'))).toBe(true)
  expect((await readOldFolderWatch(plan))?.deletedAt).toBeTruthy()
  expect(await watchOldFolders(plan, realDataMoveDisk, new Date(), true)).toBeNull()
})

it('knows the program Orca from Pelago itself', () => {
  const programs = join(root, 'Programs')
  const env = { LOCALAPPDATA: root }
  const own = join(programs, 'Orca', 'Orca.exe')
  expect(isOrcaInstalled(env, '/x/Pelago.exe')).toBe(false)
  put(own)
  expect(isOrcaInstalled(env, '/x/Pelago.exe')).toBe(true)
  expect(isOrcaInstalled(env, own)).toBe(false)
  // Pelago up to 0.2.24 lay in the same place under the same name.
  const update = put(join(programs, 'Orca', 'resources', 'app-update.yml'), 'repo: Pelago\n')
  expect(isOrcaInstalled(env, '/x/Pelago.exe')).toBe(false)
  put(update, 'repo: orca\n')
  expect(isOrcaInstalled(env, '/x/Pelago.exe')).toBe(true)
})
