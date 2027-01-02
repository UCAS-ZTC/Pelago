// The rehearsal on two folders: the split company is one an installed Pelago could have made, and the
// mover takes it over like any other.
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { openWritableProfileStateDatabase } from '../persistence/profile-state/database/profile-state-database'
import { readProfileStateParsedSnapshot } from '../persistence/profile-state/documents/profile-state-documents'
import { buildCompany, sealingStore } from './data-move-company.test-fixture'
import { quietControl } from './data-move-control'
import { realDataMoveDisk } from './data-move-disk'
import { noKeys } from './data-move-keys'
import { dataMovePlan } from './data-move-plan'
import { visitDataMove } from './data-move-session'
import { splitCompany } from './data-move-split'
import { exactTree } from './data-move-tree.test-fixture'

let root = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pelago-split-'))
  setSecretStore(sealingStore())
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  _resetSecretStoreForTests()
})

const stateIn = (data: string) => {
  const profile = openWritableProfileStateDatabase(join(data, 'profile-state.db'), 'default')
  const { state } = readProfileStateParsedSnapshot(profile.db)
  profile.db.close()
  return state
}

it('splits a copy, and the mover takes the two folders over', async () => {
  const company = await buildCompany(root, 'one')
  const before = exactTree([company.fromHome])
  const home = join(root, 'rehearsal')
  const two = { home: join(home, '.orca'), data: join(home, 'AppData', 'Roaming', 'Orca') }
  await splitCompany({
    from: company.fromHome,
    named: company.fromHome,
    toHome: two.home,
    toData: two.data
  })
  expect(exactTree([company.fromHome])).toEqual(before)
  expect(readdirSync(two.home).sort()).toEqual([
    'bot-tool-credentials',
    'bots',
    'keybindings.json',
    'pelago-credential-vault.enc'
  ])
  expect(readdirSync(two.data)).toEqual(
    expect.arrayContaining(['Local State', 'pelago-org.sqlite', 'codex-accounts', 'mcp-servers'])
  )
  expect(stateIn(two.data)).toMatchObject({
    projectGroups: [{ parentPath: join(two.home, 'bots') }],
    settings: {
      codexManagedAccounts: [{ managedHomePath: join(two.data, 'codex-accounts', 'a1', 'home') }]
    }
  })
  const to = { home: join(home, '.pelago'), data: join(home, 'AppData', 'Roaming', 'Pelago') }
  const outcome = await visitDataMove({
    plan: dataMovePlan({
      fromHome: two.home,
      fromData: two.data,
      toHome: to.home,
      toData: to.data
    }),
    disk: realDataMoveDisk,
    keys: noKeys,
    volumes: async () => 'ok',
    control: quietControl,
    now: () => new Date(),
    openOneKey: async () => 'nothing-sealed'
  })
  expect(outcome.kind).toBe('moved')
  expect(stateIn(to.data)).toMatchObject({
    projectGroups: [{ parentPath: join(to.home, 'bots') }],
    settings: {
      codexManagedAccounts: [{ managedHomePath: join(to.data, 'codex-accounts', 'a1', 'home') }]
    }
  })
  expect(readFileSync(join(to.home, 'bots', 'lin', 'SOUL.md'), 'utf8')).toContain(
    join(to.home, 'bots', 'lin')
  )
  await expect(
    splitCompany({
      from: company.fromHome,
      named: company.fromHome,
      toHome: two.home,
      toData: two.data
    })
  ).rejects.toMatchObject({ reason: 'target-exists' })
  expect(existsSync(join(two.data, 'data-move'))).toBe(false)
})
