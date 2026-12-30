// Item 9 performance & index-plan tests for O(1) latest-tool-activity journal point-read and cursor caching.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SyncDatabase from '../../sqlite/sync-database'
import { JOURNAL_DOMAIN_SCHEMA_001 } from '../../native-chat/agent-session-journal/database/journal-domain-schema-001'
import { readJournalSqlPoint } from '../../native-chat/agent-session-journal/journal-sql-point-read'
import type { StructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-host'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  clearToolActivityCacheForTests,
  readRecentSessionToolActivity
} from './pelago-delegation-live-progress'

const tempDirs: string[] = []

afterEach(() => {
  setStructuredAgentSessionHost(null)
  clearToolActivityCacheForTests()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function seedLargeJournalDb(sessionCount: number, itemsPerSession: number): {
  db: SyncDatabase
  sessionIds: string[]
} {
  const dir = mkdtempSync(join(tmpdir(), 'pelago-live-progress-perf-'))
  tempDirs.push(dir)
  const db = new SyncDatabase(join(dir, 'journal.sqlite'))
  db.exec(JOURNAL_DOMAIN_SCHEMA_001)

  const insertState = db.prepare(
    `INSERT INTO journal_chat_state (session_id, workspace_id, epoch, last_sequence, last_activity_at)
     VALUES (?, 'ws-1', 'epoch-1', ?, ?)`
  )
  const insertItem = db.prepare(
    `INSERT INTO journal_items (
      session_id, epoch, item_id, ordinal, revision, sequence, sequence_index, owner_fence, hidden, root,
      kind, lifecycle_state, live_work, payload_json
    ) VALUES (?, 'epoch-1', ?, ?, 1, ?, 0, 1, 0, 1, ?, ?, ?, ?)`
  )

  const sessionIds: string[] = []
  const now = 1_800_000_000_000
  db.exec('BEGIN')
  try {
    for (let s = 0; s < sessionCount; s += 1) {
      const sid = `sess-perf-${s}`
      sessionIds.push(sid)
      insertState.run(sid, itemsPerSession, now)
      for (let i = 1; i <= itemsPerSession; i += 1) {
        const isLast = i === itemsPerSession
        const isTool = isLast || i % 5 === 0
        const kind = isTool ? 'tool-call' : 'message'
        const isRunning = isLast && s % 2 === 0
        const lifecycleState = isRunning ? 'running' : 'completed'
        const liveWork = isRunning ? 1 : 0
        const payload = isTool
          ? JSON.stringify({
              itemId: `item-${s}-${i}`,
              sequence: i,
              observedAt: now - (itemsPerSession - i) * 100,
              body: {
                kind: 'tool-call',
                name: isLast ? 'write_to_file' : 'read_file',
                input: { TargetFile: `/workspace/report-${s}-${i}.md` },
                state: lifecycleState,
                output: 'x'.repeat(256)
              }
            })
          : JSON.stringify({
              itemId: `item-${s}-${i}`,
              sequence: i,
              observedAt: now - (itemsPerSession - i) * 100,
              body: { kind: 'message', role: 'assistant', text: `Msg ${i}` }
            })
        insertItem.run(sid, `item-${s}-${i}`, i, i, kind, lifecycleState, liveWork, payload)
      }
    }
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { db, sessionIds }
}

describe('O(1) latestToolActivity journal read & cursor cache (Item 9)', () => {
  it('uses partial indexes with zero TEMP B-TREE and reads 10 active tasks across 10,000 items in < 50ms', async () => {
    const { db, sessionIds } = seedLargeJournalDb(10, 1_000)
    try {
      // 1. Verify SQLite query plans strictly use partial indexes (no full table scan, no TEMP B-TREE).
      const planUnsettled = db
        .prepare(
          `EXPLAIN QUERY PLAN SELECT payload_json FROM journal_items INDEXED BY journal_items_unsettled
           WHERE session_id=? AND epoch=? AND hidden=0
             AND (lifecycle_state IN ('running','pending') OR live_work=1)
             AND lifecycle_state='running' AND kind='tool-call'
           ORDER BY ordinal DESC LIMIT 1`
        )
        .all('sess-perf-0', 'epoch-1')
        .map((r) => String((r as { detail?: unknown }).detail ?? ''))
        .join(' | ')
      expect(planUnsettled).toContain('journal_items_unsettled')
      expect(planUnsettled).not.toContain('TEMP B-TREE')

      const planLatest = db
        .prepare(
          `EXPLAIN QUERY PLAN SELECT payload_json FROM journal_items INDEXED BY journal_items_status_tool
           WHERE session_id=? AND epoch=? AND hidden=0 AND root=1 AND kind IN ('tool-call','diff')
           ORDER BY sequence DESC, sequence_index DESC, ordinal DESC LIMIT 1`
        )
        .all('sess-perf-1', 'epoch-1')
        .map((r) => String((r as { detail?: unknown }).detail ?? ''))
        .join(' | ')
      expect(planLatest).toContain('journal_items_status_tool')
      expect(planLatest).not.toContain('TEMP B-TREE')

      // 2. Wire a host serving all 10 sessions (10,000 items total) backed by our real SQLite point-read.
      const sequences = new Map(sessionIds.map((sid) => [sid, 1_000]))
      const sqlReadSpy = vi.fn((sid: string) => {
        const res = readJournalSqlPoint(db, {
          sessionId: sid,
          operation: { kind: 'latest-tool-activity' }
        })
        return res.kind === 'latest-tool-activity' ? res.activity : null
      })

      setStructuredAgentSessionHost({
        hasSession: (sid: string) => sequences.has(sid),
        conversation: async (sid: string) => ({
          journal: {
            cursor: () => ({ epoch: 'epoch-1', sequence: sequences.get(sid) ?? 0 }),
            reads: {
              latestToolActivity: async () => sqlReadSpy(sid)
            }
          }
        })
      } as unknown as StructuredAgentSessionHost)

      // 3. Cold pass: 10 active tasks across 10,000 items MUST finish well under 50ms.
      const coldStart = performance.now()
      const coldResults = await Promise.all(
        sessionIds.map((sid) => readRecentSessionToolActivity(sid, 'zh'))
      )
      const coldElapsedMs = performance.now() - coldStart
      expect(sqlReadSpy).toHaveBeenCalledTimes(10)
      expect(coldResults[0]?.note).toBe('正在改写 report-0-1000.md')
      expect(coldResults[9]?.note).toBe('正在改写 report-9-1000.md')
      expect(coldElapsedMs).toBeLessThan(50)

      // 4. Warm pass at identical (epoch, sequence): 0 additional SQL reads (100% cache hit)!
      const warmStart = performance.now()
      const warmResults = await Promise.all(
        sessionIds.map((sid) => readRecentSessionToolActivity(sid, 'en'))
      )
      const warmElapsedMs = performance.now() - warmStart
      expect(sqlReadSpy).toHaveBeenCalledTimes(10)
      expect(warmResults[0]?.note).toBe('Editing report-0-1000.md')
      expect(warmElapsedMs).toBeLessThan(20)

      // 5. Advancing one session's sequence invalidates ONLY that session's cache entry.
      sequences.set('sess-perf-0', 1_001)
      await readRecentSessionToolActivity('sess-perf-0', 'en')
      expect(sqlReadSpy).toHaveBeenCalledTimes(11)
    } finally {
      db.close()
    }
  })
})
