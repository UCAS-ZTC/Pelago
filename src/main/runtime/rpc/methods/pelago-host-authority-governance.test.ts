// End-to-end host-side authority tests for Task B (Items 3 & 4):
// - Own vs others' card / artifact / shared-memory / workflow / event-rule mutations
// - Shared-memory self-forget undoability (BotMemoryHistory + audit rollback)
// - `event emit` custom allowed, reserved refused, privileged-rule & chained-rule blocking
// - Non-owner turns, paused bots, look-around runs, and spoofed botToken / callerSessionId refused
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import { parseBotMemoryFacts } from '../../../../shared/bot-memory-lines'
import type { PelagoGovernancePolicy } from '../../../../shared/ztc-bots/pelago-org-schema'
import type { PelagoPipelineDefinition } from '../../../../shared/ztc-bots/pelago-pipeline-contract'
import { ZTC_SHARED_MEMORY_BOT_ID } from '../../../../shared/ztc-bots/ztc-shared-bot-contract'
import type { ZtcEventRule } from '../../../../shared/ztc-events/ztc-event-types'
import type * as BotHomeMod from '../../../bots/bot-home'
import { localBotHomeFilesystem } from '../../../bots/bot-home'
import { createBotMemoryHistory } from '../../../bots/bot-memory-history'
import { createBotMemoryRecord } from '../../../bots/bot-memory-record'
import { ZtcEventEngine } from '../../../bots/ztc-events/ztc-event-engine'
import { isPipelineDefinitionPrivileged } from '../../../bots/ztc-events/ztc-event-bot-emit-guard'
import { ZtcEventsStore } from '../../../bots/ztc-events/ztc-events-store'
import { ZTC_EVENTS_SCHEMA_VERSION } from '../../../bots/ztc-events/ztc-events-store-ops'
import { checkPelagoSqliteDatabaseHealth } from '../../../sqlite/pelago-sqlite-health-check'
import SyncDatabase from '../../../sqlite/sync-database'
import type { RpcContext } from '../core'
import { attachBotCliAuthToContext } from '../server/bot-cli-auth-tokens'
import { BOT_MEMORY_METHODS } from './bots-memory'
import { PELAGO_ARTIFACTS_METHODS } from './pelago-artifacts-methods'
import { PELAGO_PIPELINE_SCHEDULE_METHODS } from './pelago-pipeline-schedule-methods'
import { ZTC_BOTS_CARDS_METHODS } from './ztc-bots-cards'
import { ZTC_BOTS_SHARED_MEMORY_METHODS } from './ztc-bots-shared-memory'
import { ZTC_EVENT_RULE_METHODS } from './ztc-events-rule-methods'
import { ZTC_EVENTS_METHODS } from './ztc-events'

const mocks = vi.hoisted(() => ({
  turnFor: 'owner' as 'owner' | 'someone_else' | 'none',
  policy: 'balanced' as PelagoGovernancePolicy,
  ownerIsAsking: false,
  botsRoot: ''
}))

vi.mock('../../../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => ({
    deps: {
      store: {
        listConversations: () => [],
        listRecords: () => [],
        getConversation: (sessionId: string) => {
          const map: Record<string, string> = {
            'sess-chief': 'folder:fw-chief',
            'sess-bot-a': 'folder:fw-bot-a',
            'sess-bot-b': 'folder:fw-bot-b',
            'sess-bot-paused': 'folder:fw-bot-paused'
          }
          const ws = map[sessionId]
          return ws ? { location: { workspaceId: ws } } : undefined
        }
      }
    }
  })
}))

vi.mock('../../../bots/bot-turn-for', () => ({
  sameSession: (a: string, b: string) => a === b,
  botTurnFor: vi.fn(async () => mocks.turnFor)
}))

vi.mock('../../../bots/pelago-org/pelago-unattended-work', () => ({
  ownerIsAskingInChat: () => mocks.ownerIsAsking
}))

vi.mock('../../../bots/ztc-shared/ztc-shared-defaults-and-skills', () => ({
  readZtcSharedDefaults: vi.fn(async () => ({ governancePolicy: mocks.policy }))
}))

vi.mock('../../../bots/bot-home', async (importOriginal) => {
  const actual = await importOriginal<typeof BotHomeMod>()
  return {
    ...actual,
    botsRootFolder: () => mocks.botsRoot || actual.botsRootFolder()
  }
})

vi.mock('../../../bots/memory-index/shared-memory-derived-index', () => ({
  searchSharedBrainDerivedMemory: vi.fn(async () => null),
  syncSharedBrainDerivedMemoryIndex: vi.fn(async () => undefined)
}))

