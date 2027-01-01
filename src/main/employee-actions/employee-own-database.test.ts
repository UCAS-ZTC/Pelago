// An employee's own database is its work like any other file: it can look at it, hand it in and clear it away. The
// databases of browsers, vaults and Pelago itself stay closed, whatever folder they lie in.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { enrichDelegationReportResult } from '../bots/pelago-org/pelago-delegation-report-enrichment'
import { isOrdinaryDatabaseFile } from '../pelago-direct/pelago-direct-database-names'
import { isProtectedPlace } from '../pelago-direct/pelago-direct-plain-read'
import { execDirectListFiles } from '../pelago-direct/pelago-direct-search-tools'
import { COMPANY_ENGINES, type CompanyBench, createCompanyBench } from './employee-company.test-fixture'

let turnFor: 'owner' | 'someone_else' = 'owner'
vi.mock('../bots/bot-turn-for', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  botTurnFor: async () => turnFor
}))

/** Names under which others keep sign-ins, keys or private records. */
const CLOSED = [
  'Cookies.sqlite', 'cookies.sqlite', 'key4.db', 'key3.db', 'cert9.db', 'signons.sqlite', 'places.sqlite', 'permissions.sqlite', 'formhistory.sqlite',
  'webappsstore.sqlite', 'logins.db', 'my-login-data.db', 'passwords.db', 'old-passwords.db', 'vault.db', 'team-vault.sqlite3', 'credentials.db',
  'aws-credentials.db', 'auth.db', 'tokens.db', 'api-token.sqlite', 'secrets.db', 'login.keychain.db', 'wallet.db', 'pelago-org.sqlite', 'orca.db',
  'agent-session-domain.db', 'bot-tool-credentials.db', 'model-fabric-vault.db', '.hidden.db', '.ssh/a.db', 'sub/.git/a.db', '.env.db', 'rt.db-wal', 'id_rsa.db'
]

let bench: CompanyBench
let home: string
beforeAll(async () => {
  bench = await createCompanyBench()
  home = bench.homes.alice
})
afterAll(() => bench.dispose())
beforeEach(() => {
  bench.sheets.length = 0
  bench.nextTurn()
  bench.setAnswer('rejected')
  writeFileSync(join(home, 'rt.db'), 'SQLite format 3\0rows')
  writeFileSync(join(home, 'rt-note.txt'), 'note')
})

const report = (path: string, who = 'alice') =>
  enrichDelegationReportResult({
    runtime: bench.runtime,
    callerBot: { id: who, name: who, folder: who, agent: 'pelago-direct', paused: false } as never,
    verifiedSessionId: `chat-${who}`,
    deliverablePaths: [path]
  })

it('knows an ordinary database by its name, and every other one', () => {
  for (const name of ['rt.db', 'orders.sqlite', 'data/shop 2026.sqlite3', '\u8ba2\u5355.db', 'monkey.db']) {
    expect([name, isOrdinaryDatabaseFile(name)]).toEqual([name, true])
  }
  for (const name of CLOSED) {
    expect([name, isOrdinaryDatabaseFile(name)]).toEqual([name, false])
    const scope = { launchDirectory: home, actsForOwner: true, writableAllowedDirs: [bench.shared] }
    expect([name, isProtectedPlace(join(home, name), scope)]).toEqual([name, true])
    expect([name, isProtectedPlace(join(bench.shared, name), scope)]).toEqual([name, true])
  }
  // Somebody else's place stays closed whatever the name is.
  const scope = { launchDirectory: home, actsForOwner: true, writableAllowedDirs: [bench.shared] }
  expect(isProtectedPlace(join(bench.homes.bob, 'rt.db'), scope)).toBe(true)
  expect(isProtectedPlace('/home/me/.config/app/rt.db', scope)).toBe(true)
  expect(isProtectedPlace(join(home, 'rt.db'), { ...scope, actsForOwner: false })).toBe(true)
})

