// One database whose check overruns its time, with the real client, queue, thread handler and real database files. Its
// thread takes a moment to end, as it does while SQLite is still reading.
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoDiscoveredDatabase } from '../../sqlite/pelago-storage-discovery'
import SyncDatabase from '../../sqlite/sync-database'
import { inProcessWorker } from '../../worker-threads/in-process-worker.test-fixture'
import { healthCheckTimeMs } from '../db-worker/bots-db-health-check-time'
import { BotsDbWorkerClient } from '../db-worker/bots-db-worker-client'
import { handleBotsDbRequest } from '../db-worker/bots-db-worker-entry'
import type { BotsDbWorkerRequest } from '../db-worker/bots-db-worker-protocol'
import { runRestartCheckDatabases } from './pelago-restart-check-db-findings'

const ENDS_AFTER_MS = 300
let dir = ''
let checks: BotsDbWorkerClient
let seen: { name: string; timeBudgetMs?: number }[] = []
let slow = ''

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  dir = mkdtempSync(join(tmpdir(), 'pelago-slow-check-'))
  seen = []
  slow = ''
  const thread = inProcessWorker<BotsDbWorkerRequest>(handleBotsDbRequest)
  thread.controls.hangsOn = ({ args }) => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only health checks are asked here.
    const [entry, options] = args as [PelagoDiscoveredDatabase, { timeBudgetMs?: number }]
    seen.push({ name: entry.name, timeBudgetMs: options.timeBudgetMs })
    return entry.name === slow
  }
  checks = new BotsDbWorkerClient(() => {
    const worker = thread.factory()
    const end = worker.terminate.bind(worker)
    worker.terminate = async () => {
      await new Promise((done) => setTimeout(done, ENDS_AFTER_MS))
      return end()
    }
    return worker
  })
})
afterEach(() => {
  checks.dispose()
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const database = (name: string, rows: number): PelagoDiscoveredDatabase => {
  const path = join(dir, name)
  const db = new SyncDatabase(path)
  db.exec('PRAGMA user_version = 1; CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)')
  for (let at = 0; at < rows; at += 1) {
    db.prepare('INSERT INTO notes (body) VALUES (?)').run('x'.repeat(3000))
  }
  db.close()
  return { path, name, category: 'other', bytes: statSync(path).size }
}
const check = (entries: PelagoDiscoveredDatabase[]) => {
  const { healthCheck } = new BotsDbWorkerClient(() => {
    throw new Error('the thread of the records is not asked')
  }).storage(checks)
  return runRestartCheckDatabases({
    discoverDatabases: async () => entries,
    checkDatabase: (entry) => healthCheck(entry, entry.name === slow ? { timeBudgetMs: -1_500 } : undefined),
    isDisposed: () => false,
    now: () => Date.now(),
    checkedAt: 1,
    logWarn: () => {}
  })
}

describe('a database whose check takes too long', () => {
  it('is the only one that is named, and every other one is looked at', async () => {
    const entries = [database('a.sqlite', 1), database('slow.sqlite', 2), database('b.sqlite', 60), database('c.sqlite', 90)]
    slow = 'slow.sqlite'
    const { skipped, unchecked } = await check(entries)
    expect(skipped.map(({ name, reason }) => [name, reason])).toEqual([['slow.sqlite', 'timeout']])
    expect(unchecked).toHaveLength(1)
    expect(seen.map(({ name }) => name)).toEqual(['a.sqlite', 'slow.sqlite', 'b.sqlite', 'c.sqlite'])
  })

  it('comes after the small ones and gets time by its size', async () => {
    const big = { ...database('big.sqlite', 1), bytes: 284 * 1024 * 1024 }
    expect(await check([big, database('small.sqlite', 1)])).toMatchObject({ skipped: [], unchecked: [] })
    expect(seen.map(({ name }) => name)).toEqual(['small.sqlite', 'big.sqlite'])
    expect(seen[1]!.timeBudgetMs).toBeGreaterThan(20_000)
    expect(seen[0]!.timeBudgetMs).toBeLessThan(3_000)
    expect(healthCheckTimeMs(5 * 1024 ** 3)).toBe(30_000)
  })
})
