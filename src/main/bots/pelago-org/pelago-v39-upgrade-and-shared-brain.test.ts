// Permanent regression fences for Pelago v0.1.39:
// - P0 SQLite v1 -> v2 upgrade adding `revision_history_json` (postmortem 20261228)
// - Subordinate delegation notification suppression (superior-dispatched vs owner-dispatched vs awaitingUser)
// - Shared Brain DLP secret blocking, semantic search relevance threshold, boilerplate stripping, dedup,
//   scrubbed shared/dept audit snapshot visibility, and governance matrix parity.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  isCoordinatorOnlyChatNews,
  isSuperiorDelegationPrompt
} from '../../../shared/orchestration/workers/dispatched-worker-attention'
import { buildPelagoGovernanceMatrix } from '../../../shared/ztc-bots/pelago-governance-matrix'
import { buildLocalizedSharedMemorySeed } from '../../../shared/ztc-bots/ztc-shared-seed-templates'
import SyncDatabase from '../../sqlite/sync-database'
import { PelagoDerivedMemoryIndexStore } from '../memory-index/memory-derived-index-store'
import { createLocalHashedEmbeddingProvider } from '../memory-index/memory-local-embedder'
import { parseMemoryMarkdownContent } from '../memory-index/memory-markdown-parser'
import {
  closeSharedBrainDerivedMemoryIndexes,
  searchSharedBrainDerivedMemory
} from '../memory-index/shared-memory-derived-index'
import { searchZtcSharedMemory } from '../ztc-shared/ztc-shared-bot-store'
import { sanitizeOrgStateAuditsForRestrictedCaller } from './pelago-shared-hub-governance'
import { assertNoSecretsInStagedWrite } from './pelago-subordinate-fs-safe'
import { PELAGO_ORG_SCHEMA_VERSION, PelagoOrgStore } from './pelago-org-store'

const tempDirs: string[] = []
const openStores: PelagoOrgStore[] = []

afterEach(async () => {
  closeSharedBrainDerivedMemoryIndexes()
  while (openStores.length > 0) {
    openStores.pop()?.dispose()
  }
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true }).catch(() => undefined)
  }
})

