// After a move the state of the company breaks, and the product's own recovery runs: whatever it reads
// must lead to the new folders. Without that, one broken file would bring every employee back to the
// backup.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { salvageLineHash } from '../bots/bot-memory-salvage'
import {
  getProfileStateExports,
  rollbackProfileState
} from '../persistence/profile-state/recovery/profile-state-recovery-command'
import { acquireProfileStateMaintenance } from '../persistence/profile-state/access/profile-state-access'
import { writeProfileStateBackup } from '../persistence/profile-state/backup/profile-state-backup-job'
import {
  createProfileStateDatabaseBackupId,
  profileStateDatabaseBackupPath
} from '../persistence/profile-state/backup/profile-state-backup-path'
import { ensureProfileStateAuthorityMarker } from '../persistence/profile-state/database/profile-state-authority-marker'
import { openWritableProfileStateDatabase } from '../persistence/profile-state/database/profile-state-database'
import { hashProfileStatePayload } from '../persistence/profile-state/documents/profile-state-document-validation'
import {
  importProfileStateJson,
  profileStateJsonMatchesAcceptance,
  readProfileStateParsedSnapshot
} from '../persistence/profile-state/documents/profile-state-documents'
import { writeProfileStateAuthorityJsonExport } from '../persistence/profile-state/legacy-json/profile-state-authority-exports'
import { writeVersionedProfileStateExport } from '../persistence/profile-state/legacy-json/profile-state-versioned-export'
import Database from '../sqlite/sync-database'
import { buildCompany, put, sealingStore, type TestCompany } from './data-move-company.test-fixture'
import { quietControl } from './data-move-control'
import { realDataMoveDisk } from './data-move-disk'
import { noKeys } from './data-move-keys'
import { dataMovePlan } from './data-move-plan'
import { visitDataMove } from './data-move-session'

let root = ''
let company: TestCompany
const folderOf = (data: string) => join(data, 'profiles', 'default')
const stateOf = (home: string) => ({
  projectGroups: [{ id: 'g', name: 'Bots', parentPath: join(home, 'bots') }],
  folderWorkspaces: [{ id: 'w1', folderPath: join(home, 'bots', 'lin') }]
})

const move = () =>
  visitDataMove({
    plan: dataMovePlan(company),
    disk: realDataMoveDisk,
    keys: noKeys,
    volumes: async () => 'ok',
    control: quietControl,
    now: () => new Date(),
    openOneKey: async () => 'nothing-sealed'
  })

/** A profile with everything Pelago keeps for a bad day: the accepted file, an export, two backups. */
async function profileWithSpares(data: string, home: string): Promise<void> {
  const folder = folderOf(data)
  mkdirSync(folder, { recursive: true })
  const database = join(folder, 'profile-state.db')
  const file = join(folder, 'orca-data.json')
  const json = `${JSON.stringify(stateOf(home), null, 2)}\n`
  put(file, json)
  put(`${file}.bak.0`, json)
  const index = JSON.stringify({
    schemaVersion: 1,
    activeProfileId: 'default',
    profiles: [{ id: 'default', name: 'Default' }]
  })
  put(join(data, 'orca-profile-index.json'), index)
  put(join(data, 'orca-profile-index.json.bak'), index)
  const opened = openWritableProfileStateDatabase(database, 'default')
  importProfileStateJson(opened.db, json, { acceptedLegacyJsonHash: hashProfileStatePayload(json) })
  ensureProfileStateAuthorityMarker(database)
  writeVersionedProfileStateExport(file, (target) =>
    writeProfileStateAuthorityJsonExport(opened.db, target)
  )
  opened.db.close()
  for (const at of [1_798_000_000_000, 1_798_000_600_000]) {
    const targetPath = profileStateDatabaseBackupPath(
      database,
      createProfileStateDatabaseBackupId(at)
    )
    await writeProfileStateBackup({ databasePath: database, profileId: 'default', targetPath })
  }
}

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'pelago-recovery-'))
  setSecretStore(sealingStore())
  company = await buildCompany(root, 'two')
  await profileWithSpares(company.data, company.fromHome)
})
afterEach(() => {
  rmSync(root, { recursive: true, force: true })
  _resetSecretStoreForTests()
})

const database = () => join(folderOf(company.toData!), 'profile-state.db')
const stateNow = () => {
  const { db } = openWritableProfileStateDatabase(database(), 'default')
  const { state } = readProfileStateParsedSnapshot(db)
  db.close()
  return state
}
function recover(selector: Parameters<typeof rollbackProfileState>[1]) {
  const maintenance = acquireProfileStateMaintenance(company.toData!)
  try {
    return rollbackProfileState(company.toData!, selector, maintenance)
  } finally {
    maintenance.release()
  }
}

