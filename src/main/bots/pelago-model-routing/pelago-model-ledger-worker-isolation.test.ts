// R2-14 verification: all 5 migrated ledger callers run strictly via bots-db-worker (0 main-thread SQLite opens)
// and pelago-pipelines-database / ZtcCardsStore unify cleanly onto openWalDatabase.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { closeBotsDbStores, handleBotsDbRequest } from '../db-worker/bots-db-worker-entry'
import { collectOperatingDigestSnapshot } from '../pelago-org/pelago-operating-digest-context'
import { openPipelineDatabase } from '../pelago-pipelines/pelago-pipelines-database'
import { ZtcCardsStore } from '../ztc-cards/ztc-cards-store'
import { resolveSmartHandoffCheckpoint } from './pelago-handoff-checkpoint'
import { evaluateLayeredBotBudgetStatus } from './pelago-layered-budget'
import { isBotBudgetHardLocked } from './pelago-model-budget'
import * as ledgerSingleton from './pelago-model-ledger-singleton'
import {
  bindHostModelLedgerWorker,
  closeHostModelLedgerStore,
  getHostModelLedgerRemote
} from './pelago-model-ledger-store'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

beforeEach(() => {
  vi.restoreAllMocks()
})

afterEach(() => {
  bindHostModelLedgerWorker(null)
  closeHostModelLedgerStore()
  closeBotsDbStores()
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

describe('R2-14 bots-db-worker model ledger isolation & WAL unification', () => {
  it('routes budget, digest, checkpoint, and session spend strictly through bots-db-worker with 0 main-thread opens', async () => {
    const dir = makeTempDir('pelago-r2-14-worker-')
    const dbPath = join(dir, 'pelago-model-ledger.sqlite')
    const recordedOps: string[] = []
    let nextId = 1

    bindHostModelLedgerWorker({
      call: async (store, _path, op, args) => {
        recordedOps.push(`${store}.${op}`)
        const res = handleBotsDbRequest({ id: nextId++, store, path: dbPath, op, args })
        if (!res.ok) {
          throw new Error(res.error)
        }
        return res.value
      }
    })

    // Fail-fast guard must refuse direct main-thread SQLite opens when worker is bound.
    expect(() => ledgerSingleton.getHostModelLedgerStore(dir)).toThrow(/bots-db-worker is bound/i)

    const mainThreadSpy = vi.spyOn(ledgerSingleton, 'getHostModelLedgerStore')
    const now = Date.now()
    const remote = getHostModelLedgerRemote(dir)

    await remote.recordUsageEvent({
      id: 'ev-r2-14-1',
      botId: 'bot-alpha',
      deptId: 'dept-eng',
      sessionId: 'sess-pipe-1',
      agent: 'pelago-direct',
      model: 'openai/gpt-4o-mini',
      tier: 'economy',
      billingKind: 'api',
      quotaWeight: 0.3,
      inputTokens: 1_000,
      outputTokens: 500,
      costUsd: 6.5,
      costBasis: 'measured',
      routingSource: 'user',
      createdAt: now
    })

    // 1. evaluateLayeredBotBudgetStatus uses single-pass readAllSpendTotalsSnapshot via worker.
    const bot = {
      id: 'bot-alpha',
      name: 'Alpha',
      agent: 'pelago-direct',
      org: { role: 'member', departmentId: 'dept-eng' }
    } as unknown as Bot
    const departments: PelagoDepartmentRecord[] = [
      {
        deptId: 'dept-eng',
        name: 'Engineering',
        kind: 'department',
        kindLabel: null,
        parentDeptId: null,
        headBotId: null,
        charter: null,
        accentToken: 'primary',
        linkedGroupId: null,
        autoSyncChannel: false,
        sortOrder: 0,
        modelPolicy: { budget: { dailyHardUsd: 5 } },
        createdAt: now,
        updatedAt: now
      }
    ]
    const layered = await evaluateLayeredBotBudgetStatus({
      bot,
      companyPolicy: { budget: { dailyHardUsd: 50 } },
      departments,
      allBots: [bot],
      now
    })
    expect(layered.hardLocked).toBe(true)
    expect(layered.reasons.some((r) => r.includes('[Dept: Engineering]'))).toBe(true)
    expect(recordedOps).toContain('modelLedger.readAllSpendTotalsSnapshot')

    // 2. isBotBudgetHardLocked runs via worker.
    expect(await isBotBudgetHardLocked('bot-alpha', { dailyHardUsd: 5 })).toBe(true)
    expect(await isBotBudgetHardLocked('bot-alpha', { dailyHardUsd: 10 })).toBe(false)
    expect(recordedOps).toContain('modelLedger.readBotSpendTotals')

    // 3. Delegation step session spend read runs via worker.
    const sessionSpend = await getHostModelLedgerRemote().readSessionSpendUsd('sess-pipe-1', now - 1000)
    expect(sessionSpend).toBeCloseTo(6.5, 4)
    expect(recordedOps).toContain('modelLedger.readSessionSpendUsd')
    const used = await getHostModelLedgerRemote().readSessionUsage('sess-pipe-1', now - 1000, now + 1000)
    expect(used).toMatchObject({ calls: expect.any(Number), costUsd: expect.closeTo(6.5, 4) })
    expect(used!.calls).toBeGreaterThan(0)
    expect(await getHostModelLedgerRemote().readSessionUsage('sess-pipe-1', 0, now - 1000)).toMatchObject({ calls: 0, model: null })

    // 4. Operating digest context summarizes company FinOps via worker.
    const fakeRuntime = {
      bots: { enabled: () => true, list: () => [bot] },
      pelagoOrg: {
        listDepartments: async () => departments,
        listDelegations: async () => [],
        listProposals: async () => []
      },
      botCards: { list: async () => [] },
      pelagoPipelines: {
        listDefinitions: async () => [],
        listRuns: async () => []
      },
      ztcEvents: {
        engine: { listEvents: async () => [], listRules: async () => [] },
        webhook: { status: async () => null }
      }
    } as never
    const digestSnap = await collectOperatingDigestSnapshot(fakeRuntime, 'daily', now)
    expect(digestSnap.finops?.totalCalls).toBe(1)
    expect(digestSnap.finops?.measuredCostUsd).toBeCloseTo(6.5, 4)
    expect(recordedOps).toContain('modelLedger.summarizeUsage')

    // 5. Tier 3 handoff checkpoint reads and writes cache via worker.
    const runner = vi.fn(async () => ({
      text: JSON.stringify({
        goals: ['Ship R2-14'],
        decisions: ['Use worker remote'],
        modifiedFiles: ['src/a.ts'],
        openTodos: [],
        constraints: [],
        latestState: 'Ready for verification'
      }),
      modelUsed: 'economy-mini'
    }))
    const firstCkpt = await resolveSmartHandoffCheckpoint({
      sessionId: 'sess-ckpt-1',
      epoch: 'ep-1',
      throughSequence: 42,
      isDelta: false,
      truncated: true,
      messageCount: 50,
      excerptText: 'conversation text',
      modifiedFiles: ['src/a.ts'],
      runner
    })
    expect(firstCkpt?.fromCache).toBe(false)
    expect(runner).toHaveBeenCalledTimes(1)

    const cachedCkpt = await resolveSmartHandoffCheckpoint({
      sessionId: 'sess-ckpt-1',
      epoch: 'ep-1',
      throughSequence: 42,
      isDelta: false,
      truncated: true,
      messageCount: 50,
      excerptText: 'conversation text',
      modifiedFiles: ['src/a.ts'],
      runner
    })
    expect(cachedCkpt?.fromCache).toBe(true)
    expect(runner).toHaveBeenCalledTimes(1)
    expect(recordedOps).toContain('modelLedger.saveHandoffCheckpoint')
    expect(recordedOps).toContain('modelLedger.getHandoffCheckpoint')

    // Strictly ZERO direct main-thread getHostModelLedgerStore() calls across all flows!
    expect(mainThreadSpy).toHaveBeenCalledTimes(0)
  })

  it('opens pipeline and cards databases via shared openWalDatabase with WAL mode and user_version migration', () => {
    const dir = makeTempDir('pelago-r2-14-wal-')
    const pipePath = join(dir, 'pipelines.sqlite')
    const cardsPath = join(dir, 'cards.sqlite')

    const pipeDb = openPipelineDatabase(pipePath)
    try {
      expect(String(pipeDb.pragma('journal_mode', { simple: true })).toLowerCase()).toBe('wal')
      expect(
        pipeDb
          .prepare("SELECT 1 FROM pipeline_data_migrations WHERE name = 'v0125-approval-consistency'")
          .get()
      ).toBeTruthy()
    } finally {
      pipeDb.close()
    }

    const cardsStore = ZtcCardsStore.open(cardsPath)
    try {
      const saved = cardsStore.upsert({
        ownerBotId: '__shared__',
        cardId: 'card-wal-1',
        title: 'WAL Health',
        blocks: [{ type: 'markdown', content: 'ok' }]
      })
      expect(saved.cardId).toBe('card-wal-1')
      expect(cardsStore.get('__shared__', 'card-wal-1')?.title).toBe('WAL Health')
    } finally {
      cardsStore.dispose()
    }
  })
})
