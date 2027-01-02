// What stops a move, and that stopping costs nothing: the old folders are in force and complete, and a
// later run goes on.
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { buildCompany, put, type TestCompany } from './data-move-company.test-fixture'
import { createDataMoveControl, quietControl } from './data-move-control'
import { standingOfDataMove } from './data-move-decide'
import { patiently, realDataMoveDisk, type DataMoveDisk } from './data-move-disk'
import { noKeys } from './data-move-keys'
import { lockOldFolders } from './data-move-lock'
import { dataMovePlan, type DataMovePlan } from './data-move-plan'
import { DataMovePutOff } from './data-move-put-off'
import { visitDataMove, type DataMoveSessionDeps } from './data-move-session'
import { exactTree } from './data-move-tree.test-fixture'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { sealingStore } from './data-move-company.test-fixture'

let root = ''
let company: TestCompany
let plan: DataMovePlan
let before: Record<string, string>

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'pelago-move-stop-'))
  setSecretStore(sealingStore())
  company = await buildCompany(root, 'two')
  plan = dataMovePlan(company)
  before = exactTree([company.fromHome, company.fromData])
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  _resetSecretStoreForTests()
})

const visit = (over: Partial<DataMoveSessionDeps> = {}) =>
  visitDataMove({
    plan,
    disk: realDataMoveDisk,
    keys: noKeys,
    volumes: async () => 'ok',
    control: quietControl,
    now: () => new Date(),
    openOneKey: async () => 'opened',
    ...over
  })
const reasonOf = async (over: Partial<DataMoveSessionDeps> = {}) => {
  const error: unknown = await visit(over).then(
    () => null,
    (thrown: unknown) => thrown
  )
  return error instanceof DataMovePutOff ? error.reason : error
}
const expectOldPairUntouched = () => {
  expect(exactTree([company.fromHome, company.fromData])).toEqual(before)
  expect(existsSync(company.toData!)).toBe(false)
}
const disk = (over: Partial<DataMoveDisk>): DataMoveDisk => ({ ...realDataMoveDisk, ...over })
const failure = (code: string) => Object.assign(new Error(code), { code })

it('a target that is there already is never merged and never written over', async () => {
  const foreign = put(join(company.toData!, 'somebody.txt'), 'else')
  expect(await reasonOf()).toBe('target-exists')
  expect(readFileSync(foreign, 'utf8')).toBe('else')
  expect(existsSync(company.toHome)).toBe(false)
  rmSync(company.toData!, { recursive: true })
  // An empty folder holds nothing of anybody.
  mkdirSync(company.toData!)
  mkdirSync(company.toHome)
  expect((await visit()).kind).toBe('moved')
})

it('a disk that is too small is found before anything is written', async () => {
  expect(await reasonOf({ disk: disk({ freeBytes: async () => 1000 }) })).toBe('no-space')
  expectOldPairUntouched()
  expect(existsSync(join(`${company.toHome}.moving`, 'bots'))).toBe(false)
})

it('parts that can be downloaded again stay behind when only they do not fit', async () => {
  put(join(company.data, 'speech-models', 'big.bin'), Buffer.alloc(40_000_000))
  before = exactTree([company.fromHome, company.fromData])
  const room = 1024 ** 3 + 20_000_000
  const outcome = await visit({ disk: disk({ freeBytes: async () => room }) })
  expect(outcome).toMatchObject({ kind: 'moved' })
  const left = outcome.kind === 'moved' ? outcome.report.leftOut : []
  expect(left).toContainEqual(expect.objectContaining({ path: 'speech-models', size: 40_000_000 }))
  expect(existsSync(join(company.toData!, 'speech-models'))).toBe(false)
})

it('a disk that fills up while copying puts the move off; later it goes on with what is there', async () => {
  let copied = 0
  const full = disk({
    copyContent: async (from, to) => {
      copied += 1
      if (copied > 20) {
        put(to, 'half')
        throw failure('ENOSPC')
      }
      return realDataMoveDisk.copyContent(from, to)
    }
  })
  expect(await reasonOf({ disk: full })).toBe('no-space')
  expectOldPairUntouched()
  let again = 0
  const counting = disk({
    copyContent: (from, to) => {
      again += 1
      return realDataMoveDisk.copyContent(from, to)
    }
  })
  expect((await visit({ disk: counting })).kind).toBe('moved')
  const all = Object.values(before).filter((row) => /^\d/.test(row)).length
  expect(again).toBeLessThanOrEqual(all - 15)
})

it('a file nobody may read stops the move and is named', async () => {
  const held = join(company.fromHome, 'bots', 'lin', 'report.py')
  chmodSync(held, 0)
  const error = await visit().catch((thrown: unknown) => thrown)
  expect(error).toMatchObject({ reason: 'file-unreadable', detail: `${held} (EACCES)` })
  expect(existsSync(company.toData!)).toBe(false)
  chmodSync(held, 0o644)
  expect((await visit()).kind).toBe('moved')
})

it('a file that is held for some seconds is waited for, one that stays held is not', async () => {
  const waited: number[] = []
  const pause = async (ms: number) => void waited.push(ms)
  let tries = 0
  const held = (times: number) => async () => {
    tries += 1
    if (tries <= times) {
      throw failure('EBUSY')
    }
    return 'read'
  }
  expect(await patiently(held(9), pause)).toBe('read')
  tries = 0
  await expect(patiently(held(99), pause)).rejects.toMatchObject({ code: 'EBUSY' })
  const longest = waited.slice(9).reduce((sum, ms) => sum + ms, 0)
  expect(longest).toBeGreaterThan(8000)
  expect(longest).toBeLessThan(12_000)
})

