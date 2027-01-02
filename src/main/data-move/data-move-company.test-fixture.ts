// A small company on a real disk, made with the product's own databases and key files: links, files with
// two names, unsaved pages, sealed keys of tools, a finished and an open task, an account of Codex.
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import { BotItemsStore } from '../bots/bot-items-store'
import { PelagoOrgStore } from '../bots/pelago-org/pelago-org-store'
import { openPipelineDatabase } from '../bots/pelago-pipelines/pelago-pipelines-database'
import {
  changeBotToolCredentials,
  useBotToolCredentialsRoot as keepToolKeysIn
} from '../bots/bot-tool-credentials'
import { initializeJournalDomainDatabase } from '../native-chat/agent-session-journal/database/journal-domain-database'
import { openJournalDatabase } from '../native-chat/agent-session-journal/database/journal-database'
import { openWritableProfileStateDatabase } from '../persistence/profile-state/database/profile-state-database'
import { importProfileStateJson } from '../persistence/profile-state/documents/profile-state-documents'
import Database from '../sqlite/sync-database'
import type { SecretStore } from '../../shared/secure-storage/secret-store'

/** Like the protection of Windows: what one computer sealed opens only there, and never in plain. */
export function sealingStore(computer = 'a'): SecretStore {
  const mix = (bytes: Buffer): Buffer => Buffer.from(bytes.map((byte) => byte ^ 0x5a))
  const head = Buffer.from(`v10${computer}`)
  return {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.concat([head, mix(Buffer.from(text, 'utf8'))]),
    decryptString: (sealed) => {
      if (!sealed.subarray(0, head.length).equals(head)) {
        throw new Error('sealed on another computer')
      }
      return mix(sealed.subarray(head.length)).toString('utf8')
    },
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' })
  }
}

export type TestCompany = {
  root: string
  fromHome: string
  fromData: string | null
  toHome: string
  toData: string | null
  /** The data folder of the old pair: `fromData`, or `fromHome` in one folder. */
  data: string
  outside: string
}

export const put = (path: string, content: string | Buffer = 'x'): string => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
  return path
}

/** The state of a program that ended without a word: the last writes are only in the `-wal` file. */
export function leaveUnsavedPages(path: string, write: (db: Database.Database) => void): void {
  const db = new Database(path)
  const aside = `${path}.aside`
  try {
    db.pragma('journal_mode = WAL')
    db.pragma('wal_autocheckpoint = 0')
    write(db)
    copyFileSync(path, aside)
    copyFileSync(`${path}-wal`, `${aside}-wal`)
  } finally {
    db.close()
  }
  copyFileSync(aside, path)
  copyFileSync(`${aside}-wal`, `${path}-wal`)
  put(`${path}-shm`, Buffer.alloc(32768))
  for (const suffix of ['', '-wal']) {
    removeQuietly(`${aside}${suffix}`)
  }
}

function removeQuietly(path: string): void {
  if (existsSync(path)) {
    rmSync(path, { force: true })
  }
}

export const secretOf = (name: string): string => ['tool', name, 'value'].join('-')

export async function buildCompany(
  root: string,
  layout: 'two' | 'one',
  options: { smallFiles?: number } = {}
): Promise<TestCompany> {
  const home = join(root, 'home me')
  const appData = join(home, 'AppData', 'Roaming')
  const fromHome = join(home, '.orca')
  const fromData = layout === 'two' ? join(appData, 'Orca') : null
  const data = fromData ?? fromHome
  const outside = join(home, '.codex')
  employees(fromHome, options.smallFiles ?? 0)
  await dataFolder(data, fromHome)
  otherPrograms(data, outside)
  keepToolKeysIn(join(fromHome, 'bot-tool-credentials'))
  try {
    for (const folder of [join(fromHome, 'bots', 'lin'), join(data, 'mcp-servers')]) {
      changeBotToolCredentials(
        folder,
        new Map([
          ['one', { url: 'https://tool.example', headers: { Authorization: secretOf('lin') } }]
        ])
      )
    }
  } finally {
    keepToolKeysIn(null)
  }
  return {
    root,
    fromHome,
    fromData,
    toHome: join(home, '.pelago'),
    toData: fromData ? join(appData, 'Pelago') : null,
    data,
    outside
  }
}

