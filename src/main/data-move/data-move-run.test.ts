// The whole move on real folders: nothing of the old pair changes, and the new one holds the company.
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parsePelagoHomeMark } from '../../shared/app-lifecycle/pelago-data-places'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import {
  readBotToolCredential,
  useBotToolCredentialsRoot as keepToolKeysIn
} from '../bots/bot-tool-credentials'
import { openWritableProfileStateDatabase } from '../persistence/profile-state/database/profile-state-database'
import { readProfileStateParsedSnapshot } from '../persistence/profile-state/documents/profile-state-documents'
import Database from '../sqlite/sync-database'
import {
  buildCompany,
  put,
  sealingStore,
  secretOf,
  type TestCompany
} from './data-move-company.test-fixture'
import { databaseText, exactTree } from './data-move-tree.test-fixture'
import { quietControl } from './data-move-control'
import { realDataMoveDisk } from './data-move-disk'
import { checkFirstStart } from './data-move-first-start'
import { keysOfThisProcess } from './data-move-keys'
import { companyDatabaseFor } from './data-move-database-table'
import { dataMovePlan, type DataMovePlan } from './data-move-plan'
import { runDataMove, type DataMoveDeps } from './data-move-run'
import { confirmMove } from './data-move-switch'

let root = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pelago-move-'))
  setSecretStore(sealingStore())
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  _resetSecretStoreForTests()
})

const depsFor = (plan: DataMovePlan, over: Partial<DataMoveDeps> = {}): DataMoveDeps => ({
  plan,
  disk: realDataMoveDisk,
  keys: keysOfThisProcess,
  volumes: async () => 'ok',
  control: quietControl,
  now: () => new Date('2027-01-02T10:00:00Z'),
  ...over
})
const newData = (company: TestCompany): string => company.toData ?? company.toHome
const textOf = (...parts: string[]): string => readFileSync(join(...parts), 'utf8')

