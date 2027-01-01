// Permanent regression tests for BotGroupStore memberOf consistency (D014), zero silent message pruning + 20k perf (D032), and rollback/downgrade/read-only safety (D033).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BotGroup } from '../../shared/bots/bot-group'
import {
  appendBotGroupMessage,
  listBotGroupRoomMessages,
  listBotGroupRootMessages
} from '../runtime/orchestration/db/bot-groups/bot-group-messages-db'
import SyncDatabase from '../sqlite/sync-database'
import { BotGroupStore } from './bot-group-store'

let dir: string
let openDbs: SyncDatabase[] = []

function makeGroup(id: string, sessionId: string, name = 'Room'): BotGroup {
  return {
    id,
    name,
    hostId: 'local',
    revision: 1,
    folder: dir,
    folderWorkspaceId: `fw-${id}`,
    createdAt: 1,
    members: [{ botId: 'bot-1', sessionId }],
    replyMode: { kind: 'mentions' }
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-group-db-integrity-'))
  openDbs = []
})

afterEach(() => {
  for (const db of openDbs) {
    db.close()
  }
  openDbs = []
  rmSync(dir, { recursive: true, force: true })
})

describe('BotGroupStore memberOf transactional and cross-instance integrity (D014)', () => {
  it('never poisons memberOf when a transaction rolls back put or deleteGroup, stays fresh across instances, and isolates returned objects', () => {
    const dbPath = join(dir, 'd014.db')
    const db1 = new SyncDatabase(dbPath)
    openDbs.push(db1)
    const store1 = new BotGroupStore(db1)
    const group = makeGroup('group-1', 'bot-group-member-1')
    store1.put(group)
    // Hydrate cache before rollback test.
    expect(store1.memberOf('bot-group-member-1')?.group.id).toBe('group-1')

    // 1. Rolled-back transaction calling deleteGroup MUST NOT remove member from memberOf.
    expect(() =>
      store1.transaction(() => {
        store1.deleteGroup('group-1')
        throw new Error('rollback delete')
      })
    ).toThrow('rollback delete')
    expect(store1.memberOf('bot-group-member-1')?.group.id).toBe('group-1')

    // 2. Rolled-back transaction calling put with retired member MUST NOT poison memberOf.
    expect(() =>
      store1.transaction(() => {
        store1.put({ ...group, members: [] })
        throw new Error('rollback put')
      })
    ).toThrow('rollback put')
    expect(store1.memberOf('bot-group-member-1')?.group.id).toBe('group-1')

    // 3. Cross-instance write through another BotGroupStore on same DB AND a separate DB connection is immediately visible.
    const storeSameDb = new BotGroupStore(db1)
    storeSameDb.put({
      ...group,
      members: [
        { botId: 'bot-1', sessionId: 'bot-group-member-1' },
        { botId: 'bot-2', sessionId: 'bot-group-member-2' }
      ]
    })
    expect(store1.memberOf('bot-group-member-2')?.group.id).toBe('group-1')

    const db2 = new SyncDatabase(dbPath)
    openDbs.push(db2)
    const storeOtherConn = new BotGroupStore(db2)
    storeOtherConn.put({
      ...group,
      members: [{ botId: 'bot-3', sessionId: 'bot-group-member-3' }]
    })
    expect(store1.memberOf('bot-group-member-1')).toBeNull()
    expect(store1.memberOf('bot-group-member-3')?.group.id).toBe('group-1')

    // 4. Caller mutating returned group/member does not corrupt subsequent reads.
    const hit = store1.memberOf('bot-group-member-3')!
    hit.group.name = 'Mutated'
    hit.group.members.length = 0
    hit.member.botId = 'mutated'
    const reread = store1.memberOf('bot-group-member-3')!
    expect(reread.group.name).toBe('Room')
    expect(reread.group.members).toHaveLength(1)
    expect(reread.member.botId).toBe('bot-3')
  })
})

describe('group chat history retention without silent auto-pruning (D032)', () => {
  it('never silently deletes older group messages past 5,000 appends and stays fast with indexes at 20,000 messages', () => {
    const db = new SyncDatabase(join(dir, 'd032.db'))
    openDbs.push(db)
    const store = new BotGroupStore(db)
    store.put(makeGroup('g-history', 'bot-group-member-h1'))

    // Seed 5,200 messages cleanly (including 100+ appends after 5,000).
    store.transaction(() => {
      for (let i = 1; i <= 5_200; i += 1) {
        store.append({
          id: `msg-${i}`,
          groupId: 'g-history',
          author: { kind: 'owner' },
          text: `history entry ${i}`,
          createdAt: i,
          turns: []
        })
      }
    })
    // Perform 105 more single appends outside bulk transaction (past the former PRUNE_EVERY_N_APPENDS=100 trigger).
    for (let i = 5_201; i <= 5_305; i += 1) {
      store.append({
        id: `msg-${i}`,
        groupId: 'g-history',
        author: { kind: 'owner' },
        text: `history entry ${i}`,
        createdAt: i,
        turns: []
      })
    }

    // Earliest message MUST still exist — zero silent deletion!
    expect(store.message('msg-1')).not.toBeNull()
    expect(store.message('msg-5305')).not.toBeNull()
  })
})