it('can be handed in, its own or a shared one, and no other', async () => {
  writeFileSync(join(bench.shared, 'shop.db'), 'x')
  for (const path of [join(home, 'rt.db'), 'rt.db', join(bench.shared, 'shop.db')]) {
    expect(await report(path)).toMatchObject({ deliverablePaths: [expect.stringMatching(/\.db$/)] })
  }
  writeFileSync(join(home, 'passwords.db'), 'x')
  writeFileSync(join(bench.shared, 'key4.db'), 'x')
  writeFileSync(join(bench.homes.bob, 'rt.db'), 'x')
  for (const path of ['passwords.db', join(bench.shared, 'key4.db'), join(bench.homes.bob, 'rt.db')]) {
    await expect(report(path)).rejects.toThrow()
  }
  turnFor = 'someone_else'
  await expect(report('rt.db')).rejects.toThrow(/external/)
  turnFor = 'owner'
})

it('is listed in its own and in the shared folder', async () => {
  writeFileSync(join(bench.shared, 'shop.db'), 'x')
  writeFileSync(join(home, 'passwords.db'), 'x')
  const list = (path: string) =>
    execDirectListFiles({ path }, {
      launchDirectory: home, actsForOwner: true, writableAllowedDirs: [bench.shared], readonlyAllowedDirs: [], forceLocal: true
    } as never).then(({ text }) => text)
  expect(await list('.')).toContain('rt.db')
  expect(await list('.')).not.toContain('passwords.db')
  expect(await list(bench.shared)).toContain('shop.db')
})

describe.each(COMPANY_ENGINES)('on %s', (engine) => {
  it('a look that names it is no reach for passwords', async () => {
    const { ran, text } = await bench.run(engine, 'which ls; ls -l rt-note.txt rt.db')
    expect([ran, text]).toEqual([true, expect.stringContaining('rt.db')])
    expect(bench.sheets).toEqual([])
  })

  it('can be put into the shared folder, and cleared away with an undo', async () => {
    const name = `rt-${engine.replace(' ', '')}`
    const target = join(bench.shared, `${name}.db`)
    expect(await bench.run(engine, `cp rt.db "${target}"`)).toEqual({ ran: true, text: expect.any(String) })
    expect(readFileSync(target, 'utf8')).toContain('rows')
    mkdirSync(join(home, 'old'), { recursive: true })
    writeFileSync(join(home, 'old', `${name}.db`), 'x')
    expect((await bench.run(engine, 'rm -r old')).ran).toBe(true)
    expect(existsSync(join(home, 'old'))).toBe(false)
    await expect.poll(async () => (await bench.store.listFileAudits(10, join('old', name))).some(({ rolledBackAt }) => rolledBackAt === null)).toBe(true)
    expect((await bench.tool(engine, 'undo_file_change', { path: 'old' })).ran).toBe(true)
    expect(readFileSync(join(home, 'old', `${name}.db`), 'utf8')).toBe('x')
    expect(bench.sheets).toEqual([])
  })

  it.each([
    'cat key4.db', 'cp cookies.sqlite notes.txt', 'cat ../bob/rt.db', 'cp ../bob/rt.db mine.db', 'ls -l passwords.db vault.db', 'cat ~/.mozilla/key4.db',
    'mv vault.db shop.db', 'cp passwords.db "SHARED/shop.db"', 'head -c 9 key4.db', 'cp key4.db rt.db', 'sqlite3 passwords.db .dump', 'sqlite3 ../bob/rt.db .dump',
    'cat "HOME/../bob/rt.db"', 'cat rt.db key4.db', 'ls; cat vault.db', 'cat < key4.db', 'strings cookies.sqlite', 'od -c vault.db', 'rm -r vault.db', 'base64 passwords.db',
    'cp ../../pelago-org.sqlite x.db', 'cat HOME/../../pelago-org.sqlite'
  ])(
    'stays closed: %s',
    async (written) => {
      const command = written.replaceAll('HOME', home).replaceAll('SHARED', bench.shared)
      for (const name of ['key4.db', 'cookies.sqlite', 'passwords.db', 'vault.db']) {
        writeFileSync(join(home, name), 'private')
      }
      writeFileSync(join(bench.homes.bob, 'rt.db'), 'his')
      const { ran, text } = await bench.run(engine, command)
      expect(ran).toBe(false)
      expect(text).not.toContain('private')
    }
  )
})