function employees(home: string, smallFiles: number): void {
  const bots = join(home, 'bots')
  const lin = join(bots, 'lin')
  put(join(lin, 'SOUL.md'), `I am Lin. My folder is ${lin}.\n`)
  put(join(lin, 'MEMORY.md'), '# Memory\n- The plan is in ~/.orca/bots/_shared/plan.md\n')
  put(join(lin, 'memory', 'sales.md'), `see ${join(bots, '_shared')}/prices.csv.\n`)
  put(join(lin, '.orca', 'bot-tools.json'), JSON.stringify({ tools: [{ cwd: lin }] }, null, 2))
  put(join(lin, 'uv.lock'), 'version = 1\n')
  put(join(lin, 'report.py'), `open(r"${lin}/out.csv")\n`)
  put(
    join(lin, 'work', 'picture.bin'),
    Buffer.from(Array.from({ length: 70000 }, (_, i) => i % 251))
  )
  put(join(lin, 'work', 'empty.txt'), '')
  put(join(lin, 'logs', 'mine.log'), 'work of the employee, not a log of Pelago\n')
  put(join(bots, 'wang', 'SOUL.md'), 'I am Wang.\n')
  put(join(bots, '_shared', 'MEMORY.md'), '# Shared\n')
  put(join(bots, '_shared', 'skills', 'report', 'SKILL.md'), '# Report\n')
  put(join(bots, '_shared', 'model-policy.json'), '{"tiers":[1234567890123456789]}')
  mkdirSync(join(lin, '.claude', 'skills'), { recursive: true })
  symlinkSync(join(bots, '_shared', 'skills', 'report'), join(lin, '.claude', 'skills', 'report'))
  symlinkSync('../wang', join(lin, 'colleague'))
  // Two names of one file, as a package manager makes them.
  linkSync(join(lin, 'work', 'picture.bin'), join(lin, 'work', 'same picture.bin'))
  leaveUnsavedPages(put(join(lin, 'own.db'), ''), (db) => {
    db.exec('CREATE TABLE notes (text TEXT)')
    db.prepare('INSERT INTO notes VALUES (?)').run(`kept at ${lin}`)
  })
  for (let index = 0; index < smallFiles; index++) {
    put(join(lin, 'many', String(index % 97), `${index}.txt`), `file ${index}`)
  }
  put(join(home, 'keybindings.json'), '{}')
  put(join(home, 'pelago-credential-vault.enc'), Buffer.from('v10a-sealed-vault'))
}

async function dataFolder(data: string, home: string): Promise<void> {
  const lin = join(home, 'bots', 'lin')
  put(join(data, 'Local State'), '{"os_crypt":{"encrypted_key":"aaaa"}}')
  put(join(data, 'Cache', 'data_0'), 'cache')
  put(join(data, 'logs', 'main.log'), 'log')
  put(join(data, 'Partitions', 'mail', 'Cookies'), 'cookies')
  put(join(data, 'Partitions', 'mail', 'Code Cache', 'x'), 'cache')
  put(join(data, 'mcp-servers', '.orca', 'bot-tools.json'), JSON.stringify({ tools: [] }))
  put(join(data, 'orca-stats.json'), JSON.stringify({ last: join(data, 'x') }))
  const profile = openWritableProfileStateDatabase(join(data, 'profile-state.db'), 'default')
  importProfileStateJson(
    profile.db,
    JSON.stringify({
      bots: [{ id: 'lin', folder: 'lin' }],
      projectGroups: [{ id: 'g', name: 'Bots', parentPath: join(home, 'bots') }],
      folderWorkspaces: [{ id: 'w1', folderPath: lin }],
      worktreeMeta: { [`repo::${join(lin, 'project')}`]: { note: '第一' } },
      settings: {
        codexManagedAccounts: [{ managedHomePath: join(data, 'codex-accounts', 'a1', 'home') }]
      },
      automations: [{ id: 's1', prompt: `read ${lin}/plan.md` }],
      automationRuns: [{ id: 'r1', automationId: 's1', output: `done in ${lin}` }]
    })
  )
  profile.db.close()
  put(join(data, 'orca-data.json'), JSON.stringify({ old: join(home, 'bots') }))
  await chats(data, lin)
  tasks(data, lin)
}

