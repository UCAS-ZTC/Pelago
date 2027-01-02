// The process really ends, at every step and in the middle of them. The next run goes on, and the result
// is the same as without the interruption; the old pair never changes.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { buildDataMoveCli } from '../../../config/scripts/data-move/build-data-move-cli.mjs'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { buildCompany, put, sealingStore, type TestCompany } from './data-move-company.test-fixture'
import type { DataMoveEntry } from './data-move-list'
import { exactTree, movedTree } from './data-move-tree.test-fixture'

let root = ''
let program = ''

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), 'pelago-move-stop-'))
  program = await buildDataMoveCli(join(root, 'data-move-cli.mjs'))
  setSecretStore(sealingStore())
}, 120_000)
afterAll(() => {
  rmSync(root, { recursive: true, force: true })
  _resetSecretStoreForTests()
})

type Run = { code: number | null; signal: NodeJS.Signals | null; out: string; err: string }

function start(company: TestCompany, extra: string[] = [], killAfterMs?: number): Promise<Run> {
  const folders = [
    ['--from-home', company.fromHome],
    ['--from-data', company.fromData],
    ['--to-home', company.toHome],
    ['--to-data', company.toData]
  ].flatMap(([name, value]) => (name && value ? [name, value] : []))
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [program, ...folders, '--run', '--quiet', ...extra], {
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let out = ''
    let err = ''
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()))
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()))
    const timer =
      killAfterMs === undefined ? null : setTimeout(() => child.kill('SIGKILL'), killAfterMs)
    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (timer) {
        clearTimeout(timer)
      }
      resolve({ code, signal, out, err })
    })
  })
}

const clearNew = (company: TestCompany): void => {
  for (const folder of [company.toHome, company.toData]) {
    if (folder) {
      rmSync(folder, { recursive: true, force: true })
      rmSync(`${folder}.moving`, { recursive: true, force: true })
    }
  }
}

function copiesIn(company: TestCompany) {
  const list = readFileSync(
    join(company.toData ?? company.toHome, 'data-move', 'list.jsonl'),
    'utf8'
  )
  const entries = list
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => JSON.parse(line) as DataMoveEntry)
    .filter((entry) => entry.kind === 'file' && !entry.shared && !entry.sameAs)
  const count = (...ways: string[]) => entries.filter(({ way }) => ways.includes(way)).length
  return { plain: count('copy'), databases: count('database'), texts: count('text', 'tool-keys') }
}

describe.each(['two', 'one'] as const)('%s folder layout', (layout) => {
  let company: TestCompany
  let oldPair: Record<string, string>
  let undisturbed: Record<string, string>
  /** How many files are copied before the databases, and how many databases and texts follow. */
  let copies = { plain: 0, databases: 0, texts: 0 }
  const expectSameResult = () => {
    expect(movedTree([company.toHome, company.toData])).toEqual(undisturbed)
    expect(exactTree([company.fromHome, company.fromData])).toEqual(oldPair)
    expect(existsSync(`${company.toHome}.moving`)).toBe(false)
  }

  beforeAll(async () => {
    company = await buildCompany(join(root, layout), layout, { smallFiles: 60 })
    oldPair = exactTree([company.fromHome, company.fromData])
    const run = await start(company)
    expect(run.err).toBe('')
    expect(run.code).toBe(0)
    undisturbed = movedTree([company.toHome, company.toData])
    expect(Object.keys(undisturbed).length).toBeGreaterThan(100)
    expect(exactTree([company.fromHome, company.fromData])).toEqual(oldPair)
    copies = copiesIn(company)
    clearNew(company)
  }, 60_000)
  afterEach(() => clearNew(company))

  const middleOf = {
    'the first file': () => 1,
    'the copying': () => Math.floor(copies.plain / 2),
    'the last file': () => copies.plain,
    'the first database': () => copies.plain + 1,
    'the databases': () => copies.plain + Math.floor(copies.databases / 2),
    'the texts': () => copies.plain + copies.databases + Math.floor(copies.texts / 2),
    'the last text': () => copies.plain + copies.databases + copies.texts
  }

  it.each([
    'counted',
    'the first file',
    'the copying',
    'the last file',
    'copied',
    'the first database',
    'the databases',
    'databases',
    'the texts',
    'the last text',
    'texts',
    'before-compare',
    'ready',
    'rename-0',
    ...(layout === 'two' ? ['rename-1'] : []),
    'switched',
    'transcripts'
  ])(
    'ended at %s',
    async (name) => {
      const point = name in middleOf ? `copy-${middleOf[name as keyof typeof middleOf]()}` : name
      const stopped = await start(company, ['--stop-at', point])
      expect({ point, signal: stopped.signal }).toEqual({ point, signal: 'SIGKILL' })
      expect(exactTree([company.fromHome, company.fromData])).toEqual(oldPair)
      const again = await start(company)
      expect(again.err).toBe('')
      expect(again.code).toBe(0)
      expectSameResult()
    },
    60_000
  )

  it('ended again and again at any moment', async () => {
    let ended = 0
    for (let delay = 120; ; delay += 35) {
      const run = await start(company, [], delay)
      if (run.signal !== 'SIGKILL') {
        expect(run.err).toBe('')
        expect(run.code).toBe(0)
        break
      }
      ended += 1
      expect(exactTree([company.fromHome, company.fromData])).toEqual(oldPair)
    }
    expect(ended).toBeGreaterThan(1)
    expectSameResult()
  }, 120_000)
})

