// The table of places at work: what must lead to the new folder does, what is history stays as written.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createProfileStateTablesSql } from '../persistence/profile-state/database/profile-state-database-schema'
import { hashProfileStatePayload } from '../persistence/profile-state/documents/profile-state-document-validation'
import Database from '../sqlite/sync-database'
import { COMPANY_DATABASES, companyDatabaseFor } from './data-move-database-table'
import { dataMovePathMap } from './data-move-path-map'
import { dataMovePlan } from './data-move-plan'
import { rewriteDatabase } from './data-move-rewrite-database'

const OLD = '/home/mei/.orca/bots/lin'
const NEW = '/home/mei/.pelago/bots/lin'
const paths = dataMovePathMap(
  dataMovePlan({
    fromHome: '/home/mei/.orca',
    fromData: '/home/mei/AppData/Roaming/Orca',
    toHome: '/home/mei/.pelago',
    toData: '/home/mei/AppData/Roaming/Pelago'
  })
)
let folder = ''
let db: Database.Database
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'pelago-rewrite-'))
  db = new Database(join(folder, 'x.db'))
})
afterEach(() => {
  db.close()
  rmSync(folder, { recursive: true, force: true })
})

it.each(
  COMPANY_DATABASES.filter(({ name }) => name !== 'profile-state').map(
    (database) => [database.name, database] as const
  )
)('%s', (_name, database) => {
  const tables = Object.entries(database.tables)
  for (const [table, treatment] of tables) {
    const columns = treatment.way === 'must' ? treatment.columns : ['body']
    const [condition] = treatment.way === 'must' ? (treatment.where?.split(' ') ?? []) : []
    const extra = condition && !columns.includes(condition) ? [condition] : []
    db.exec(
      `CREATE TABLE ${table} (${[...columns, ...extra].map((name) => `"${name}" TEXT`).join(', ')})`
    )
    const fits = condition === 'kind' ? 'file' : condition === 'status' ? 'in_progress' : null
    const row = [...columns.map((name) => `{"${name}":"${OLD}"}`), ...extra.map(() => fits)]
    db.prepare(`INSERT INTO ${table} VALUES (${row.map(() => '?').join(', ')})`).run(...row)
    if (extra.length > 0) {
      const other = [
        ...columns.map(() => OLD),
        ...extra.map(() => (fits === 'file' ? 'url' : fits ? 'accepted' : '5'))
      ]
      db.prepare(`INSERT INTO ${table} VALUES (${other.map(() => '?').join(', ')})`).run(...other)
    }
  }
  expect(rewriteDatabase(db, database, paths).unknownTables).toEqual([])
  for (const [table, treatment] of tables) {
    const rows = db.prepare(`SELECT * FROM ${table}`).all()
    const open = JSON.stringify(rows[0])
    expect(open.includes(treatment.way === 'must' ? NEW : OLD), table).toBe(true)
    expect(open.includes(treatment.way === 'must' ? OLD : NEW), table).toBe(false)
    if (rows[1]) {
      expect(JSON.stringify(rows[1]), table).toContain(OLD)
    }
  }
})

const company = () => companyDatabaseFor('pelago-org.sqlite')!

it('a database from before a column existed is rewritten without the condition', () => {
  db.exec('CREATE TABLE pelago_delegations (delegation_id TEXT, shared_files_json TEXT)')
  db.prepare('INSERT INTO pelago_delegations VALUES (?, ?)').run('a', OLD)
  expect(rewriteDatabase(db, company(), paths).changedRows).toBe(1)
})

it('a table without row numbers, and a new path that is there already', () => {
  db.exec('CREATE TABLE rows (key TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID')
  for (const [key, value] of [
    [OLD, 'old'],
    [NEW, 'new'],
    [`${OLD}/a`, 'a']
  ]) {
    db.prepare('INSERT INTO rows VALUES (?, ?)').run(key, value)
  }
  expect(rewriteDatabase(db, companyDatabaseFor('last-status.db')!, paths)).toMatchObject({
    changedRows: 1,
    keptRows: 1
  })
  expect(
    db
      .prepare('SELECT key FROM rows ORDER BY key')
      .all()
      .map((row) => row.key)
  ).toEqual([OLD, NEW, `${NEW}/a`])
})

it('names a table nobody decided about and leaves it alone', () => {
  db.exec('CREATE TABLE brand_new (path TEXT)')
  db.prepare('INSERT INTO brand_new VALUES (?)').run(OLD)
  expect(rewriteDatabase(db, company(), paths).unknownTables).toEqual(['brand_new'])
  expect(db.prepare('SELECT path FROM brand_new').get()?.path).toBe(OLD)
})

it('a profile of an older version keeps its version and gets new hashes', () => {
  db.exec(createProfileStateTablesSql())
  db.pragma('user_version = 2')
  const payload = JSON.stringify([{ folderPath: OLD }])
  db.prepare('INSERT INTO profile_state_documents VALUES (?, ?, 1, 1, 1, ?)').run(
    'folderWorkspaces',
    payload,
    hashProfileStatePayload(payload)
  )
  expect(rewriteDatabase(db, companyDatabaseFor('profile-state.db')!, paths).changedRows).toBe(1)
  const row = db.prepare('SELECT payload, content_hash FROM profile_state_documents').get()
  expect(row?.payload).toContain(NEW)
  expect(row?.content_hash).toBe(hashProfileStatePayload(String(row?.payload)))
  expect(db.pragma('user_version', { simple: true })).toBe(2)
})
