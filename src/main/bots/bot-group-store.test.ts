// Performance, SQLite composite index verification, O(1) memberOf & protected retention tests (R1-18).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BotGroup } from '../../shared/bots/bot-group'
import SyncDatabase from '../sqlite/sync-database'
import { BotGroupStore } from './bot-group-store'

let dir: string
let db: SyncDatabase

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pelago-group-store-'))
  db = new SyncDatabase(join(dir, 'groups.db'))
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

describe('BotGroupStore O(1) reverse index, SQLite composite indexes & protected retention (R1-18)', () => {
  it('hits composite indexes on roomMessages and rootMessages with zero json_extract scans', () => {
    const store = new BotGroupStore(db)
    const group: BotGroup = {
      id: 'g-idx',
      name: 'Indexed Room',
      hostId: 'local',
      revision: 1,
      folder: '/tmp/g-idx',
      folderWorkspaceId: 'folder:g-idx',
      createdAt: 0,
      members: [{ botId: 'b1', sessionId: 'bot-group-member-idx-1' }],
      replyMode: { kind: 'mentions' }
    }
    store.put(group)
    store.append({
      id: 'root-idx',
      groupId: 'g-idx',
      threadId: 't1',
      author: { kind: 'owner' },
      text: 'hello',
      createdAt: 1,
      turns: []
    })
    store.append({
      id: 'child-idx',
      groupId: 'g-idx',
      threadId: 't1',
      rootRequestId: 'root-idx',
      rootSequence: 1,
      author: { kind: 'bot', id: 'b1', name: 'B1' },
      text: 'reply',
      createdAt: 2,
      mentioned: true,
      turns: []
    })

    const roomPlan = db
      .prepare(
        "EXPLAIN QUERY PLAN SELECT sequence, record FROM bot_group_messages WHERE group_id = ? AND coalesce(json_extract(record, '$.threadId'), '') = ? AND sequence < ? ORDER BY sequence DESC LIMIT ?"
      )
      .all('g-idx', 't1', Number.MAX_SAFE_INTEGER, 40)
      .map((r) => String((r as { detail?: unknown }).detail ?? ''))
      .join(' ')
    expect(roomPlan).toContain('bot_group_messages_thread')

    const rootPlan = db
      .prepare(
        "EXPLAIN QUERY PLAN SELECT sequence, record FROM bot_group_messages WHERE group_id = ? AND coalesce(json_extract(record, '$.threadId'), '') = ? AND coalesce(json_extract(record, '$.rootRequestId'), id) = ? ORDER BY sequence ASC"
      )
      .all('g-idx', 't1', 'root-idx')
      .map((r) => String((r as { detail?: unknown }).detail ?? ''))
      .join(' ')
    expect(rootPlan).toContain('bot_group_messages_root')

    expect(store.roomMessages('g-idx', 't1', 10).map((m) => m.id)).toEqual(['root-idx', 'child-idx'])
    expect(store.rootMessages('g-idx', 't1', 'root-idx').map((m) => m.id)).toEqual([
      'root-idx',
      'child-idx'
    ])
  })

  it('serves memberOf(sessionId) across 50 groups x 5 threads x 5 members from the index, far faster than reading the groups', () => {
    const store = new BotGroupStore(db)
    const sampleSessions: string[] = []
    for (let g = 0; g < 50; g += 1) {
      const threads = Array.from({ length: 5 }, (_, t) => ({
        id: `t-${g}-${t}`,
        createdAt: t,
        members: Array.from({ length: 5 }, (_, m) => {
          const sid = `bot-group-member-g${g}-t${t}-m${m}`
          if (m === 2 && t === 3) {
            sampleSessions.push(sid)
          }
          return { botId: `bot-${m}`, sessionId: sid }
        })
      }))
      store.put({
        id: `group-${g}`,
        name: `Group ${g}`,
        hostId: 'local',
        revision: 1,
        folder: `/tmp/g-${g}`,
        folderWorkspaceId: `folder:g-${g}`,
        createdAt: g,
        members: Array.from({ length: 5 }, (_, m) => ({
          botId: `bot-${m}`,
          sessionId: `bot-group-member-g${g}-root-m${m}`
        })),
        threads,
        replyMode: { kind: 'mentions' }
      })
    }

    // Warm one lookup to hydrate the index once, then measure.
    expect(store.memberOf(sampleSessions[0]!)?.group.id).toBe('group-0')
    const timePerLookup = (lookups: number): number => {
      const start = performance.now()
      for (let i = 0; i < lookups; i += 1) {
        const sid = sampleSessions[i % sampleSessions.length]!
        const hit = store.memberOf(sid)
        if (!hit || hit.member.sessionId !== sid) {
          throw new Error(`Expected O(1) hit for ${sid}`)
        }
      }
      return (performance.now() - start) / lookups
    }
    // Inside a transaction the store reads every group instead of the index: the yardstick on this same machine.
    const timePerLiveRead = (): number => {
      db.exec('BEGIN')
      try {
        return timePerLookup(20)
      } finally {
        db.exec('ROLLBACK')
      }
    }
    // Rounds alternate, so a busy machine slows both sides; a fixed limit in milliseconds failed there.
    const rounds = Array.from({ length: 5 }, () => ({
      indexed: timePerLookup(1_000),
      live: timePerLiveRead()
    }))
    const indexed = Math.min(...rounds.map((r) => r.indexed))
    const live = Math.min(...rounds.map((r) => r.live))
    expect(live / indexed).toBeGreaterThan(50)

    // Incremental invalidation on deleteGroup works cleanly.
    store.deleteGroup('group-0')
    expect(store.memberOf(sampleSessions[0]!)).toBeNull()
  })

  it('prunes old messages beyond cap while strictly protecting pending deliveries and unconverged fan-outs', () => {
    const store = new BotGroupStore(db)
    store.put({
      id: 'g-prune',
      name: 'Prune Room',
      hostId: 'local',
      revision: 1,
      folder: '/tmp/g-prune',
      folderWorkspaceId: 'folder:g-prune',
      createdAt: 0,
      members: [{ botId: 'b1', sessionId: 'bot-group-member-p1' }],
      replyMode: { kind: 'mentions' }
    })

    // 1. Old pending message (MUST be protected)
    store.append(
      {
        id: 'm-pending',
        groupId: 'g-prune',
        author: { kind: 'owner' },
        text: 'pending',
        createdAt: 1,
        turns: [{ operationId: 'op-pending', botId: 'b1', botName: 'B1', avatar: null, agent: 'pelago-direct', sessionId: 'bot-group-member-p1' }]
      },
      new Map([['op-pending', 'ctx']])
    )
    // 2. Old unconverged fanout branch (MUST be protected)
    store.append({
      id: 'm-fanout',
      groupId: 'g-prune',
      rootRequestId: 'root-unconverged',
      rootSequence: 2,
      fanoutParentOpId: 'op-lead-open',
      author: { kind: 'bot', id: 'lead', name: 'Lead' },
      text: 'open fanout',
      createdAt: 2,
      mentioned: true,
      turns: [{ operationId: 'op-fanout', botId: 'b1', botName: 'B1', avatar: null, agent: 'pelago-direct', sessionId: 'bot-group-member-p1' }]
    })
    // 3. 10 normal settled messages (oldest ones should be pruned when cap = 5)
    for (let i = 0; i < 10; i += 1) {
      store.append({
        id: `m-normal-${i}`,
        groupId: 'g-prune',
        author: { kind: 'owner' },
        text: `msg ${i}`,
        createdAt: 10 + i,
        turns: [{ operationId: `op-n-${i}`, botId: 'b1', botName: 'B1', avatar: null, agent: 'pelago-direct', sessionId: 'bot-group-member-p1' }]
      })
    }

    const pruned = store.pruneRoomMessages('g-prune', undefined, 5)
    expect(pruned).toBe(5)
    expect(store.message('m-pending')).not.toBeNull()
    expect(store.message('m-fanout')).not.toBeNull()
    expect(store.message('m-normal-0')).toBeNull()
    expect(store.message('m-normal-9')).not.toBeNull()
    // Cascading delete cleaned bot_group_operations for pruned rows.
    expect(store.operationMessage('op-n-0')).toBeNull()
    expect(store.operationMessage('op-pending')).not.toBeNull()
  })
})