it('work done in the old folders between the two renames is not lost', async () => {
  const company = await buildCompany(join(root, 'between'), 'two')
  await start(company, ['--stop-at', 'rename-1'])
  expect(existsSync(company.toHome)).toBe(true)
  expect(existsSync(company.toData!)).toBe(false)
  writeFileSync(join(company.fromHome, 'bots', 'lin', 'MEMORY.md'), 'written by the old version\n')
  put(join(company.fromHome, 'bots', 'lin', 'new.txt'), 'new')
  expect((await start(company)).code).toBe(0)
  expect(readFileSync(join(company.toHome, 'bots', 'lin', 'MEMORY.md'), 'utf8')).toBe(
    'written by the old version\n'
  )
  expect(readFileSync(join(company.toHome, 'bots', 'lin', 'new.txt'), 'utf8')).toBe('new')
}, 60_000)

it('a changed and a vanished file are followed after an interruption', async () => {
  const company = await buildCompany(join(root, 'followed'), 'two')
  await start(company, ['--stop-at', 'databases'])
  writeFileSync(join(company.fromHome, 'bots', 'lin', 'work', 'empty.txt'), 'no longer empty')
  rmSync(join(company.fromHome, 'bots', 'lin', 'report.py'))
  expect((await start(company)).code).toBe(0)
  const lin = join(company.toHome, 'bots', 'lin')
  expect(readFileSync(join(lin, 'work', 'empty.txt'), 'utf8')).toBe('no longer empty')
  expect(existsSync(join(lin, 'report.py'))).toBe(false)
}, 60_000)

it('an interrupted second name never leads to writing into the old history', async () => {
  const company = await buildCompany(join(root, 'names'), 'two')
  const before = exactTree([company.fromHome, company.fromData, company.outside])
  await start(company, ['--stop-at', 'copied'])
  // The journal forgets, as after a loss of power; the names in the copy are still there.
  rmSync(join(`${company.toData}.moving`, 'data-move'), { recursive: true })
  expect((await start(company)).code).toBe(0)
  expect(exactTree([company.fromHome, company.fromData, company.outside])).toEqual(before)
}, 60_000)

it('two at once: one moves, the other is sent away', async () => {
  const company = await buildCompany(join(root, 'twice'), 'two', { smallFiles: 400 })
  const runs = await Promise.all([start(company), start(company)])
  const away = runs.filter((run) => run.out.includes('pelago-running'))
  expect(runs.filter((run) => run.code === 0)).toHaveLength(1)
  expect(away).toHaveLength(1)
  // And once more when everything is done: nothing happens.
  const moved = movedTree([company.toHome, company.toData])
  expect((await start(company)).out).toContain('nothing-to-do')
  expect(movedTree([company.toHome, company.toData])).toEqual(moved)
}, 60_000)

it('twenty thousand small files, ended in the middle and taken up again', async () => {
  const company = await buildCompany(join(root, 'many'), 'two', { smallFiles: 20_000 })
  const stopped = await start(company, ['--stop-at', 'copy-12000'])
  expect(stopped.signal).toBe('SIGKILL')
  const again = await start(company)
  expect(again.code).toBe(0)
  const moved = movedTree([company.toHome])
  expect(Object.keys(moved).filter((name) => name.includes('/many/')).length).toBe(20_000 + 97)
}, 240_000)