describe.each(['two', 'one'] as const)('a company in %s folder layout', (layout) => {
  it('is copied, led to the new folders and switched, and the old folders stay as they were', async () => {
    const company = await buildCompany(root, layout)
    const before = exactTree([company.fromHome, company.fromData])
    const plan = dataMovePlan(company)
    const report = await runDataMove(depsFor(plan))
    expect(exactTree([company.fromHome, company.fromData])).toEqual(before)

    const lin = join(company.toHome, 'bots', 'lin')
    expect(textOf(lin, 'SOUL.md')).toBe(`I am Lin. My folder is ${lin}.\n`)
    expect(textOf(lin, 'MEMORY.md')).toContain('~/.pelago/bots/_shared/plan.md')
    expect(textOf(lin, 'memory', 'sales.md')).toContain(join(company.toHome, 'bots', '_shared'))
    expect(JSON.parse(textOf(lin, '.pelago', 'bot-tools.json'))).toEqual({ tools: [{ cwd: lin }] })
    expect(readdirSync(lin)).not.toContain('.orca')
    // Work of an employee is never changed, whatever it is called.
    expect(textOf(lin, 'report.py')).toContain(company.fromHome)
    expect(readdirSync(lin)).toEqual(
      expect.arrayContaining(['uv.lock', 'logs', 'own.db', 'own.db-wal'])
    )
    expect(statSync(join(lin, 'work', 'picture.bin')).ino).toBe(
      statSync(join(lin, 'work', 'same picture.bin')).ino
    )
    expect(readlinkSync(join(lin, '.claude', 'skills', 'report')).replace(/\/$/, '')).toBe(
      join(company.toHome, 'bots', '_shared', 'skills', 'report')
    )
    expect(textOf(lin, 'colleague', 'SOUL.md')).toBe('I am Wang.\n')
    expect(textOf(company.toHome, 'bots', '_shared', 'model-policy.json')).toBe(
      '{"tiers":[1234567890123456789]}'
    )

    const data = newData(company)
    expect(readdirSync(data)).toEqual(expect.arrayContaining(['Local State', 'Partitions']))
    for (const left of ['Cache', 'logs', 'orcad.lock']) {
      expect(readdirSync(data)).not.toContain(left)
    }
    expect(report.leftOut.map((place) => place.path)).toEqual(
      expect.arrayContaining(['Cache', 'logs', 'Partitions/mail/Code Cache'])
    )
    // The accepted export keeps its bytes: the database remembers its hash.
    expect(textOf(data, 'orca-data.json')).toContain(JSON.stringify(company.fromHome).slice(1, -1))

    const profile = openWritableProfileStateDatabase(join(data, 'profile-state.db'), 'default')
    const { state } = readProfileStateParsedSnapshot(profile.db)
    profile.db.close()
    expect(state).toMatchObject({
      projectGroups: [{ parentPath: join(company.toHome, 'bots') }],
      folderWorkspaces: [{ folderPath: lin }],
      worktreeMeta: { [`repo::${join(lin, 'project')}`]: { note: '第一' } },
      settings: {
        codexManagedAccounts: [{ managedHomePath: join(data, 'codex-accounts', 'a1', 'home') }]
      },
      automations: [{ prompt: `read ${lin}/plan.md` }],
      automationRuns: [{ output: `done in ${join(company.fromHome, 'bots', 'lin')}` }]
    })
  })

  it('brings the last writes that were only in the -wal file, and leaves messages as they were said', async () => {
    const company = await buildCompany(root, layout)
    await runDataMove(depsFor(dataMovePlan(company)))
    const data = newData(company)
    const oldLin = join(company.fromHome, 'bots', 'lin')
    const chats = new Database(join(data, 'agent-session-domain.db'), { readonly: true })
    expect(chats.prepare('SELECT changes_json FROM journal_events').get()?.changes_json).toContain(
      oldLin
    )
    expect(
      chats.prepare('SELECT record_json FROM agent_session_records').get()?.record_json
    ).toContain(join(company.toHome, 'bots', 'lin'))
    chats.close()
    const org = new Database(join(data, 'pelago-org.sqlite'), { readonly: true })
    const files = Object.fromEntries(
      org
        .prepare('SELECT delegation_id, shared_files_json FROM pelago_delegations')
        .all()
        .map((row) => [row.delegation_id, String(row.shared_files_json)])
    )
    org.close()
    expect(files.open).toContain(join(company.toHome, 'bots', 'lin', 'plan.md'))
    expect(files.finished).toContain(join(oldLin, 'plan.md'))
    const employees = new Database(join(company.toHome, 'bots', 'lin', 'own.db'))
    expect(employees.prepare('SELECT count(*) AS rows FROM notes').get()?.rows).toBe(1)
    employees.close()
    expect(
      databaseText(join(data, 'codex-accounts', 'a1', 'home', 'state_5.sqlite'))
    ).not.toContain(`${company.data}/`)
  })

  it('seals the keys of tools for the new folders; the old ones still open in the old place', async () => {
    const company = await buildCompany(root, layout)
    const report = await runDataMove(depsFor(dataMovePlan(company)))
    expect(report.texts.toolKeys).toMatchObject({ files: 2, sealed: 2, unopened: 0, unassigned: 0 })
    const valueIn = (home: string, folder: string) => {
      keepToolKeysIn(join(home, 'bot-tool-credentials'))
      try {
        return readBotToolCredential(folder, 'one')?.headers.Authorization
      } finally {
        keepToolKeysIn(null)
      }
    }
    expect(valueIn(company.toHome, join(company.toHome, 'bots', 'lin'))).toBe(secretOf('lin'))
    expect(valueIn(company.toHome, join(newData(company), 'mcp-servers'))).toBe(secretOf('lin'))
    expect(valueIn(company.fromHome, join(company.fromHome, 'bots', 'lin'))).toBe(secretOf('lin'))
    expect(JSON.stringify(report)).not.toContain(secretOf('lin'))
  })

  it('a history that Codex also keeps stays one file in both places', async () => {
    const company = await buildCompany(root, layout)
    await runDataMove(depsFor(dataMovePlan(company)))
    const history = join('codex-accounts', 'a1', 'home', 'sessions', '2026', 'rollout-1.jsonl')
    writeFileSync(join(company.outside, 'sessions', '2026', 'rollout-1.jsonl'), '{"turn":2}\n', {
      flag: 'a'
    })
    expect(textOf(newData(company), history)).toBe('{"turn":1}\n{"turn":2}\n')
  })

  it('is confirmed only when the first start finds everybody and every row', async () => {
    const company = await buildCompany(root, layout)
    const plan = dataMovePlan(company)
    await runDataMove(depsFor(plan))
    const mark = () => parsePelagoHomeMark(textOf(newData(company), 'pelago-home.json'))
    expect(mark()).toMatchObject({ origin: 'moved', state: 'switched' })
    const opened = async () => 'opened' as const
    expect(await checkFirstStart(plan, opened)).toEqual({ good: true })
    expect(await checkFirstStart(plan, async () => 'does-not-open')).toMatchObject({ good: false })
    await confirmMove(plan)
    expect(mark()).toMatchObject({ state: 'confirmed' })

    const path = join(newData(company), 'pelago-org.sqlite')
    const finished = statSync(path)
    const db = new Database(path)
    db.exec("DELETE FROM pelago_delegations WHERE delegation_id = 'open'")
    db.close()
    // Work after the switch, for example of a start in the background, is no fault of the copy.
    expect(await checkFirstStart(plan, opened)).toEqual({ good: true })
    utimesSync(path, finished.atimeMs / 1000, finished.mtimeMs / 1000)
    expect(await checkFirstStart(plan, opened)).toMatchObject({ fault: 'database-differs' })
    rmSync(join(company.toHome, 'bots', 'wang'), { recursive: true })
    expect(await checkFirstStart(plan, opened)).toMatchObject({
      fault: 'employee-missing',
      detail: 'wang'
    })
    writeFileSync(path, 'no longer a database')
    rmSync(join(company.toHome, 'bots', 'lin'), { recursive: true })
    expect(await checkFirstStart(plan, opened)).toMatchObject({ good: false })
  })
})

