// Move, work, and back: the old folders hold the newest data and speak of themselves again. What they
// held before, and the new folders, keep other names.
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import {
  readBotToolCredential,
  useBotToolCredentialsRoot as keepToolKeysIn
} from '../bots/bot-tool-credentials'
import { decidePelagoDataPlaces } from '../data-places/data-places-in-force'
import { openWritableProfileStateDatabase } from '../persistence/profile-state/database/profile-state-database'
import { readProfileStateParsedSnapshot } from '../persistence/profile-state/documents/profile-state-documents'
import Database from '../sqlite/sync-database'
import {
  finishInterruptedWayBack,
  forgetWayBack,
  isWayBackRequested,
  requestWayBack,
  visitWayBack
} from './data-move-back'
import {
  buildCompany,
  insertRow,
  put,
  sealingStore,
  secretOf,
  type TestCompany
} from './data-move-company.test-fixture'
import { quietControl } from './data-move-control'
import { standingOfDataMove } from './data-move-decide'
import { realDataMoveDisk } from './data-move-disk'
import { keysOfThisProcess } from './data-move-keys'
import { dataMovePlan, dataMovePlanFor } from './data-move-plan'
import { visitDataMove, type DataMoveSessionDeps } from './data-move-session'
import { exactTree, movedTree } from './data-move-tree.test-fixture'

let root = ''
let company: TestCompany
let original: Record<string, string>

const deps = (plan: DataMoveSessionDeps['plan']): DataMoveSessionDeps => ({
  plan,
  disk: realDataMoveDisk,
  keys: keysOfThisProcess,
  volumes: async () => 'ok',
  control: quietControl,
  now: () => new Date('2027-02-01T08:00:00Z'),
  openOneKey: async () => 'opened'
})
const parents = () => ({
  homeDir: join(root, 'home me'),
  appDataDir: join(root, 'home me', 'AppData', 'Roaming')
})
const places = () => decidePelagoDataPlaces({ ...parents(), platform: 'win32', turnedOn: true })

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'pelago-back-'))
  setSecretStore(sealingStore())
  company = await buildCompany(root, 'two')
  original = exactTree([company.fromHome, company.fromData])
  await visitDataMove(deps(dataMovePlan(company)))
  // A day of work in the new folders.
  const lin = join(company.toHome, 'bots', 'lin')
  appendFileSync(join(lin, 'MEMORY.md'), `- New plan: ${lin}/new.md\n`)
  put(join(lin, 'new.md'), 'made after the move')
  const db = new Database(join(company.toData!, 'pelago-org.sqlite'))
  insertRow(db, 'pelago_delegations', {
    delegation_id: 'after',
    status: 'in_progress',
    shared_files_json: JSON.stringify([{ path: join(lin, 'new.md') }])
  })
  db.close()
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  _resetSecretStoreForTests()
})

function expectNewestInOldFolders(): void {
  const lin = join(company.fromHome, 'bots', 'lin')
  expect(readFileSync(join(lin, 'MEMORY.md'), 'utf8')).toContain(`- New plan: ${lin}/new.md`)
  expect(readFileSync(join(lin, 'new.md'), 'utf8')).toBe('made after the move')
  expect(readdirSync(lin)).toContain('.orca')
  expect(readdirSync(lin)).not.toContain('.pelago')
  const org = new Database(join(company.fromData!, 'pelago-org.sqlite'), { readonly: true })
  expect(
    org
      .prepare("SELECT shared_files_json FROM pelago_delegations WHERE delegation_id = 'after'")
      .get()?.shared_files_json
  ).toBe(JSON.stringify([{ path: join(lin, 'new.md') }]))
  org.close()
  const profile = openWritableProfileStateDatabase(
    join(company.fromData!, 'profile-state.db'),
    'default'
  )
  expect(readProfileStateParsedSnapshot(profile.db).state).toMatchObject({
    projectGroups: [{ parentPath: join(company.fromHome, 'bots') }],
    folderWorkspaces: [{ folderPath: lin }]
  })
  profile.db.close()
  keepToolKeysIn(join(company.fromHome, 'bot-tool-credentials'))
  const key = readBotToolCredential(lin, 'one')
  keepToolKeysIn(null)
  expect(key?.headers.Authorization).toBe(secretOf('lin'))
}