it('a folder where nobody may write stops the move', async () => {
  const parent = join(root, 'home me')
  chmodSync(parent, 0o500)
  expect(await reasonOf()).toBe('file-unreadable')
  chmodSync(parent, 0o700)
  expectOldPairUntouched()
})

it('a copy that does not come back from the disk as it was written is not used', async () => {
  const bad = disk({ hashOf: async () => 'another' })
  expect(await reasonOf({ disk: bad })).toBe('copy-differs')
  expectOldPairUntouched()
})

it('a program that goes on writing gets three rounds, then the move waits', async () => {
  const busy = join(company.fromHome, 'bots', 'lin', 'work', 'empty.txt')
  let round = 0
  const reached = async (point: string) => {
    if (point === 'before-compare') {
      round += 1
      put(busy, `round ${round}`)
    }
  }
  expect(await reasonOf({ reached })).toBe('keeps-changing')
  expect(round).toBe(3)
  expect(existsSync(company.toData!)).toBe(false)
  expect((await visit()).kind).toBe('moved')
  expect(readFileSync(join(company.toHome, 'bots', 'lin', 'work', 'empty.txt'), 'utf8')).toBe(
    'round 3'
  )
})

it('a change after the copy is brought before the switch', async () => {
  let done = false
  const reached = async (point: string) => {
    if (point === 'before-compare' && !done) {
      done = true
      put(join(company.fromHome, 'bots', 'wang', 'late.txt'), 'late')
      put(join(company.fromHome, 'bots', 'wang', 'SOUL.md'), `I live in ${company.fromHome}/bots\n`)
    }
  }
  expect((await visit({ reached })).kind).toBe('moved')
  const wang = join(company.toHome, 'bots', 'wang')
  expect(readFileSync(join(wang, 'late.txt'), 'utf8')).toBe('late')
  expect(readFileSync(join(wang, 'SOUL.md'), 'utf8')).toBe(`I live in ${company.toHome}/bots\n`)
})

it('a running Pelago keeps the mover out, and the mover keeps Pelago out', async () => {
  const lock = lockOldFolders(plan)
  try {
    expect(await reasonOf()).toBe('pelago-running')
  } finally {
    lock.release()
  }
  expect((await visit()).kind).toBe('moved')
})

it('keys that do not open stop the move before it copies, and set a new pair aside after it', async () => {
  expect(await reasonOf({ openOneKey: async () => 'does-not-open' })).toBe('keys-do-not-open')
  expectOldPairUntouched()
  let asked = 0
  const outcome = await visit({
    openOneKey: async () => (++asked === 1 ? 'opened' : 'does-not-open')
  })
  expect(outcome).toMatchObject({ kind: 'set-aside', fault: 'key-does-not-open' })
  expectOldPairUntouched()
  expect(existsSync(company.toHome)).toBe(false)
  expect(
    outcome.kind === 'set-aside' && outcome.folders.every((folder) => existsSync(folder))
  ).toBe(true)
  // The next try starts from the beginning and is not confused by what lies aside.
  expect((await visit()).kind).toBe('moved')
})

it('a setting aside that was interrupted is ended before anything else', async () => {
  let asked = 0
  const stop = disk({
    rename: async (from, to) => {
      if (from === company.toHome && to.includes('.failed-')) {
        throw new Error('the power is gone')
      }
      await realDataMoveDisk.rename(from, to)
    }
  })
  await expect(
    visit({ disk: stop, openOneKey: async () => (++asked === 1 ? 'opened' : 'does-not-open') })
  ).rejects.toThrow()
  expect(existsSync(company.toHome)).toBe(true)
  expect(await standingOfDataMove(plan)).toBe('move')
  expect((await visit()).kind).toBe('moved')
  expectSame()
})
const expectSame = () => expect(exactTree([company.fromHome, company.fromData])).toEqual(before)

it('a folder that is a link, and a network drive, are left alone', async () => {
  expect(await reasonOf({ volumes: async () => 'network' })).toBe('not-a-local-disk')
  const elsewhere = join(root, 'other disk')
  renameSync(company.fromHome, elsewhere)
  symlinkSync(elsewhere, company.fromHome)
  expect(await reasonOf()).toBe('folder-is-a-link')
  expect(existsSync(`${company.toHome}.moving`)).toBe(false)
})

it('"later" stops at once, and the copy is taken up again', async () => {
  const control = createDataMoveControl((progress) => {
    if (progress.step === 'copy' && progress.files === 10) {
      control.later()
    }
  })
  expect(await reasonOf({ control })).toBe('later')
  expectOldPairUntouched()
  expect((await visit()).kind).toBe('moved')
})

it('data of Orca alone is never taken without a word', async () => {
  for (const path of [
    join(company.data, 'pelago-org.sqlite'),
    join(company.data, 'pelago-org.sqlite-wal'),
    join(company.fromHome, 'pelago-credential-vault.enc'),
    join(company.fromHome, 'bots', '_shared')
  ]) {
    rmSync(path, { recursive: true, force: true })
  }
  before = exactTree([company.fromHome, company.fromData])
  expect(await standingOfDataMove(plan)).toBe('orca-only')
  expect(await visit()).toEqual({ kind: 'nothing-to-do' })
  expectOldPairUntouched()
  expect((await visit({ takeOrcaData: true })).kind).toBe('moved')
  expectSame()
})