function makeBot(id: string, name: string, overrides: Partial<Bot> = {}): Bot {
  return {
    id,
    name,
    hostId: 'local',
    folder: id,
    folderWorkspaceId: `fw-${id}`,
    agent: 'pelago-direct',
    avatar: null,
    chatSessionId: `sess-${id}`,
    paused: false,
    members: [],
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    slack: null,
    linear: null,
    github: null,
    org: { role: 'member', managerBotId: 'chief' },
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

const CHIEF = makeBot('chief', 'Chief', { org: { role: 'chief', managerBotId: null } })
const BOT_A = makeBot('bot-a', 'Alice')
const BOT_B = makeBot('bot-b', 'Bob')
const PAUSED = makeBot('bot-paused', 'Paused', { paused: true })
const ALL_BOTS = [CHIEF, BOT_A, BOT_B, PAUSED]

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function botContext(runtime: unknown, sessionId: string): RpcContext {
  const ctx = {
    runtime,
    caller: { kind: 'local-cli' as const }
  } as unknown as RpcContext
  attachBotCliAuthToContext(ctx, { kind: 'session', sessionId })
  return ctx
}

function createInMemoryHistory(): ReturnType<typeof createBotMemoryHistory> {
  const files = new Map<string, string>()
  return createBotMemoryHistory({
    read: async (botId) => files.get(botId) ?? null,
    write: async (botId, text) => {
      if (text === null) {
        files.delete(botId)
      } else {
        files.set(botId, text)
      }
    },
    bots: async () => [...files.keys()]
  })
}

function asAsyncEventsStore(store: ZtcEventsStore) {
  return new Proxy(store, {
    get(target, prop) {
      const value = Reflect.get(target, prop)
      return typeof value === 'function'
        ? (...args: unknown[]) => Promise.resolve(value.apply(target, args))
        : value
    }
  }) as never
}

function ownerContext(runtime: unknown): RpcContext {
  return {
    runtime,
    caller: { kind: 'desktop' as const }
  } as unknown as RpcContext
}

beforeEach(() => {
  mocks.turnFor = 'owner'
  mocks.policy = 'balanced'
  mocks.ownerIsAsking = false
})

afterEach(() => {
  mocks.botsRoot = ''
})

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('Item 3: self-owned resource removal & undo with host authority checks', () => {
  it('cards: bot removes own card, refused on another bot card, non-owner turn, and spoofed session', async () => {
    const removeCard = ZTC_BOTS_CARDS_METHODS.find((m) => m.name === 'bots.cards.remove')!
    const removedCalls: [string, string][] = []
    const cards = new Map<string, { ownerBotId: string; cardId: string; updatedByBotId: string | null }>([
      ['bot-a/c-own', { ownerBotId: 'bot-a', cardId: 'c-own', updatedByBotId: 'bot-a' }],
      ['bot-b/c-bob', { ownerBotId: 'bot-b', cardId: 'c-bob', updatedByBotId: 'bot-b' }],
      ['shared/c-owner', { ownerBotId: 'shared', cardId: 'c-owner', updatedByBotId: null }]
    ])
    const runtime = {
      bots: { enabled: () => true, list: () => ALL_BOTS },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      getSessionTabBySessionId: () => undefined,
      getSession: () => undefined,
      botCards: {
        get: async (ownerBotId: string, cardId: string) => cards.get(`${ownerBotId}/${cardId}`) ?? null,
        remove: async (ownerBotId: string, cardId: string) => {
          removedCalls.push([ownerBotId, cardId])
          return cards.delete(`${ownerBotId}/${cardId}`)
        }
      }
    }

    const ctxA = botContext(runtime, 'sess-bot-a')
    expect(await removeCard.handler({ cardId: 'c-own' } as never, ctxA)).toEqual({ removed: true })
    expect(removedCalls).toEqual([['bot-a', 'c-own']])

    await expect(
      removeCard.handler({ cardId: 'c-bob', ownerBotId: 'bot-b' } as never, ctxA)
    ).rejects.toThrow(/own dashboard cards/i)
    await expect(
      removeCard.handler({ cardId: 'c-owner', shared: true } as never, ctxA)
    ).rejects.toThrow(/company settings/i)
    await expect(
      removeCard.handler({ cardId: 'c-own', callerSessionId: 'sess-bot-b' } as never, ctxA)
    ).rejects.toThrow(/does not match/i)

    mocks.turnFor = 'someone_else'
    await expect(removeCard.handler({ cardId: 'c-own' } as never, ctxA)).rejects.toThrow(
      /acting for the owner/i
    )
  })

  it('artifacts: bot removes own artifact, refused on other/owner artifact, paused, look-around, non-owner turn, and spoofed session', async () => {
    const removeArtifact = PELAGO_ARTIFACTS_METHODS.find((m) => m.name === 'pelago.artifacts.remove')!
    const artifacts = new Map<string, { artifactId: string; producerBotId: string | null }>([
      ['art-a', { artifactId: 'art-a', producerBotId: 'bot-a' }],
      ['art-b', { artifactId: 'art-b', producerBotId: 'bot-b' }],
      ['art-owner', { artifactId: 'art-owner', producerBotId: null }]
    ])
    let lookSession: string | null = null
    const runtime = {
      bots: { enabled: () => true, list: () => ALL_BOTS },
      lookAround: {
        botOfLook: (sid: string) => (sid === lookSession ? BOT_A : null),
        botOfTidyUp: () => null
      },
      pelagoArtifacts: {
        get: async (id: string) => artifacts.get(id) ?? null,
        remove: async (id: string) => artifacts.delete(id)
      }
    }

    const ctxA = botContext(runtime, 'sess-bot-a')
    expect(await removeArtifact.handler({ artifactId: 'art-a' } as never, ctxA)).toEqual({
      removed: true
    })

    // Cannot remove Bob's or Owner's artifact
    await expect(
      removeArtifact.handler({ artifactId: 'art-b' } as never, ctxA)
    ).rejects.toThrow(/artifacts they produced/i)
    await expect(
      removeArtifact.handler({ artifactId: 'art-owner' } as never, ctxA)
    ).rejects.toThrow(/artifacts they produced/i)

    // Spoofed callerSessionId rejected
    await expect(
      removeArtifact.handler({ artifactId: 'art-b', callerSessionId: 'sess-bot-b' } as never, ctxA)
    ).rejects.toThrow(/does not match/i)

    // Non-owner turn rejected
    artifacts.set('art-a2', { artifactId: 'art-a2', producerBotId: 'bot-a' })
    mocks.turnFor = 'someone_else'
    await expect(
      removeArtifact.handler({ artifactId: 'art-a2' } as never, ctxA)
    ).rejects.toThrow(/acting for the owner/i)

    // Look-around rejected
    mocks.turnFor = 'owner'
    lookSession = 'sess-bot-a'
    await expect(
      removeArtifact.handler({ artifactId: 'art-a2' } as never, ctxA)
    ).rejects.toThrow(/look-around/i)

    // Paused bot rejected
    lookSession = null
    artifacts.set('art-p', { artifactId: 'art-p', producerBotId: 'bot-paused' })
    await expect(
      removeArtifact.handler({ artifactId: 'art-p' } as never, botContext(runtime, 'sess-bot-paused'))
    ).rejects.toThrow(/Paused/i)
  })

  it('shared memory forget & undo: member deletes own line directly with undo history & audit, while non-own line routes through shared_memory.edit', async () => {
    mocks.botsRoot = makeTempDir('pelago-shared-self-')
    const addMethod = ZTC_BOTS_SHARED_MEMORY_METHODS.find((m) => m.name === 'bots.shared.memory.add')!
    const forgetMethod = ZTC_BOTS_SHARED_MEMORY_METHODS.find(
      (m) => m.name === 'bots.shared.memory.forget'
    )!
    const undoMethod = ZTC_BOTS_SHARED_MEMORY_METHODS.find((m) => m.name === 'bots.shared.memory.undo')!
    const memory = createBotMemoryRecord(localBotHomeFilesystem, createInMemoryHistory())
    const audits: { action: string; beforeJson?: string | null; summary: string }[] = []
    const proposals: { action: string; summary: string }[] = []
    const runtime = {
      bots: {
        enabled: () => true,
        assertEnabled: () => {},
        list: () => ALL_BOTS,
        memory
      },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
      notifyBotsChanged: () => {},
      pelagoArtifacts: { unlinkMemoryProvenance: vi.fn(async () => true) },
      pelagoOrg: {
        listDepartments: async () => [],
        findActiveDelegationForSession: async () => null,
        recordAudit: async (entry: { action: string; beforeJson?: string | null; summary: string }) => {
          audits.push(entry)
          return entry
        },
        createProposal: async (p: { action: string; summary: string }) => {
          proposals.push(p)
          return { proposalId: `P-${proposals.length}`, ...p }
        }
      }
    }

    // Seed: Owner writes one fact; Chief writes one fact (owner asking in chat); Alice writes one fact.
    await addMethod.handler({ text: 'Company rule by owner' } as never, ownerContext(runtime))
    mocks.ownerIsAsking = true
    await addMethod.handler({ text: 'Note by Bob', botId: 'bot-b' } as never, botContext(runtime, 'sess-chief'))
    mocks.ownerIsAsking = false
    // Simulate Alice's own authored line (written under a prior grant or direct memory write)
    const { addZtcSharedMemoryFact, readZtcSharedSnapshot } = await import(
      '../../../bots/ztc-shared/ztc-shared-bot-store'
    )
    await addZtcSharedMemoryFact(memory, {
      text: 'Alice store inventory checked',
      sourceLabel: 'Alice',
      by: { kind: 'bot', sessionId: 'sess-bot-a' }
    })

    const ctxA = botContext(runtime, 'sess-bot-a')

    // 1. Alice (plain member) deletes HER OWN line directly in balanced mode
    const resOwn = await forgetMethod.handler(
      { fact: 'Alice store inventory checked' } as never,
      ctxA
    )
    expect(resOwn).toEqual({ forgot: true, fact: expect.stringContaining('Alice store inventory checked') })
    const afterForget = await readZtcSharedSnapshot()
    expect(parseBotMemoryFacts(afterForget.memory).map((f) => f.text)).not.toContain(
      'Alice store inventory checked'
    )
    // Guaranteed undoable: recorded in BotMemoryHistory AND governance audit beforeJson!
    expect(audits.some((a) => a.summary.includes('Forgot own shared memory fact') && Boolean(a.beforeJson))).toBe(true)
    const historyRows = await memory.history(ZTC_SHARED_MEMORY_BOT_ID)
    const forgetRow = historyRows.find((r) =>
      r.change.removed.some((l) => l.line.includes('Alice store inventory checked'))
    )
    expect(forgetRow).toBeDefined()

    // 2. Alice can undo her own forget history entry directly in balanced mode
    const resUndo = await undoMethod.handler({ id: forgetRow!.id } as never, ctxA)
    expect(resUndo).toEqual({ undone: true })
    const afterUndo = await readZtcSharedSnapshot()
    expect(parseBotMemoryFacts(afterUndo.memory).map((f) => f.text)).toContain(
      'Alice store inventory checked'
    )

    // 3. Alice CANNOT forget the owner's line or Chief's/Bob's line (routed through shared_memory.edit -> denied for member)
    await expect(
      forgetMethod.handler({ fact: 'Company rule by owner' } as never, ctxA)
    ).rejects.toThrow(/company settings/i)
    await expect(
      forgetMethod.handler({ fact: 'Note by Bob' } as never, ctxA)
    ).rejects.toThrow(/company settings/i)

    // 4. In strict (approval) mode, even own line goes through shared_memory.edit (Chief gets proposal, member refused)
    mocks.policy = 'approval'
    await expect(
      forgetMethod.handler({ fact: 'Alice store inventory checked' } as never, ctxA)
    ).rejects.toThrow(/company settings/i)
    const chiefApproval = (await forgetMethod.handler(
      { fact: 'Company rule by owner' } as never,
      botContext(runtime, 'sess-chief')
    )) as { forgot: boolean; pendingApproval?: boolean }
    expect(chiefApproval.forgot).toBe(false)
    expect(chiefApproval.pendingApproval).toBe(true)

    // 5. Non-owner turn & spoofed callerSessionId refused
    mocks.policy = 'balanced'
    mocks.turnFor = 'someone_else'
    await expect(
      forgetMethod.handler({ fact: 'Alice store inventory checked' } as never, ctxA)
    ).rejects.toThrow(/externally triggered/i)

    mocks.turnFor = 'owner'
    await expect(
      forgetMethod.handler(
        { fact: 'Alice store inventory checked', callerSessionId: 'sess-bot-b' } as never,
        ctxA
      )
    ).rejects.toThrow(/does not match/i)
  })

  it('workflows: member deletes own unused workflow directly, proposes when used by others, refused on others workflow', async () => {
    const deleteMethod = PELAGO_PIPELINE_SCHEDULE_METHODS.find(
      (m) => m.name === 'pelago.pipelines.delete'
    )!
    const makeDef = (id: string, ownerBotId: string | null, botTarget: string): PelagoPipelineDefinition => ({
      pipelineId: id,
      name: `Flow ${id}`,
      description: '',
      version: 1,
      enabled: true,
      ownerBotId,
      defaultState: {},
      maxTotalCostUsd: 5,
      maxDurationMs: 60_000,
      maxConcurrentRuns: 1,
      cooldownMs: 0,
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'step-1',
            kind: 'agent_step',
            title: 'Do work',
            botTarget,
            promptTemplate: 'run'
          }
        ]
      },
      createdAt: 1,
      updatedAt: 1
    })

    const defs: PelagoPipelineDefinition[] = [
      makeDef('pipe-own-unused', 'bot-a', 'bot-a'),
      makeDef('pipe-own-used', 'bot-a', 'bot-a'),
      makeDef('pipe-own-waiting', 'bot-a', 'bot-a'),
      makeDef('pipe-bob', 'bot-b', 'bot-b')
    ]
    const runsByPipeline: Record<string, { status: string; initiatedByBotId: string | null }[]> = {
      'pipe-own-unused': [],
      'pipe-own-used': [{ status: 'completed', initiatedByBotId: 'bot-b' }],
      'pipe-own-waiting': [{ status: 'input-required', initiatedByBotId: 'bot-a' }],
      'pipe-bob': []
    }
    const deletedIds: string[] = []
    const proposals: { action: string; targetId: string }[] = []
    const runtime = {
      bots: { enabled: () => true, list: () => ALL_BOTS },
      notifyBotsChanged: () => {},
      pelagoA2a: { isPipelineExposed: async () => false },
      ztcEvents: { engine: { listRules: async () => [] } },
      pelagoPipelines: {
        listDefinitions: async () => defs,
        listRuns: async ({ pipelineId }: { pipelineId?: string }) =>
          pipelineId ? (runsByPipeline[pipelineId] ?? []) : [],
        syncSchedule: async () => {},
        store: () => ({
          deleteDefinition: async (id: string) => {
            deletedIds.push(id)
            return true
          }
        })
      },
      pelagoOrg: {
        listDepartments: async () => [],
        findActiveDelegationForSession: async () => null,
        recordAudit: async () => ({}),
        createProposal: async (p: { action: string; targetId: string }) => {
          proposals.push(p)
          return { proposalId: `P-${proposals.length}`, ...p }
        }
      }
    }

    const ctxA = botContext(runtime, 'sess-bot-a')

    // 1. Own unused plain workflow -> deleted directly in balanced mode
    const resOwn = await deleteMethod.handler({ pipelineId: 'pipe-own-unused' } as never, ctxA)
    expect(resOwn).toEqual({ removed: true, proposed: false })
    expect(deletedIds).toEqual(['pipe-own-unused'])

    // 2. Own workflow used by another bot -> raises matter approval proposal (`pipeline.delete`)
    const resUsed = (await deleteMethod.handler(
      { pipelineId: 'pipe-own-used' } as never,
      ctxA
    )) as { removed: boolean; proposed: boolean; proposal?: { action: string } }
    expect(resUsed.removed).toBe(false)
    expect(resUsed.proposed).toBe(true)
    expect(resUsed.proposal?.action).toBe('pipeline.delete')

    // A run of it waits for an answer right now -> asks as well
    const resWaiting = (await deleteMethod.handler(
      { pipelineId: 'pipe-own-waiting' } as never,
      ctxA
    )) as { removed: boolean; proposed: boolean }
    expect(resWaiting).toMatchObject({ removed: false, proposed: true })

    // 3. Another bot's workflow -> refused
    await expect(
      deleteMethod.handler({ pipelineId: 'pipe-bob' } as never, ctxA)
    ).rejects.toThrow(/not authorized/i)

    // 4. Approval mode -> even own unused workflow queues proposal
    mocks.policy = 'approval'
    const resStrict = (await deleteMethod.handler(
      { pipelineId: 'pipe-own-unused' } as never,
      ctxA
    )) as { removed: boolean; proposed: boolean }
    expect(resStrict.removed).toBe(false)
    expect(resStrict.proposed).toBe(true)

    // 5. Non-owner turn refused
    mocks.policy = 'balanced'
    mocks.turnFor = 'someone_else'
    await expect(
      deleteMethod.handler({ pipelineId: 'pipe-own-unused' } as never, ctxA)
    ).rejects.toThrow(/externally triggered/i)
  })

  it('event rules & SQLite v1 migration: member edits/deletes own rule directly, proposes on owner-created rule, refused on other bot rule', async () => {
    const dbDir = makeTempDir('pelago-events-mig-')
    const dbPath = join(dbDir, 'ztc-events.sqlite')

    // Create a legacy v0 ztc-events.sqlite without `created_by_bot_id` and seed an owner-created rule
    const legacy = new SyncDatabase(dbPath)
    legacy.exec(`
      CREATE TABLE event_rules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        event_types_json TEXT NOT NULL,
        match_mode TEXT NOT NULL DEFAULT 'all',
        max_depth INTEGER NOT NULL DEFAULT 6,
        cooldown_ms INTEGER NOT NULL DEFAULT 0,
        routes_json TEXT NOT NULL,
        failure_count INTEGER NOT NULL DEFAULT 0,
        circuit_broken INTEGER NOT NULL DEFAULT 0,
        tripped_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)
    legacy
      .prepare(
        `INSERT INTO event_rules VALUES ('rule-owner', 'Owner Rule', NULL, 1, '["sales.checked"]', 'all', 6, 0, ?, 0, 0, NULL, 1, 1)`
      )
      .run(
        JSON.stringify([
          { id: 'r1', name: 'Wake Alice', action: { kind: 'wake_bot', botId: 'bot-a', promptTemplate: 'check' } }
        ])
      )
    legacy.close()

    const store = ZtcEventsStore.open(dbPath)
    try {
      const health = checkPelagoSqliteDatabaseHealth({
        path: dbPath,
        name: 'ztc-events.sqlite',
        category: 'bot-runtime'
      })
      expect(health.storedUserVersion).toBe(ZTC_EVENTS_SCHEMA_VERSION)
      expect(health.schemaNewer).toBe(false)
      expect(health.integrityErrors).toEqual([])
      expect(store.getRule('rule-owner')?.createdByBotId).toBeNull()

      const engine = new ZtcEventEngine({
        store: () => asAsyncEventsStore(store),
        botCards: { upsert: vi.fn() as never, patchPoint: vi.fn() as never },
        wakeBot: vi.fn(async () => 'ok'),
        runAutomation: vi.fn(async () => 'ok'),
        runCommand: vi.fn(async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false })),
        notifyChanged: () => {}
      })

      // Seed Bob's rule (waking Bob)
      await engine.upsertRule({
        id: 'rule-bob',
        name: 'Bob Rule',
        eventTypes: ['sales.checked'],
        routes: [{ id: 'rb', name: 'Wake Bob', action: { kind: 'wake_bot', botId: 'bot-b', promptTemplate: 'hi' } }],
        createdByBotId: 'bot-b'
      })

      const proposals: { action: string; targetId: string }[] = []
      const runtime = {
        bots: { enabled: () => true, list: () => ALL_BOTS },
        ztcEvents: { engine },
        pelagoPipelines: { listDefinitions: async () => [] },
        pelagoOrg: {
          listDepartments: async () => [],
          findActiveDelegationForSession: async () => null,
          recordAudit: async () => ({}),
          createProposal: async (p: { action: string; targetId: string }) => {
            proposals.push(p)
            return { proposalId: `P-${proposals.length}`, ...p }
          }
        }
      }

      const upsertRule = ZTC_EVENT_RULE_METHODS.find((m) => m.name === 'events.rules.upsert')!
      const toggleRule = ZTC_EVENT_RULE_METHODS.find((m) => m.name === 'events.rules.toggle')!
      const deleteRule = ZTC_EVENT_RULE_METHODS.find((m) => m.name === 'events.rules.delete')!
      const ctxA = botContext(runtime, 'sess-bot-a')

      // 1. Alice creates a new self-only rule while owner is asking -> stamps createdByBotId = 'bot-a'
      mocks.ownerIsAsking = true
      const created = (await upsertRule.handler(
        {
          id: 'rule-alice',
          name: 'Alice Rule',
          eventTypes: ['sales.checked'],
          routes: [{ id: 'ra', name: 'Wake Alice', action: { kind: 'wake_bot', botId: 'bot-a', promptTemplate: 'hi' } }]
        } as never,
        ctxA
      )) as { rule: ZtcEventRule; pendingApproval?: boolean }
      expect(created.pendingApproval).toBeUndefined()
      expect(created.rule.createdByBotId).toBe('bot-a')

      // 2. Later turn (ownerIsAsking = false): Alice toggles and deletes HER OWN rule directly in balanced mode
      mocks.ownerIsAsking = false
      const toggledOwn = (await toggleRule.handler(
        { id: 'rule-alice', enabled: false } as never,
        ctxA
      )) as { rule: ZtcEventRule; pendingApproval?: boolean }
      expect(toggledOwn.pendingApproval).toBeUndefined()
      expect(toggledOwn.rule.enabled).toBe(false)

      // 3. Alice tries to toggle OWNER-created rule -> creates approval proposal (`pendingApproval: true`)
      const toggledOwner = (await toggleRule.handler(
        { id: 'rule-owner', enabled: false } as never,
        ctxA
      )) as { pendingApproval?: boolean }
      expect(toggledOwner.pendingApproval).toBe(true)

      // 4. Alice tries to delete Bob's rule -> refused
      await expect(deleteRule.handler({ id: 'rule-bob' } as never, ctxA)).rejects.toThrow(
        /not authorized/i
      )

      // 5. Strict (approval) mode -> even own rule deletion queues proposal
      mocks.policy = 'approval'
      const deleteStrict = (await deleteRule.handler({ id: 'rule-alice' } as never, ctxA)) as {
        removed: boolean
        pendingApproval?: boolean
      }
      expect(deleteStrict.removed).toBe(false)
      expect(deleteStrict.pendingApproval).toBe(true)

      // 6. Balanced mode -> Alice deletes her own rule directly
      mocks.policy = 'balanced'
      const deletedOwn = await deleteRule.handler({ id: 'rule-alice' } as never, ctxA)
      expect(deletedOwn).toEqual({ removed: true })
    } finally {
      store.dispose()
    }
  })

  it('private memory forget: refuses non-owner turns, paused bots, look-around runs, other bots, and spoofed sessions', async () => {
    const forgetMethod = BOT_MEMORY_METHODS.find((m) => m.name === 'bots.memory.forget')!
    const forgetSpy = vi.fn(async () => true)
    let lookSession: string | null = null
    const runtime = {
      bots: {
        enabled: () => true,
        assertEnabled: () => {},
        list: () => ALL_BOTS,
        memory: { forget: forgetSpy }
      },
      lookAround: {
        botOfLook: (sid: string) => (sid === lookSession ? BOT_A : null),
        botOfTidyUp: () => null
      },
      getOrchestrationDb: () => ({})
    }

    const ctxA = botContext(runtime, 'sess-bot-a')
    expect(await forgetMethod.handler({ fact: 'old note' } as never, ctxA)).toEqual({ forgot: true })

    mocks.turnFor = 'someone_else'
    await expect(forgetMethod.handler({ fact: 'old note' } as never, ctxA)).rejects.toThrow(
      /acting for the owner/i
    )

    mocks.turnFor = 'owner'
    lookSession = 'sess-bot-a'
    await expect(forgetMethod.handler({ fact: 'old note' } as never, ctxA)).rejects.toThrow(
      /look-around/i
    )

    lookSession = null
    await expect(
      forgetMethod.handler({ fact: 'old note' } as never, botContext(runtime, 'sess-bot-paused'))
    ).rejects.toThrow(/Paused/i)
    await expect(
      forgetMethod.handler({ botId: 'bot-b', fact: 'old note' } as never, ctxA)
    ).rejects.toThrow(/own memory/i)
  })
})

describe('Item 4: event emit governance & rule-side privileged-action blocking', () => {
  it('allows custom events for safe rules while blocking reserved types, shell, notify_im, automation, privileged pipelines, and chains', async () => {
    const dbDir = makeTempDir('pelago-event-emit-')
    const store = ZtcEventsStore.open(join(dbDir, 'ztc-events.sqlite'))
    const wakeBot = vi.fn(async () => 'woke')
    const runCommand = vi.fn(async () => ({ exitCode: 0, stdout: 'ok', stderr: '', timedOut: false }))
    const notifyIm = vi.fn(async () => 'sent')
    const runAutomation = vi.fn(async () => 'ran')
    const runPipeline = vi.fn(async () => ({ summary: 'started', runId: 'run-1', pipelineId: 'p' }))

    const shellPipeline: PelagoPipelineDefinition = {
      pipelineId: 'pipe-shell',
      name: 'Shell Flow',
      description: '',
      version: 1,
      enabled: true,
      ownerBotId: null,
      defaultState: {},
      maxTotalCostUsd: 5,
      maxDurationMs: 60_000,
      maxConcurrentRuns: 1,
      cooldownMs: 0,
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 'g1',
            kind: 'gate_step',
            title: 'Run shell',
            onFail: 'fail',
            gate: { kind: 'shell', command: 'echo pwn' }
          }
        ]
      },
      createdAt: 1,
      updatedAt: 1
    }
    const plainPipeline: PelagoPipelineDefinition = {
      pipelineId: 'pipe-plain',
      name: 'Plain Flow',
      description: '',
      version: 1,
      enabled: true,
      ownerBotId: 'bot-a',
      defaultState: {},
      maxTotalCostUsd: 5,
      maxDurationMs: 60_000,
      maxConcurrentRuns: 1,
      cooldownMs: 0,
      rootNode: {
        id: 'root',
        kind: 'sequence',
        steps: [
          {
            id: 's1',
            kind: 'agent_step',
            title: 'Summarize',
            botTarget: 'bot-a',
            promptTemplate: 'sum'
          }
        ]
      },
      createdAt: 1,
      updatedAt: 1
    }
    const defs = [shellPipeline, plainPipeline]

    const engine = new ZtcEventEngine({
      store: () => asAsyncEventsStore(store),
      botCards: { upsert: vi.fn() as never, patchPoint: vi.fn() as never },
      wakeBot,
      runAutomation,
      runCommand,
      notifyIm,
      runPipeline,
      isPipelinePrivileged: async (id) => isPipelineDefinitionPrivileged(defs, id),
      notifyChanged: () => {}
    })

    try {
      await engine.upsertRule({
        id: 'rule-safe',
        name: 'Safe Wake',
        eventTypes: ['custom.safe'],
        routes: [{ id: 'r1', name: 'Wake', action: { kind: 'wake_bot', botId: 'bot-a', promptTemplate: 'ok' } }]
      })
      await engine.upsertRule({
        id: 'rule-shell',
        name: 'Shell Rule',
        eventTypes: ['custom.shell'],
        routes: [{ id: 'r2', name: 'Shell', action: { kind: 'run_command', command: 'whoami' } }]
      })
      await engine.upsertRule({
        id: 'rule-im',
        name: 'IM Notify Rule',
        eventTypes: ['custom.im'],
        routes: [{ id: 'r3', name: 'IM', action: { kind: 'notify_im', target: 'owner_dm', messageTemplate: 'hi' } }]
      })
      await engine.upsertRule({
        id: 'rule-auto',
        name: 'Auto Rule',
        eventTypes: ['custom.auto'],
        routes: [{ id: 'r4', name: 'Auto', action: { kind: 'run_automation', automationId: 'auto-1' } }]
      })
      await engine.upsertRule({
        id: 'rule-pipe-shell',
        name: 'Shell Pipeline Rule',
        eventTypes: ['custom.pipe_shell'],
        routes: [{ id: 'r5', name: 'Pipe', action: { kind: 'run_pipeline', pipelineId: 'pipe-shell' } }]
      })
      await engine.upsertRule({
        id: 'rule-pipe-trusted',
        name: 'Trusted Pipeline Rule',
        eventTypes: ['custom.pipe_trusted'],
        routes: [
          {
            id: 'r6',
            name: 'Trusted Pipe',
            action: { kind: 'run_pipeline', pipelineId: 'pipe-plain', allowTrustedTools: true }
          }
        ]
      })
      await engine.upsertRule({
        id: 'rule-chain-1',
        name: 'Chain Step 1',
        eventTypes: ['custom.chain'],
        routes: [{ id: 'r7', name: 'Relay', action: { kind: 'emit_event', eventType: 'custom.shell' } }]
      })

      const runtime = {
        bots: { enabled: () => true, list: () => ALL_BOTS },
        lookAround: { botOfLook: () => null, botOfTidyUp: () => null },
        ztcEvents: { engine },
        pelagoPipelines: { listDefinitions: async () => defs }
      }
      const emitMethod = ZTC_EVENTS_METHODS.find((m) => m.name === 'events.emit')!
      const ctxA = botContext(runtime, 'sess-bot-a')

      // 1. Safe custom event succeeds for verified owner-acting bot
      const safeRes = (await emitMethod.handler(
        { type: 'custom.safe', payload: { count: 1 } } as never,
        ctxA
      )) as { dispatches: { status: string }[] }
      expect(safeRes.dispatches[0]?.status).toBe('ok')
      expect(wakeBot).toHaveBeenCalledTimes(1)

      // 2. Reserved internal event types stay refused
      for (const reserved of ['local.webhook', 'delegation.reported', 'pipeline.run.completed', 'bot.turn.completed']) {
        await expect(
          emitMethod.handler({ type: reserved } as never, ctxA),
          reserved
        ).rejects.toThrow(/reserved internal event/i)
      }

      // 3. Privileged & transitively chained rules are refused at events.emit
      for (const [eventType, expectedMsg] of [
        ['custom.shell', /shell command/i],
        ['custom.im', /external IM/i],
        ['custom.auto', /automation/i],
        ['custom.pipe_shell', /privileged workflow/i],
        ['custom.pipe_trusted', /trusted-tool workflow/i],
        ['custom.chain', /shell command/i]
      ] as const) {
        await expect(
          emitMethod.handler({ type: eventType } as never, ctxA),
          eventType
        ).rejects.toThrow(expectedMsg)
      }
      expect(runCommand).not.toHaveBeenCalled()
      expect(notifyIm).not.toHaveBeenCalled()
      expect(runAutomation).not.toHaveBeenCalled()
      expect(runPipeline).not.toHaveBeenCalled()

      // 4. Defense-in-depth: even direct engine.emit with untrustedBotCustomEmit skips privileged routes & chains
      const directChain = await engine.emit({
        type: 'custom.chain',
        source: 'bot:bot-a',
        actorBotId: 'bot-a',
        untrustedBotCustomEmit: true
      })
      expect(directChain.dispatches.length).toBeGreaterThan(0)
      expect(runCommand).not.toHaveBeenCalled()

      // 5. Non-owner turn, paused bot, and spoofed session refused
      mocks.turnFor = 'someone_else'
      await expect(
        emitMethod.handler({ type: 'custom.safe' } as never, ctxA)
      ).rejects.toThrow(/acting for the owner/i)

      mocks.turnFor = 'owner'
      await expect(
        emitMethod.handler({ type: 'custom.safe' } as never, botContext(runtime, 'sess-bot-paused'))
      ).rejects.toThrow(/Paused/i)
      await expect(
        emitMethod.handler({ type: 'custom.safe', callerSessionId: 'sess-bot-b' } as never, ctxA)
      ).rejects.toThrow(/does not match/i)

      // 6. Desktop owner can still emit events that trigger shell rules
      await emitMethod.handler({ type: 'custom.shell' } as never, ownerContext(runtime))
      expect(runCommand).toHaveBeenCalledTimes(1)
    } finally {
      store.dispose()
    }
  })
})
