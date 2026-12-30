// End-to-end verification for delegation shared reference files ("共用底稿"):
// staging, collision/limit/secret guards, downward re-sharing, rework/retry/rollback,
// 7-day Pelago-only cleanup, CLI & Direct list/dispatch parity, and SQLite v5->v6 + write-floor guard.
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import {
  PELAGO_DELEGATION_MAX_SHARED_FILES,
  PELAGO_DELEGATION_MAX_SHARED_FILE_BYTES
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import { formatCliDelegationListRow, parseDispatchSharedFilesFlag } from '../../../cli/bots/pelago-delegation-shared-files-cli'
import { hostGovernedCommand } from '../../employee-actions/employee-shell-looks'
import { isGovernedBotCommand, textFileRefusal } from '../../pelago-direct/pelago-direct-bot-text-file'
import { listCollabDelegations } from '../../pelago-direct/pelago-direct-collab-delegation-ops'
import { executeDirectCollabTool } from '../../pelago-direct/pelago-direct-collab-executor'
import type { PelagoDirectCollabServices } from '../../pelago-direct/pelago-direct-collab-types'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import SyncDatabase from '../../sqlite/sync-database'
import { PELAGO_DELEGATION_SHARED_FILES_CLEANUP_MS } from './pelago-delegation-shared-files-cleanup'
import { PelagoDelegationSupervisor, type PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { inProcessPelagoOrg } from './pelago-org-ops'
import { PELAGO_ORG_SCHEMA_VERSION, PelagoOrgStore } from './pelago-org-store'

const tempDirs: string[] = []
const openStores: PelagoOrgStore[] = []

afterEach(async () => {
  while (openStores.length > 0) {
    openStores.pop()?.dispose()
  }
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

function makeBot(id: string, name: string, folder: string, org: Bot['org']): Bot {
  return {
    id,
    name,
    hostId: 'local',
    description: name,
    agent: 'pelago-direct',
    folder,
    folderWorkspaceId: `fw-${id}`,
    avatar: null,
    chatSessionId: null,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    org,
    createdAt: 1_000,
    updatedAt: 1_000
  }
}

async function createSharedFilesHarness(bots: readonly Bot[]) {
  const root = await mkdtemp(join(tmpdir(), 'pelago-shared-files-'))
  tempDirs.push(root)
  const botsRoot = join(root, '.orca', 'bots')
  for (const bot of bots) {
    await mkdir(join(botsRoot, bot.folder), { recursive: true })
  }
  const dbPath = join(root, 'pelago-org.sqlite')
  const store = PelagoOrgStore.open(dbPath)
  openStores.push(store)

  let clock = 100_000
  let nextSession = 1
  const started: { bot: Bot; prompt: string; sessionId: string }[] = []
  let failNextStart = false

  const deps: PelagoSupervisorDeps = {
    store: () => inProcessPelagoOrg(() => store),
    listBots: () => bots,
    readPolicy: async () => ({ policy: 'balanced', defaultTimeoutMinutes: 30 }),
    botsRoot,
    resolveIssuerReadScope: async (issuerBot) => ({
      launchDirectory: join(botsRoot, issuerBot.folder),
      actsForOwner: true,
      readonlyAllowedDirs: [],
      writableAllowedDirs: []
    }),
    startSubordinateSession: async (bot, prompt) => {
      if (failNextStart) {
        failNextStart = false
        throw new Error('simulated session start failure')
      }
      const sessionId = `sess-${bot.id}-${nextSession++}`
      started.push({ bot, prompt, sessionId })
      return sessionId
    },
    sendToBotSession: async (_bot, sessionId) => sessionId ?? 'sess-rework',
    hasActiveWorkersForSession: () => false,
    emitEvent: async () => undefined,
    notifyChanged: () => undefined,
    now: () => clock
  }

  return {
    root,
    botsRoot,
    dbPath,
    store,
    supervisor: new PelagoDelegationSupervisor(deps),
    started,
    setNow: (ms: number) => {
      clock = ms
    },
    failNextStart: () => {
      failNextStart = true
    }
  }
}

describe('delegation shared reference files (共用底稿)', () => {
  it('copies validated files into assignee received/<delegationId>/, explains reuse in directive, handles collisions, and exposes them in Direct & CLI lists', async () => {
    const chief = makeBot('chief', 'Chief', 'chief', { role: 'chief', managerBotId: null })
    const analyst = makeBot('analyst', 'Analyst', 'analyst', { role: 'member', managerBotId: 'chief' })
    const h = await createSharedFilesHarness([chief, analyst])

    const chiefHome = join(h.botsRoot, 'chief')
    await mkdir(join(chiefHome, 'dirA'), { recursive: true })
    await mkdir(join(chiefHome, 'dirB'), { recursive: true })
    await writeFile(join(chiefHome, 'dirA', 'orders.csv'), 'day,total\n1,100\n', 'utf8')
    await writeFile(join(chiefHome, 'dirB', 'orders.csv'), 'day,total\n2,200\n', 'utf8')
    await writeFile(join(chiefHome, 'notes.txt'), '31-day order facts', 'utf8')

    const del = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Analyst',
      title: 'Build monthly Excel',
      body: 'Summarize 31-day orders.',
      sharedFiles: [
        join(chiefHome, 'dirA', 'orders.csv'),
        join(chiefHome, 'dirB', 'orders.csv'),
        // Duplicate of dirA/orders.csv should deduplicate cleanly
        join(chiefHome, 'dirA', 'orders.csv'),
        'notes.txt'
      ]
    })

    expect(del.sharedFiles).toHaveLength(3)
    expect(del.sharedFiles?.map((f) => f.name)).toEqual(['orders.csv', 'orders-2.csv', 'notes.txt'])
    for (const file of del.sharedFiles ?? []) {
      expect(file.path).toContain(join('analyst', 'received', del.delegationId))
      expect(file.path).not.toContain('_shared')
    }
    expect(await readFile(del.sharedFiles![0]!.path, 'utf8')).toBe('day,total\n1,100\n')
    expect(await readFile(del.sharedFiles![1]!.path, 'utf8')).toBe('day,total\n2,200\n')
    expect(await readFile(del.sharedFiles![2]!.path, 'utf8')).toBe('31-day order facts')

    // Directive prompt tells assignee who gathered the files, not to re-query, to note discrepancies, and allow re-sharing.
    const prompt = h.started[0]!.prompt
    expect(prompt).toContain('already gathered by Chief')
    expect(prompt).toContain('do not re-query the same data')
    expect(prompt).toContain('mention it in your report')
    expect(prompt).toContain('pass these files on when dispatching subtasks')
    expect(prompt).toContain(del.sharedFiles![0]!.path)

    // CLI list row prints attached files.
    const cliRow = formatCliDelegationListRow(del)
    expect(cliRow).toContain('files=')
    expect(cliRow).toContain(del.sharedFiles![0]!.path)

    // Direct native `delegation_list` returns `sharedFiles` through the real serializer.
    const fakeRuntime = {
      bots: { list: () => [chief, analyst] },
      pelagoOrg: {
        listDelegations: async () => h.store.listDelegations({ limit: 20 }),
        listDepartments: async () => []
      }
    } as unknown as OrcaRuntimeService
    const services = {
      listDelegations: async (_caller, input) => listCollabDelegations(fakeRuntime, chief, input)
    } as unknown as PelagoDirectCollabServices
    const listRes = await executeDirectCollabTool(
      'delegation_list',
      {},
      { initialBotId: chief.id, sessionId: 'sess-chief', services, secrets: [] }
    )
    expect(listRes.isError).toBe(false)
    const parsedList = JSON.parse(listRes.text) as {
      delegations: { delegationId: string; sharedFiles?: { name: string; path: string }[] }[]
    }
    expect(parsedList.delegations[0]?.sharedFiles).toHaveLength(3)
  })

  it('enforces 5-file cap, 20 MB per-file cap, and blocks secrets, symlinks, directories, and outside paths', async () => {
    const chief = makeBot('chief', 'Chief', 'chief', { role: 'chief', managerBotId: null })
    const analyst = makeBot('analyst', 'Analyst', 'analyst', { role: 'member', managerBotId: 'chief' })
    const h = await createSharedFilesHarness([chief, analyst])

    const chiefHome = join(h.botsRoot, 'chief')
    const outsideFile = join(h.root, 'outside.txt')
    await writeFile(outsideFile, 'outside data', 'utf8')
    await writeFile(join(chiefHome, '.env'), ['API', 'KEY=123'].join('_'), 'utf8')
    await writeFile(join(chiefHome, 'server.pem'), 'private cert placeholder', 'utf8')
    await writeFile(join(chiefHome, 'ok.txt'), 'ok', 'utf8')
    await mkdir(join(chiefHome, 'subdir'), { recursive: true })

    // > 5 files rejected
    const sixPaths: string[] = []
    for (let i = 1; i <= PELAGO_DELEGATION_MAX_SHARED_FILES + 1; i += 1) {
      const p = join(chiefHome, `f${i}.txt`)
      await writeFile(p, `v${i}`, 'utf8')
      sixPaths.push(p)
    }
    await expect(
      h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Analyst',
        title: 'Too many',
        body: 'Do it',
        sharedFiles: sixPaths
      })
    ).rejects.toThrow(/at most 5/i)

    // > 20 MB rejected
    const hugePath = join(chiefHome, 'huge.bin')
    await writeFile(hugePath, Buffer.alloc(PELAGO_DELEGATION_MAX_SHARED_FILE_BYTES + 1))
    await expect(
      h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Analyst',
        title: 'Too big',
        body: 'Do it',
        sharedFiles: [hugePath]
      })
    ).rejects.toThrow(/20 MB/)

    // Secret files rejected for bot AND owner issuers
    for (const secretPath of ['.env', 'server.pem']) {
      await expect(
        h.supervisor.dispatch({
          issuerBot: chief,
          toBot: 'Analyst',
          title: 'Secret leak',
          body: 'No',
          sharedFiles: [secretPath]
        })
      ).rejects.toThrow()
    }
    await expect(
      h.supervisor.dispatch({
        issuerBot: null,
        toBot: 'Analyst',
        title: 'Owner secret leak',
        body: 'No',
        sharedFiles: [join(chiefHome, '.env')]
      })
    ).rejects.toThrow(/credential|sensitive|secret/i)

    // Outside path & directory rejected
    await expect(
      h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Analyst',
        title: 'Outside',
        body: 'No',
        sharedFiles: [outsideFile]
      })
    ).rejects.toThrow()
    await expect(
      h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Analyst',
        title: 'Dir',
        body: 'No',
        sharedFiles: [join(chiefHome, 'subdir')]
      })
    ).rejects.toThrow()

    // Symlink to secret rejected (skip cleanly only if OS refuses symlink creation)
    const linkPath = join(chiefHome, 'innocent.txt')
    let symlinkCreated = false
    try {
      await symlink(join(chiefHome, '.env'), linkPath)
      symlinkCreated = true
    } catch {
      symlinkCreated = false
    }
    if (symlinkCreated) {
      await expect(
        h.supervisor.dispatch({
          issuerBot: chief,
          toBot: 'Analyst',
          title: 'Symlink secret',
          body: 'No',
          sharedFiles: [linkPath]
        })
      ).rejects.toThrow()
    }
  })

  it('supports multi-level downward re-sharing, rollback on start failure, rework persistence, and 7-day Pelago-only cleanup', async () => {
    const chief = makeBot('chief', 'Chief', 'chief', { role: 'chief', managerBotId: null })
    const lead = makeBot('lead', 'Lead', 'lead', { role: 'lead', managerBotId: 'chief' })
    const member = makeBot('member', 'Member', 'member', { role: 'member', managerBotId: 'lead' })
    const h = await createSharedFilesHarness([chief, lead, member])

    const chiefHome = join(h.botsRoot, 'chief')
    await writeFile(join(chiefHome, 'facts.csv'), 'k,v\na,1\n', 'utf8')

    // 1. Rollback cleans staged files immediately if subordinate session fails to start.
    h.failNextStart()
    await expect(
      h.supervisor.dispatch({
        issuerBot: chief,
        toBot: 'Lead',
        title: 'Will fail start',
        body: 'Test rollback',
        sharedFiles: ['facts.csv']
      })
    ).rejects.toThrow(/simulated session start failure/)
    const failedRow = h.store.listDelegations({ limit: 5 })[0]!
    expect(failedRow.status).toBe('failed')
    await expect(lstat(failedRow.sharedFiles![0]!.path)).rejects.toThrow()

    // 2. Chief -> Lead -> Member re-sharing from Lead's received/<parentId>/ folder.
    const parent = await h.supervisor.dispatch({
      issuerBot: chief,
      toBot: 'Lead',
      title: 'Lead job',
      body: 'Use facts',
      sharedFiles: ['facts.csv']
    })
    const child = await h.supervisor.dispatch({
      issuerBot: lead,
      issuerSessionId: parent.assigneeSessionId,
      toBot: 'Member',
      title: 'Sub job',
      body: 'Make chart from facts',
      sharedFiles: [parent.sharedFiles![0]!.path]
    })
    expect(child.sharedFiles).toHaveLength(1)
    expect(child.sharedFiles![0]!.path).toContain(join('member', 'received', child.delegationId))
    expect(await readFile(child.sharedFiles![0]!.path, 'utf8')).toBe('k,v\na,1\n')

    // 3. Rework preserves staged files & DB metadata; restart reloads them cleanly.
    await h.supervisor.report({ callerBot: member, delegationId: child.delegationId, summary: 'v0' })
    await h.supervisor.actOnDelegation({
      callerBot: lead,
      delegationId: child.delegationId,
      action: 'reject',
      feedback: 'Fix axis'
    })
    expect(await readFile(child.sharedFiles![0]!.path, 'utf8')).toBe('k,v\na,1\n')
    await h.supervisor.report({ callerBot: member, delegationId: child.delegationId, summary: 'v1' })
    await h.supervisor.actOnDelegation({
      callerBot: lead,
      delegationId: child.delegationId,
      action: 'accept'
    })

    // Add an employee-created file right inside `received/<childId>/` — cleanup MUST leave it untouched!
    const memberScratch = join(h.botsRoot, 'member', 'received', child.delegationId, 'member-notes.md')
    await writeFile(memberScratch, 'keep me', 'utf8')

    // Cancel parent too, then delete Lead's folder to simulate deleted employee during cleanup.
    await h.supervisor.actOnDelegation({
      callerBot: chief,
      delegationId: parent.delegationId,
      action: 'cancel'
    })
    await rm(join(h.botsRoot, 'lead'), { recursive: true, force: true })

    // Before 7 days: nothing cleaned.
    h.setNow(100_000 + PELAGO_DELEGATION_SHARED_FILES_CLEANUP_MS - 1_000)
    expect(await h.supervisor.sweepExpiredSharedFiles()).toBe(0)
    expect(await readFile(child.sharedFiles![0]!.path, 'utf8')).toBe('k,v\na,1\n')

    // At >= 7 days: Pelago-copied file is removed, employee-created file stays intact, deleted employee doesn't wedge!
    h.setNow(100_000 + PELAGO_DELEGATION_SHARED_FILES_CLEANUP_MS + 1_000)
    expect(await h.supervisor.sweepExpiredSharedFiles()).toBe(2)
    await expect(lstat(child.sharedFiles![0]!.path)).rejects.toThrow()
    expect(await readFile(memberScratch, 'utf8')).toBe('keep me')
    expect(h.store.getDelegation(child.delegationId)?.sharedFilesCleanedAt).toBeTruthy()
    expect(h.store.getDelegation(parent.delegationId)?.sharedFilesCleanedAt).toBeTruthy()

    // Second sweep is a zero-work no-op.
    expect(await h.supervisor.sweepExpiredSharedFiles()).toBe(0)
  })

  it('enforces CLI --files parsing and 3-engine command allowlist parity (allows plain files, blocks .env / escape / empty)', async () => {
    expect(parseDispatchSharedFilesFlag(new Map([['files', 'a.csv, b.txt']]))).toEqual([
      'a.csv',
      'b.txt'
    ])
    expect(() => parseDispatchSharedFilesFlag(new Map([['files', '   ']]))).toThrow(/at least one/)
    expect(() =>
      parseDispatchSharedFilesFlag(new Map([['files', 'a,b,c,d,e,f']]))
    ).toThrow(/at most 5/)

    const root = await mkdtemp(join(tmpdir(), 'pelago-dispatch-cmd-'))
    tempDirs.push(root)
    const botHome = join(root, '.orca', 'bots', 'chief')
    const subHome = join(root, '.orca', 'bots', 'analyst')
    await mkdir(botHome, { recursive: true })
    await mkdir(subHome, { recursive: true })
    await writeFile(join(botHome, 'orders.csv'), '1,2', 'utf8')
    await writeFile(join(subHome, 'sub.csv'), '3,4', 'utf8')
    await writeFile(join(botHome, '.env'), ['SECRET', 'VAL=1'].join('_'), 'utf8')

    const scope = {
      launchDirectory: botHome,
      actsForOwner: true,
      subordinateHomes: [subHome]
    }
    const okCmd = `pelago bot dispatch --to Analyst --title "Report" --body "Use data" --files "orders.csv,${join(subHome, 'sub.csv')}"`
    expect(isGovernedBotCommand(okCmd, scope)).toBe(true)
    expect(hostGovernedCommand(okCmd, scope)?.strictModeAllowed).toBe(true)
    expect(hostGovernedCommand(okCmd, scope)?.opens).toHaveLength(2)
    expect(await textFileRefusal(okCmd, scope)).toBeNull()

    const badCmds = [
      'pelago bot dispatch --to Analyst --title "Report" --body "No" --files ".env"',
      'pelago bot dispatch --to Analyst --title "Report" --body "No" --files "orders.csv,.env"',
      'pelago bot dispatch --to Analyst --title "Report" --body "No" --files "../outside.txt"',
      'pelago bot dispatch --to Analyst --title "Report" --body "No" --files ""'
    ]
    for (const cmd of badCmds) {
      expect(isGovernedBotCommand(cmd, scope), cmd).toBe(false)
      expect(hostGovernedCommand(cmd, scope), cmd).toBeNull()
    }
  })

  it('migrates SQLite v5 -> v6 transactionally and protects older builds against incompatible future schemas', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pelago-org-v6-upgrade-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'pelago-org.sqlite')

    // Seed a database and roll it back to v5 layout (without the 3 new columns).
    const initial = PelagoOrgStore.open(dbPath)
    const existing = initial.createDelegation(
      { issuerBotId: 'chief', assigneeBotId: 'analyst', title: 'Legacy v5 row', body: 'Keep me' },
      1_000
    )
    initial.dispose()

    const raw = new SyncDatabase(dbPath)
    raw.exec(`
      ALTER TABLE pelago_delegations DROP COLUMN shared_files_json;
      ALTER TABLE pelago_delegations DROP COLUMN shared_files_cleaned_at;
      ALTER TABLE pelago_delegations DROP COLUMN interim_notified_revision;
      DELETE FROM schema_meta WHERE key = 'write_floor';
      PRAGMA user_version = 5;
    `)
    raw.close()

    // Upgrade v5 -> v6.
    const upgraded = PelagoOrgStore.open(dbPath)
    openStores.push(upgraded)
    expect(upgraded.isReadOnly).toBe(false)
    expect(upgraded.getDelegation(existing.delegationId)?.title).toBe('Legacy v5 row')
    const patched = upgraded.updateDelegation(
      existing.delegationId,
      {
        sharedFilesJson: JSON.stringify([{ name: 'a.csv', path: '/bots/analyst/received/x/a.csv', sizeBytes: 12 }]),
        interimNotifiedRevision: 0
      },
      2_000
    )
    expect(patched?.sharedFiles).toHaveLength(1)
    expect(patched?.interimNotifiedRevision).toBe(0)
    upgraded.dispose()

    const checkDb = new SyncDatabase(dbPath)
    expect(checkDb.pragma('user_version', { simple: true })).toBe(PELAGO_ORG_SCHEMA_VERSION)
    const floorRow = checkDb
      .prepare("SELECT value FROM schema_meta WHERE key = 'write_floor'")
      .get() as { value?: number } | undefined
    expect(floorRow?.value).toBe(5)

    const nextVersion = PELAGO_ORG_SCHEMA_VERSION + 1
    // Future compatible DB (nextVersion with write_floor=current) -> stays writable without altering user_version.
    checkDb.exec(
      `UPDATE schema_meta SET value = ${PELAGO_ORG_SCHEMA_VERSION} WHERE key = 'write_floor'; PRAGMA user_version = ${nextVersion};`
    )
    checkDb.close()
    const compat = PelagoOrgStore.open(dbPath)
    openStores.push(compat)
    expect(compat.isReadOnly).toBe(false)
    expect(compat.getDelegation(existing.delegationId)?.title).toBe('Legacy v5 row')
    compat.dispose()

    // Future incompatible DB (nextVersion with write_floor=nextVersion) -> opens read-only, reads work, writes fail closed.
    const futureDb = new SyncDatabase(dbPath)
    futureDb.exec(
      `UPDATE schema_meta SET value = ${nextVersion} WHERE key = 'write_floor'; PRAGMA user_version = ${nextVersion};`
    )
    futureDb.close()
    const guarded = PelagoOrgStore.open(dbPath)
    openStores.push(guarded)
    expect(guarded.isReadOnly).toBe(true)
    expect(guarded.getDelegation(existing.delegationId)?.title).toBe('Legacy v5 row')
    expect(() =>
      guarded.createDelegation({ assigneeBotId: 'analyst', title: 'Blocked', body: 'No' }, 3_000)
    ).toThrow(/newer version.*read-only/i)
  })
})