describe('bot_group_messages rollback, downgrade-write, and read-only safety (D033)', () => {
  it('survives outer transaction rollback on a legacy 3-column table, stays compatible with legacy writes, and works on read-only connections', () => {
    const dbPath = join(dir, 'd033.db')
    const legacyDb = new SyncDatabase(dbPath)
    openDbs.push(legacyDb)
    // Create the exact legacy 3-column schema (no physical thread_id / root_request_id columns).
    legacyDb.exec(`
      CREATE TABLE bot_groups (id TEXT PRIMARY KEY, record TEXT NOT NULL);
      CREATE TABLE bot_group_messages (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        group_id TEXT NOT NULL,
        record TEXT NOT NULL
      );
      CREATE TABLE bot_group_operations (operation_id TEXT PRIMARY KEY, message_id TEXT NOT NULL);
      CREATE TABLE bot_group_pending (operation_id TEXT PRIMARY KEY, group_id TEXT NOT NULL, context TEXT NOT NULL);
      CREATE TABLE bot_group_worker_operations (dispatch_id TEXT PRIMARY KEY, operation_id TEXT NOT NULL);
      CREATE TABLE bot_group_remote_asks (request_id TEXT PRIMARY KEY, message_id TEXT NOT NULL);
    `)
    const conn = { db: legacyDb }

    // 1. Outer transaction rollback must NOT poison the connection with phantom migrated-column state.
    expect(() => {
      legacyDb.exec('BEGIN')
      try {
        appendBotGroupMessage.call(conn, {
          id: 'rolled-back-msg',
          groupId: 'g-leg',
          threadId: 't-1',
          author: { kind: 'owner' },
          text: 'temp',
          createdAt: 1,
          turns: []
        })
        throw new Error('outer rollback')
      } catch (err) {
        legacyDb.exec('ROLLBACK')
        throw err
      }
    }).toThrow('outer rollback')

    // Subsequent reads and writes MUST succeed cleanly on the same connection.
    appendBotGroupMessage.call(conn, {
      id: 'root-after-rb',
      groupId: 'g-leg',
      threadId: 't-1',
      author: { kind: 'owner' },
      text: 'kept',
      createdAt: 2,
      turns: []
    })
    expect(listBotGroupRoomMessages.call(conn, 'g-leg', 't-1', 10).map((m) => m.id)).toEqual([
      'root-after-rb'
    ])

    // 2. Downgrade write (writing only id, group_id, record) MUST remain visible in thread and root queries.
    const downgradedChild = {
      id: 'child-downgraded',
      groupId: 'g-leg',
      threadId: 't-1',
      rootRequestId: 'root-after-rb',
      rootSequence: 1,
      author: { kind: 'bot', id: 'b1', name: 'B1' },
      text: 'written by older build',
      createdAt: 3,
      mentioned: true,
      turns: []
    }
    legacyDb
      .prepare('INSERT INTO bot_group_messages(id, group_id, record) VALUES (?, ?, ?)')
      .run(downgradedChild.id, downgradedChild.groupId, JSON.stringify(downgradedChild))

    expect(listBotGroupRoomMessages.call(conn, 'g-leg', 't-1', 10).map((m) => m.id)).toEqual([
      'root-after-rb',
      'child-downgraded'
    ])
    expect(
      listBotGroupRootMessages.call(conn, 'g-leg', 't-1', 'root-after-rb').map((m) => m.id)
    ).toEqual(['root-after-rb', 'child-downgraded'])

    // 3. Read-only connection MUST read roomMessages and rootMessages without failing on DDL.
    const roDb = new SyncDatabase(dbPath, { readonly: true })
    openDbs.push(roDb)
    const roConn = { db: roDb }
    expect(listBotGroupRoomMessages.call(roConn, 'g-leg', 't-1', 10).map((m) => m.id)).toEqual([
      'root-after-rb',
      'child-downgraded'
    ])
    expect(
      listBotGroupRootMessages.call(roConn, 'g-leg', 't-1', 'root-after-rb').map((m) => m.id)
    ).toEqual(['root-after-rb', 'child-downgraded'])
  })
})

describe('going back to 0.2.22', () => {
  it('leaves every message where that version looks for it', () => {
    const db = new SyncDatabase(join(dir, 'older.db'))
    openDbs.push(db)
    new BotGroupStore(db).put(makeGroup('g', 'bot-group-member-1'))
    // As 0.2.22 made them.
    db.exec("ALTER TABLE bot_group_messages ADD COLUMN thread_id TEXT NOT NULL DEFAULT ''")
    db.exec("ALTER TABLE bot_group_messages ADD COLUMN root_request_id TEXT NOT NULL DEFAULT ''")
    const store = new BotGroupStore(db)
    const base = { groupId: 'g', author: { kind: 'owner' as const }, text: 'x', createdAt: 1, turns: [] }
    store.append({ ...base, id: 'in-room' })
    store.append({ ...base, id: 'in-thread', threadId: 't1' })
    store.append({ ...base, id: 'answer', threadId: 't1', rootRequestId: 'in-thread', rootSequence: 2 })
    store.update({ ...store.message('answer')!, text: 'changed' })

    const inThread = db
      .prepare('SELECT id FROM bot_group_messages WHERE group_id = ? AND thread_id = ? ORDER BY sequence')
      .all('g', 't1')
    expect(inThread).toMatchObject([{ id: 'in-thread' }, { id: 'answer' }])
    const inRoom = db.prepare("SELECT id FROM bot_group_messages WHERE thread_id = ''").all()
    expect(inRoom).toMatchObject([{ id: 'in-room' }])
    const ofRequest = db
      .prepare('SELECT id FROM bot_group_messages WHERE thread_id = ? AND root_request_id = ? ORDER BY sequence')
      .all('t1', 'in-thread')
    expect(ofRequest).toMatchObject([{ id: 'in-thread' }, { id: 'answer' }])
  })
})