it('a search of the new databases for the old folders finds them only in history', async () => {
  const company = await buildCompany(root, 'two')
  const report = await runDataMove(depsFor(dataMovePlan(company)))
  expect(report.remarks.unknownTables).toEqual([])
  let history = 0
  for (const moved of report.databases) {
    const database = companyDatabaseFor(moved.path.slice(moved.path.lastIndexOf('/') + 1))!
    const path = join(moved.root === 0 ? company.toHome : newData(company), moved.path)
    const db = new Database(path, { readonly: true })
    for (const table of Object.keys(moved.rows)) {
      const text = JSON.stringify(db.prepare(`SELECT * FROM "${table}"`).all())
      const namesOld =
        text.includes(`${company.fromHome}/`) || text.includes(`${company.fromData}/`)
      const treatment = database.tables[table]
      const isHistory = treatment.way === 'history' || (treatment.way === 'must' && treatment.where)
      history += namesOld ? 1 : 0
      expect({ table, namesOld: namesOld && !isHistory }).toEqual({ table, namesOld: false })
    }
    db.close()
  }
  expect(history).toBeGreaterThan(2)
})

it('a database that was damaged before travels as it is and is named', async () => {
  const company = await buildCompany(root, 'two')
  const damaged = put(
    join(company.data, 'bot-cards.sqlite'),
    Buffer.concat([Buffer.from('SQLite format 3\0', 'latin1'), Buffer.alloc(5000, 7)])
  )
  const report = await runDataMove(depsFor(dataMovePlan(company)))
  expect(report.remarks.damagedDatabases).toEqual(['bot-cards.sqlite'])
  expect(readFileSync(join(newData(company), 'bot-cards.sqlite'))).toEqual(readFileSync(damaged))
})