const named = (folder: string, word: string): string[] =>
  readdirSync(join(folder, '..'))
    .map((name) => join(folder, '..', name))
    .filter((path) => path.startsWith(`${folder}.${word}-`))

it('brings the newest data back and keeps both other states', async () => {
  expect(places().pair).toBe('new')
  const outcome = await visitWayBack(deps(dataMovePlanFor(parents(), 'old')))
  expectNewestInOldFolders()
  expect(outcome.keptFolders).toHaveLength(4)
  for (const folder of [company.fromHome, company.fromData!, company.toHome, company.toData!]) {
    expect(named(folder, 'before')).toHaveLength(1)
  }
  // The day of the move is still there, byte for byte.
  const kept = exactTree([
    named(company.fromHome, 'before')[0],
    named(company.fromData!, 'before')[0]
  ])
  expect(Object.values(kept)).toEqual(Object.values(original))
  expect(places()).toMatchObject({ pair: 'old', reason: 'old-data' })
  // And forward again, with everything.
  expect(await standingOfDataMove(dataMovePlan(company))).toBe('move')
  expect((await visitDataMove(deps(dataMovePlan(company)))).kind).toBe('moved')
  expect(readFileSync(join(company.toHome, 'bots', 'lin', 'new.md'), 'utf8')).toBe(
    'made after the move'
  )
})

it('a way back that stops between any two renames is ended by the next start', async () => {
  const plan = dataMovePlanFor(parents(), 'old')
  const home = join(root, 'home me')
  const before = join(root, 'before')
  cpSync(home, before, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true })
  await visitWayBack(deps(plan))
  const wanted = movedTree([company.fromHome, company.fromData])
  const record = JSON.parse(
    readFileSync(join(named(company.toData!, 'before')[0], 'data-move', 'back.json'), 'utf8')
  ) as { renames: { from: string; to: string }[] }
  expect(record.renames).toHaveLength(6)
  for (let done = 0; done < record.renames.length; done++) {
    rmSync(home, { recursive: true })
    cpSync(before, home, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true })
    await expect(
      visitWayBack({
        ...deps(plan),
        reached: async (point) => {
          if (point === 'back-planned') {
            throw new Error('the power is gone')
          }
        }
      })
    ).rejects.toThrow()
    for (const { from, to } of record.renames.slice(0, done)) {
      renameSync(from, to)
    }
    expect(finishInterruptedWayBack(parents())).toBe(true)
    expect(movedTree([company.fromHome, company.fromData]), `${done} renames`).toEqual(wanted)
    expect(places()).toMatchObject({ pair: 'old', reason: 'old-data' })
    expect(finishInterruptedWayBack(parents())).toBe(false)
  }
}, 60_000)

it('works when the owner has thrown the old folders away', async () => {
  rmSync(company.fromHome, { recursive: true })
  rmSync(company.fromData!, { recursive: true })
  const outcome = await visitWayBack(deps(dataMovePlanFor(parents(), 'old')))
  expect(outcome.keptFolders).toHaveLength(2)
  expectNewestInOldFolders()
})

it('a copy that is not good changes nothing', async () => {
  const before = exactTree([company.fromHome, company.fromData])
  await expect(
    visitWayBack({
      ...deps(dataMovePlanFor(parents(), 'old')),
      openOneKey: async () => 'does-not-open'
    })
  ).rejects.toMatchObject({ reason: 'failed' })
  expect(exactTree([company.fromHome, company.fromData])).toEqual(before)
  expect(places().pair).toBe('new')
})

it('the wish is kept in the new data folder and can be taken back', () => {
  expect(isWayBackRequested(company.toData!)).toBe(false)
  requestWayBack(company.toData!)
  expect(isWayBackRequested(company.toData!)).toBe(true)
  forgetWayBack(company.toData!)
  expect(isWayBackRequested(company.toData!)).toBe(false)
  expect(existsSync(join(company.toData!, 'data-move', 'report.json'))).toBe(true)
})
