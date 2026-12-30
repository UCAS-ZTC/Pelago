// Authentic SQLite v8 -> v9 upgrade test for pelago-org.sqlite (delegation questions + live progress columns).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import SyncDatabase from '../../sqlite/sync-database'
import { openWalDatabase } from '../../sqlite/open-wal-database'
import { ensureAutomationDeferredEventsMigration } from './pelago-automation-deferred-events-queries'
import { ensureAutomationGuardMigrations } from './pelago-automation-guard-queries'
import { ensurePelagoDelegationColumnMigrations } from './pelago-delegation-shared-files-queries'
import { PELAGO_DEPARTMENTS_SCHEMA } from './pelago-department-queries'
import { ensureDepartmentAndGroupMetaMigrations } from './pelago-group-meta-queries'
import { PELAGO_ORG_SCHEMA } from './pelago-org-rows'
import { PELAGO_ORG_SCHEMA_VERSION, PelagoOrgStore } from './pelago-org-store'
import { ensureProposalMigrations } from './pelago-proposal-queries'
import { ensureStandingPermissionMigrations } from './pelago-standing-permission-queries'

describe('pelago-org.sqlite v8 -> v9 migration & restart persistence', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pelago-org-v8-v9-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('migrates an authentic v8 pelago-org.sqlite to v9 keeping legacy rows intact and passing foreign_key_check', () => {
    const dbPath = join(dir, 'pelago-org.sqlite')

    // 1. Construct an authentic v8 database (all v8 tables/columns, none of v9).
    const v8 = openWalDatabase({
      path: dbPath,
      schemaVersion: 8,
      migrate: (conn) => {
        conn.exec(PELAGO_ORG_SCHEMA)
        conn.exec(PELAGO_DEPARTMENTS_SCHEMA)
        ensurePelagoDelegationColumnMigrations(conn, 5)
        ensureProposalMigrations(conn)
        ensureDepartmentAndGroupMetaMigrations(conn)
        ensureStandingPermissionMigrations(conn)
        ensureAutomationGuardMigrations(conn)
        ensureAutomationDeferredEventsMigration(conn)
      }
    })
    v8.prepare(
      `INSERT INTO pelago_delegations (
        delegation_id, batch_id, parent_delegation_id, issuer_bot_id, issuer_session_id,
        assignee_bot_id, assignee_session_id, title, body, acceptance_criteria,
        notify_policy, grant_scopes_json, status, auto_captured, depth,
        revision_count, max_revisions, timeout_ms, last_activity_at, created_at, updated_at
      ) VALUES (?, NULL, NULL, ?, ?, ?, ?, ?, ?, NULL, 'each', '[]', 'in_progress', 0, 1, 0, 3, 600000, ?, ?, ?)`
    ).run(
      'D-v8legacy00000001',
      'chief',
      'sess-chief-1',
      'worker',
      'sess-worker-1',
      'Legacy v8 task',
      'Finish quarterly summary',
      10_000,
      10_000,
      10_000
    )
    v8.close()

    // Confirm pre-upgrade version is strictly 8 and v9 artifacts do not exist yet.
    const pre = new SyncDatabase(dbPath)
    expect(pre.pragma('user_version', { simple: true })).toBe(8)
    expect(
      pre
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='pelago_delegation_questions'"
        )
        .get()
    ).toBeUndefined()
    const preCols = (pre.pragma('table_info(pelago_delegations)') as { name: string }[]).map(
      (c) => c.name
    )
    expect(preCols).not.toContain('progress_note')
    expect(preCols).not.toContain('waiting_paused_ms')
    pre.close()

    // 2. Open with PelagoOrgStore (v9) -> transactional upgrade.
    const store = PelagoOrgStore.open(dbPath)
    let createdQuestionId: string
    try {
      expect(PELAGO_ORG_SCHEMA_VERSION).toBe(9)
      expect(store.isReadOnly).toBe(false)

      // Legacy v8 delegation row survived intact and is readable without errors.
      const legacy = store.getDelegation('D-v8legacy00000001')
      expect(legacy).toMatchObject({
        delegationId: 'D-v8legacy00000001',
        title: 'Legacy v8 task',
        assigneeBotId: 'worker',
        status: 'in_progress'
      })
      expect(legacy?.progressNote).toBeUndefined()

      // New progress columns and question table work end-to-end.
      const progressed = store.updateDelegation(
        'D-v8legacy00000001',
        {
          progressNote: 'Comparing Q3 and Q4 invoices',
          progressUpdatedAt: 20_000,
          waitingPausedMs: 120_000
        },
        20_000
      )
      expect(progressed?.progressNote).toBe('Comparing Q3 and Q4 invoices')
      expect(progressed?.progressUpdatedAt).toBe(20_000)
      expect(progressed?.waitingPausedMs).toBe(120_000)

      const q = store.createDelegationQuestion(
        {
          direction: 'upward',
          sourceKind: 'delegation',
          delegationId: 'D-v8legacy00000001',
          taskTitle: 'Legacy v8 task',
          askerBotId: 'worker',
          askerSessionId: 'sess-worker-1',
          questionText: 'Use USD or RMB for the summary?',
          questionNorm: 'useusdormbforthesummary',
          options: ['USD', 'RMB'],
          readExternalContent: false,
          currentTargetBotId: 'chief',
          currentTargetSessionId: 'sess-chief-1',
          currentDelegationId: 'D-v8legacy00000001',
          originOwnerSessionId: 'sess-owner-1',
          hopChain: [
            {
              botId: 'chief',
              sessionId: 'sess-chief-1',
              delegationId: 'D-v8legacy00000001',
              askedAt: 21_000
            }
          ],
          targetAssignedAt: 21_000
        },
        21_000
      )
      createdQuestionId = q.questionId
      expect(q.questionId).toMatch(/^Q-[0-9a-f]{16}$/)
      expect(q.options).toEqual(['USD', 'RMB'])
      expect(store.hasOpenQuestionForDelegation('D-v8legacy00000001')).toBe(true)
    } finally {
      store.dispose()
    }

    // 3. Re-open after simulated app restart and verify schema version, FK check, and persisted records.
    const verify = new SyncDatabase(dbPath)
    expect(verify.pragma('user_version', { simple: true })).toBe(9)
    expect(verify.pragma('foreign_key_check')).toEqual([])
    verify.close()

    const reopened = PelagoOrgStore.open(dbPath)
    try {
      expect(reopened.getDelegation('D-v8legacy00000001')?.progressNote).toBe(
        'Comparing Q3 and Q4 invoices'
      )
      const persistedQ = reopened.getDelegationQuestion(createdQuestionId!)
      expect(persistedQ).toMatchObject({
        questionId: createdQuestionId!,
        status: 'open',
        options: ['USD', 'RMB'],
        currentTargetBotId: 'chief'
      })
    } finally {
      reopened.dispose()
    }
  })
})