describe('the state of the company breaks after the move', () => {
  it('each backup brings the employees back in the new folder', async () => {
    await move()
    const { backups } = getProfileStateExports(company.toData!)
    expect(backups).toHaveLength(2)
    for (const { id } of backups) {
      writeFileSync(database(), 'broken')
      expect(recover({ kind: 'sqlite', backupId: id }).storage).toBe('sqlite')
      expect(stateNow()).toEqual(stateOf(company.toHome))
    }
  })

  it('one broken document is taken out of a backup', async () => {
    await move()
    const db = new Database(database())
    db.exec("UPDATE profile_state_documents SET payload = '[' WHERE domain = 'folderWorkspaces'")
    db.exec(
      "UPDATE profile_state_document_parts SET payload = '[' WHERE domain = 'folderWorkspaces'"
    )
    db.close()
    const repaired = recover({ kind: 'repair' })
    expect(repaired.repairedSections?.map(({ domain }) => domain)).toEqual(['folderWorkspaces'])
    expect(stateNow()).toEqual(stateOf(company.toHome))
  })

  it('the older file is still the one the database accepts, and it and its export can be restored', async () => {
    await move()
    const file = join(folderOf(company.toData!), 'orca-data.json')
    const { db } = openWritableProfileStateDatabase(database(), 'default')
    expect(profileStateJsonMatchesAcceptance(db, readFileSync(file, 'utf8'))).toBe(true)
    db.close()
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(stateOf(company.toHome))
    expect(JSON.parse(readFileSync(`${file}.bak.0`, 'utf8'))).toEqual(stateOf(company.toHome))
    writeFileSync(database(), 'broken')
    expect(recover({ kind: 'json', revision: 1 }).storage).toBe('json')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual(stateOf(company.toHome))
  })

  it('is not moved while it is broken already; a backup that is broken travels and is named', async () => {
    const old = join(folderOf(company.data), 'profile-state.db')
    const sound = readFileSync(old)
    const db = new Database(old)
    db.exec("UPDATE profile_state_documents SET payload = '[' WHERE domain = 'folderWorkspaces'")
    db.close()
    await expect(move()).rejects.toMatchObject({ reason: 'state-damaged' })
    writeFileSync(old, sound)
    const backup = readdirSync(folderOf(company.data)).find((name) => name.includes('.backup.'))!
    writeFileSync(join(folderOf(company.data), backup), 'broken')
    const outcome = await move()
    expect(outcome.kind === 'moved' && outcome.report.remarks.damagedDatabases).toEqual([
      `profiles/default/${backup}`
    ])
  })
})

it('spare copies of settings lead to the new folders like the settings themselves', async () => {
  const { data, fromHome } = company
  const settings = `{"cwd":${JSON.stringify(join(fromHome, 'bots'))}}`
  const codex = join(data, 'codex-runtime-home', 'home')
  const spares = [
    join(data, 'pelago-company-tools.json.bak'),
    join(data, 'mcp-servers', '.orca', 'bot-tools.json.bak'),
    join(codex, 'hooks.json.bak'),
    join(data, 'claude-profiles', 'a', 'home', '.claude.json.backup'),
    join(data, 'claude-profiles', 'a', 'home', 'backups', '.claude.json.backup.1798000000000'),
    join(data, 'folder-snapshots', 'x_1', 'manifest.json'),
    join(data, 'folder-snapshots', 'x_1', 'pre-rollback-backup', 'backup-manifest.json'),
    join(data, 'pelago-pipeline-snapshots', 'run', 'manifest.json'),
    join(data, 'pelago-pipeline-snapshots', 'run', 'pre-apply-backup', 'backup-manifest.json')
  ]
  for (const path of spares) {
    put(path, settings)
  }
  put(join(codex, 'config.toml.bak'), `[projects.'${fromHome}/bots/lin']\n`)
  // Somebody's own file inside a snapshot, and evidence of an earlier fault, stay as they are.
  const kept = [
    join(data, 'folder-snapshots', 'x_1', 'baseline', 'manifest.json'),
    join(data, 'pelago-company-tools.json.bad-1798000000000')
  ]
  for (const path of kept) {
    put(path, settings)
  }
  await move()
  const moved = (path: string) =>
    readFileSync(path.replace(data, company.toData!).replace('/.orca/', '/.pelago/'), 'utf8')
  for (const path of [...spares, join(codex, 'config.toml.bak')]) {
    expect(moved(path), path).toContain(join(company.toHome, 'bots'))
    expect(moved(path), path).not.toContain(fromHome)
  }
  for (const path of kept) {
    expect(moved(path)).toBe(settings)
  }
})

it('a line taken out of a memory is still found by its words', async () => {
  const line = `- The owner decided: results go to ${company.fromHome}/bots/_shared`
  const other = '- The owner decided: CSV first'
  const source = (text: string) => ({ month: '2026-12', line: text, movedAt: 1, state: 'moved' })
  put(
    join(company.data, 'bot-memory-salvage.json'),
    JSON.stringify({
      bots: {
        lin: {
          sources: {
            [salvageLineHash('2026-12', line)]: source(line),
            [salvageLineHash('2026-12', other)]: source(other)
          }
        }
      }
    })
  )
  put(
    join(company.data, 'bot-memory-history', 'lin.json'),
    JSON.stringify([{ change: { removed: [{ line, after: null }] } }])
  )
  await move()
  const moved = line.replace(company.fromHome, company.toHome)
  const salvage = JSON.parse(
    readFileSync(join(company.toData!, 'bot-memory-salvage.json'), 'utf8')
  ) as { bots: { lin: { sources: Record<string, unknown> } } }
  expect(salvage.bots.lin.sources).toEqual({
    [salvageLineHash('2026-12', moved)]: source(moved),
    [salvageLineHash('2026-12', other)]: source(other)
  })
  expect(readFileSync(join(company.toData!, 'bot-memory-history', 'lin.json'), 'utf8')).toContain(
    JSON.stringify(moved).slice(1, -1)
  )
})