async function chats(data: string, lin: string): Promise<void> {
  const legacy = openJournalDatabase(join(data, 'agent-session-journal.db'))
  legacy.db.close()
  const path = await initializeJournalDomainDatabase(data)
  const db = new Database(path)
  db.prepare('INSERT INTO agent_session_records (session_id, record_json) VALUES (?, ?)').run(
    'chat-0001',
    JSON.stringify({
      sessionId: 'chat-0001',
      launchDirectory: lin,
      location: { workspaceId: 'folder:w1' }
    })
  )
  db.prepare('INSERT INTO journal_chat_state (session_id, workspace_id) VALUES (?, ?)').run(
    'chat-0001',
    'folder:w1'
  )
  db.close()
  leaveUnsavedPages(path, (open) => {
    open
      .prepare('INSERT INTO journal_events VALUES (?, ?, ?, ?, ?)')
      .run('chat-0001', 'e', 1, 1, JSON.stringify([{ text: `I wrote ${lin}/plan.md` }]))
  })
}

function tasks(data: string, lin: string): void {
  const org = join(data, 'pelago-org.sqlite')
  PelagoOrgStore.open(org).dispose()
  const files = JSON.stringify([{ path: join(lin, 'plan.md') }])
  leaveUnsavedPages(org, (db) => {
    for (const [id, status] of [
      ['open', 'in_progress'],
      ['finished', 'accepted']
    ]) {
      insertRow(db, 'pelago_delegations', {
        delegation_id: id,
        status,
        title: 'Plan',
        body: `Write ${lin}/plan.md`,
        shared_files_json: files
      })
    }
  })
  const items = join(data, 'bot-items.sqlite')
  BotItemsStore.open(items).dispose()
  const pipelines = join(data, 'bot-pipelines.sqlite')
  openPipelineDatabase(pipelines).close()
  const db = new Database(pipelines)
  insertRow(db, 'pipeline_definitions', {
    pipeline_id: 'p1',
    name: 'Week',
    root_node_json: JSON.stringify({ prompt: `Use ${lin}` }),
    default_worktree_id: 'folder:w1'
  })
  db.close()
}

/** Fills the columns that must have a value with something of their type. */
export function insertRow(
  db: Database.Database,
  table: string,
  values: Record<string, string | number>
): void {
  const row: Record<string, string | number> = { ...values }
  for (const column of db.prepare(`PRAGMA table_xinfo("${table}")`).all()) {
    const name = String(column.name)
    const isNeeded = Number(column.notnull) === 1 && column.dflt_value === null
    if (isNeeded && !(name in row) && Number(column.hidden) === 0) {
      row[name] = /INT|REAL/i.test(String(column.type)) ? 1 : 'x'
    }
  }
  const names = Object.keys(row)
  db.prepare(
    `INSERT INTO "${table}" (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`
  ).run(...Object.values(row))
}

function otherPrograms(data: string, codex: string): void {
  const account = join(data, 'codex-accounts', 'a1', 'home')
  put(join(account, '.orca-managed-home'), 'a1\n')
  put(
    join(account, 'config.toml'),
    `[projects.'${join(data, 'codex-accounts')}']\ntrust_level = "trusted"\n`
  )
  const history = put(join(codex, 'sessions', '2026', 'rollout-1.jsonl'), '{"turn":1}\n')
  mkdirSync(join(account, 'sessions', '2026'), { recursive: true })
  linkSync(history, join(account, 'sessions', '2026', 'rollout-1.jsonl'))
  const index = new Database(join(account, 'state_5.sqlite'))
  index.exec(
    'CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL, cwd TEXT NOT NULL)'
  )
  index
    .prepare('INSERT INTO threads VALUES (?, ?, ?)')
    .run('t1', join(account, 'sessions', '2026', 'rollout-1.jsonl'), data)
  index.close()
}