describe('Pelago SQLite upgrades, notification suppression & Shared Brain hardening', () => {
  it('P0 fence: upgrades a legacy user_version=1 pelago-org.sqlite lacking revision_history_json cleanly to v5', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pelago-org-v1-upgrade-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'pelago-org.sqlite')

    // Build an authentic legacy v1 schema WITHOUT revision_history_json / routing_json / expected_count / revision_started_at.
    const legacyDb = new SyncDatabase(dbPath)
    legacyDb.exec(`
      CREATE TABLE pelago_governance_audit (
        audit_id TEXT PRIMARY KEY, actor_kind TEXT NOT NULL, actor_bot_id TEXT, actor_bot_name TEXT,
        authorized_by_bot_id TEXT, delegation_id TEXT, action TEXT NOT NULL, target_id TEXT NOT NULL,
        summary TEXT NOT NULL, reason TEXT, before_json TEXT, after_json TEXT, rolled_back_at INTEGER, created_at INTEGER NOT NULL
      );
      CREATE TABLE pelago_governance_proposals (
        proposal_id TEXT PRIMARY KEY, actor_bot_id TEXT NOT NULL, actor_bot_name TEXT NOT NULL,
        authorized_by_bot_id TEXT, delegation_id TEXT, action TEXT NOT NULL, target_id TEXT NOT NULL,
        summary TEXT NOT NULL, reason TEXT, payload_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending',
        decision_note TEXT, created_at INTEGER NOT NULL, decided_at INTEGER
      );
      CREATE TABLE pelago_delegations (
        delegation_id TEXT PRIMARY KEY, batch_id TEXT, parent_delegation_id TEXT, issuer_bot_id TEXT,
        issuer_session_id TEXT, assignee_bot_id TEXT NOT NULL, assignee_session_id TEXT, title TEXT NOT NULL,
        body TEXT NOT NULL, acceptance_criteria TEXT, notify_policy TEXT NOT NULL DEFAULT 'each',
        grant_scopes_json TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'assigned',
        auto_captured INTEGER NOT NULL DEFAULT 0, depth INTEGER NOT NULL DEFAULT 1, revision_count INTEGER NOT NULL DEFAULT 0,
        max_revisions INTEGER NOT NULL DEFAULT 3, timeout_ms INTEGER NOT NULL DEFAULT 1800000,
        stall_notified_at INTEGER, summary TEXT, result_json TEXT, last_error TEXT, feedback TEXT,
        last_activity_at INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, settled_at INTEGER
      );
      INSERT INTO pelago_delegations (
        delegation_id, assignee_bot_id, title, body, status, last_activity_at, created_at, updated_at
      ) VALUES ('D-legacyzombie1', 'sys', 'Zombie from v0.1.38', 'stuck', 'assigned', 1000, 1000, 1000);
      PRAGMA user_version = 1;
    `)
    legacyDb.close()

    // Opening via PelagoOrgStore MUST migrate user_version 1 -> 3 and add revision_history_json!
    const store = PelagoOrgStore.open(dbPath)
    openStores.push(store)

    // Pre-existing zombie row can now be canceled cleanly without "no such column: revision_history_json".
    const canceled = store.updateDelegation('D-legacyzombie1', { status: 'canceled', settledAt: 2000 }, 2000)
    expect(canceled?.status).toBe('canceled')

    // New delegation with revisionHistory round-trips cleanly.
    const created = store.createDelegation({ assigneeBotId: 'sys', title: 'Post-upgrade drill', body: 'ok' }, 3000)
    const updated = store.updateDelegation(
      created.delegationId,
      {
        status: 'in_progress',
        revisionCount: 1,
        revisionHistoryJson: JSON.stringify([
          { revision: 0, status: 'submitted', summary: 'v0', feedback: 'fix 5', rejectedAt: 3500 }
        ])
      },
      3500
    )
    expect(updated?.revisionHistory).toHaveLength(1)
    expect(updated?.revisionHistory?.[0]?.summary).toBe('v0')

    // Verify PRAGMA user_version reached current schema version.
    store.dispose()
    const verifyDb = new SyncDatabase(dbPath)
    const version = verifyDb.pragma('user_version', { simple: true })
    verifyDb.close()
    expect(version).toBe(PELAGO_ORG_SCHEMA_VERSION)
  })

  it('P0 fence: a user_version=4 database gains review_watch_json cleanly on upgrade to v5', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pelago-org-v4-upgrade-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'pelago-org.sqlite')
    const before = PelagoOrgStore.open(dbPath)
    const del = before.createDelegation(
      { issuerBotId: 'chief', assigneeBotId: 'lead', title: 'Review me', body: 'Check' },
      1000
    )
    before.updateDelegation(del.delegationId, { status: 'submitted', settledAt: 2000 }, 2000)
    before.dispose()

    const legacyDb = new SyncDatabase(dbPath)
    legacyDb.exec('ALTER TABLE pelago_delegations DROP COLUMN review_watch_json; PRAGMA user_version = 4;')
    legacyDb.close()

    const store = PelagoOrgStore.open(dbPath)
    openStores.push(store)
    // Work handed in before the update reminds nobody; what is handed in after it does.
    expect(store.listSubmittedReviewCandidates()).toEqual([])
    const later = store.createDelegation(
      { issuerBotId: 'chief', assigneeBotId: 'lead', title: 'New work', body: 'Check' },
      2500
    )
    store.updateDelegation(later.delegationId, { status: 'submitted', settledAt: 2600 }, 2600)
    expect(store.listSubmittedReviewCandidates().map((c) => c.delegationId)).toEqual([
      later.delegationId
    ])
    const updated = store.updateDelegation(
      del.delegationId,
      {
        reviewWatchJson: JSON.stringify({
          currentTarget: 'chief',
          lastNotifiedAt: 3000,
          stage: 'reminded',
          notifiedTargets: ['chief']
        })
      },
      3000
    )
    expect(updated?.reviewWatch).toMatchObject({ currentTarget: 'chief', stage: 'reminded' })
    store.dispose()
    const verifyDb = new SyncDatabase(dbPath)
    expect(verifyDb.pragma('user_version', { simple: true })).toBe(PELAGO_ORG_SCHEMA_VERSION)
    verifyDb.close()
  })

  it('P0 fence: a v0.1.39 database (user_version=2) gains approver_bot_id and keeps its waiting requests', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pelago-org-v2-upgrade-'))
    tempDirs.push(dir)
    const dbPath = join(dir, 'pelago-org.sqlite')
    const input = {
      actorBotId: 'writer',
      actorBotName: 'Writer',
      action: 'department.memory.set' as const,
      targetId: 'dept-web',
      summary: 'Suggest a note',
      payloadJson: '{}'
    }
    const before = PelagoOrgStore.open(dbPath)
    const { proposalId } = before.createProposal(input)
    before.dispose()
    // What v0.1.39 left on disk: the same table without the new column.
    const legacyDb = new SyncDatabase(dbPath)
    legacyDb.exec(
      'ALTER TABLE pelago_governance_proposals DROP COLUMN approver_bot_id; PRAGMA user_version = 2;'
    )
    legacyDb.close()

    const store = PelagoOrgStore.open(dbPath)
    openStores.push(store)
    expect(store.listOwnerProposals().map((entry) => entry.proposalId)).toEqual([proposalId])
    const forManager = store.createProposal({ ...input, approverBotId: 'lead' })
    expect(store.listManagerProposals().map((entry) => entry.proposalId)).toEqual([
      forManager.proposalId
    ])
  })

  it('suppresses desktop/mobile popups for superior-dispatched subordinate delegation turns while keeping owner & awaitingUser prompts audible', () => {
    const superiorDirective = '[Pelago Directive \u00b7 Delegation D-abc · From: Chief (Chief of Staff)]\nTitle: Drill'
    const reworkDirective = '[Pelago Rework Request (1/3) \u00b7 Delegation D-abc \u00b7 From: Chief (Chief of Staff)]\nFix item 5'
    const ownerDirective = '[Pelago Directive \u00b7 Delegation D-xyz \u00b7 From: Your Human Owner]\nTitle: Owner task'

    expect(isSuperiorDelegationPrompt(superiorDirective)).toBe(true)
    expect(isSuperiorDelegationPrompt(reworkDirective)).toBe(true)
    expect(isSuperiorDelegationPrompt(ownerDirective)).toBe(false)
    expect(isSuperiorDelegationPrompt('hi Chief')).toBe(false)

    const doneEdge = { type: 'completion', completion: { awaitingUser: false } } as never
    const awaitingEdge = { type: 'completion', completion: { awaitingUser: true } } as never
    const noOrch = () => undefined

    expect(isCoordinatorOnlyChatNews(doneEdge, 'done', noOrch, superiorDirective)).toBe(true)
    expect(isCoordinatorOnlyChatNews(awaitingEdge, 'done', noOrch, superiorDirective)).toBe(false)
    expect(isCoordinatorOnlyChatNews(doneEdge, 'blocked', noOrch, superiorDirective)).toBe(false)
    expect(isCoordinatorOnlyChatNews(doneEdge, 'done', noOrch, ownerDirective)).toBe(false)
  })

  it('Shared Brain: blocks secrets, strips template boilerplate, enforces semantic relevance threshold, deduplicates search lines, and exposes scrubbed audit snapshots + matrix', async () => {
    // 1. Secret blocking (synthetic key constructed dynamically per AGENTS.md Privacy Guard)
    const fakeSecret = ['sk', 'proj', 'pelagoTestLeakGuard9876543210abcdef'].join('-')
    await expect(
      assertNoSecretsInStagedWrite(`API key is ${fakeSecret}`, '_shared/MEMORY.md')
    ).rejects.toThrow()

    // 2. Boilerplate stripping in Markdown parser
    const zhSeed = buildLocalizedSharedMemorySeed('zh')
    const parsedSeed = parseMemoryMarkdownContent(
      { sourceId: 'shared:MEMORY.md', scope: 'shared', filePath: '/tmp/MEMORY.md' },
      zhSeed
    )
    expect(parsedSeed).toHaveLength(0)

    // 3. Semantic relevance threshold returns 0 hits for unrelated nonexistent 4-digit query & deduplicates matches
    const botsRoot = await mkdtemp(join(tmpdir(), 'pelago-sb-v39-'))
    tempDirs.push(botsRoot)
    const sharedDir = join(botsRoot, '_shared')
    await mkdir(join(sharedDir, 'memory'), { recursive: true })
    await writeFile(
      join(sharedDir, 'MEMORY.md'),
      `${zhSeed}\n- [2026-12-27] Pelago release pipeline always checks public HTTPS downloads.\n`,
      'utf8'
    )
    await writeFile(
      join(sharedDir, 'memory', 'ops.md'),
      '# Operations Notes\n- Publish weekly summaries on Friday morning.\n',
      'utf8'
    )

    const miss = await searchSharedBrainDerivedMemory('9482', { botsRoot, dryRun: true })
    expect(miss.hits).toHaveLength(0)
    expect(miss.estimatedInjectedTokens).toBe(0)

    const literalMatches = await searchZtcSharedMemory('verify-not-found-9482', undefined, botsRoot)
    expect(literalMatches).toHaveLength(0)

    const deduped = await searchZtcSharedMemory('public HTTPS downloads', undefined, botsRoot)
    expect(deduped).toHaveLength(1)

    // 4. Scrubbed audit snapshots visible for shared_memory.edit, shared_memory.undo, and department.memory.set
    const scrubbed = await sanitizeOrgStateAuditsForRestrictedCaller(
      [
        {
          auditId: 'A-1',
          actorKind: 'bot',
          actorBotId: 'chief',
          actorBotName: 'Chief',
          authorizedByBotId: null,
          delegationId: null,
          action: 'shared_memory.edit',
          targetId: '_shared/MEMORY.md',
          summary: 'Added fact',
          reason: null,
          beforeJson: JSON.stringify({ memory: '# Shared Memory\n' }),
          afterJson: JSON.stringify({ memory: '# Shared Memory\n- New fact\n' }),
          rolledBackAt: null,
          createdAt: 1000
        }
      ],
      []
    )
    expect(scrubbed[0]?.beforeJson).toContain('Shared Memory')
    expect(scrubbed[0]?.afterJson).toContain('New fact')

    // 5. Governance matrix includes shared_memory.edit & shared_memory.undo
    const matrix = buildPelagoGovernanceMatrix(
      { id: 'chief', name: 'Chief', org: { role: 'chief' } },
      'balanced'
    )
    const actions = matrix.entries.map((e) => e.action)
    expect(actions).toContain('shared_memory.edit')
    expect(actions).toContain('shared_memory.undo')

    // Ensure direct derived store also respects relevance threshold on unrelated query
    const idxDb = PelagoDerivedMemoryIndexStore.open(
      join(botsRoot, 'idx.sqlite'),
      createLocalHashedEmbeddingProvider(128)
    )
    try {
      await idxDb.rebuildFromMarkdownSources({
        sources: [{ sourceId: 'shared:MEMORY.md', scope: 'shared', filePath: join(sharedDir, 'MEMORY.md') }]
      })
      const emptyRes = await idxDb.search({ query: 'zzz_nonexistent_7391', limit: 5 })
      expect(emptyRes.hits).toHaveLength(0)
    } finally {
      idxDb.close()
    }
  })
})
