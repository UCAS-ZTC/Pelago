// Authentic SQLite v6 -> v7 upgrade test for pelago-org.sqlite + legacy Automation/AutomationRun compatibility.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import SyncDatabase from '../../sqlite/sync-database'
import { openWalDatabase } from '../../sqlite/open-wal-database'
import { PELAGO_DEPARTMENTS_SCHEMA } from './pelago-department-queries'
import { ensurePelagoDelegationColumnMigrations } from './pelago-delegation-shared-files-queries'
import { ensureDepartmentAndGroupMetaMigrations } from './pelago-group-meta-queries'
import { PELAGO_ORG_SCHEMA } from './pelago-org-rows'
import { ensureProposalMigrations } from './pelago-proposal-queries'
import { ensureStandingPermissionMigrations } from './pelago-standing-permission-queries'
import { PELAGO_ORG_SCHEMA_VERSION, PelagoOrgStore } from './pelago-org-store'
import { isAutomationOverlapPrevented } from '../../../shared/automations/automation-limits'
import { summarizeTodayAutomationRuns } from '../../../shared/automations/history/automation-run-outcome'
import { summarizeAutomationRunUsage } from '../../../shared/automations/history/automation-usage-summary'

describe('pelago-org.sqlite v6 -> v7 migration & legacy record compatibility', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pelago-org-v6-v7-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('migrates an authentic v6 pelago-org.sqlite to v7 without losing rows and passes foreign_key_check', () => {
    const dbPath = join(dir, 'pelago-org.sqlite')

    // 1. Create an authentic v6 database (everything before v7 automation guard tables).
    const v6 = openWalDatabase({
      path: dbPath,
      schemaVersion: 6,
      migrate: (conn) => {
        conn.exec(PELAGO_ORG_SCHEMA)
        conn.exec(PELAGO_DEPARTMENTS_SCHEMA)
        ensurePelagoDelegationColumnMigrations(conn, 5)
        ensureProposalMigrations(conn)
        ensureDepartmentAndGroupMetaMigrations(conn)
        ensureStandingPermissionMigrations(conn)
      }
    })
    v6.prepare(
      'INSERT INTO pelago_governance_audit (audit_id, actor_kind, actor_bot_id, actor_bot_name, authorized_by_bot_id, delegation_id, action, target_id, summary, reason, before_json, after_json, rolled_back_at, created_at) VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, NULL, NULL, NULL, NULL, ?)'
    ).run('A-v6-1', 'owner', null, null, 'bot.configure', 'bot-1', 'Legacy v6 audit', 1000)
    v6.prepare(
      'INSERT INTO pelago_governance_proposals (proposal_id, actor_bot_id, actor_bot_name, delegation_id, action, target_id, summary, reason, payload_json, status, decision_note, created_at, decided_at) VALUES (?, ?, ?, NULL, ?, ?, ?, NULL, ?, ?, NULL, ?, NULL)'
    ).run('P-v6-1', 'bot-1', 'Alice', 'shared_soul.set', 'soul', 'Legacy v6 proposal', '{}', 'pending', 1001)
    v6.close()

    // Confirm pre-upgrade version is strictly 6 and v7 tables do not exist yet.
    const checkV6 = new SyncDatabase(dbPath)
    expect(checkV6.pragma('user_version', { simple: true })).toBe(6)
    expect(
      checkV6
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='pelago_automation_guards'")
        .get()
    ).toBeUndefined()
    checkV6.close()

    // 2. Open with PelagoOrgStore (latest schema) -> transactional upgrade.
    const store = PelagoOrgStore.open(dbPath)
    try {
      expect(PELAGO_ORG_SCHEMA_VERSION).toBeGreaterThanOrEqual(8)
      expect(store.isReadOnly).toBe(false)

      // All v6 rows survived intact.
      expect(store.getAudit('A-v6-1')?.summary).toBe('Legacy v6 audit')
      expect(store.getProposal('P-v6-1')?.summary).toBe('Legacy v6 proposal')

      // New v7/v8 tables and columns work end-to-end.
      const inserted = store.upsertAutomationGuard({
        automationId: 'auto-1',
        dayKey: '2026-12-30',
        kind: 'needs_owner',
        botId: 'bot-1',
        runId: 'run-1',
        sessionId: 'sess-1',
        summary: 'Needs approval',
        needs: 'Confirm refund',
        fromExternalTrigger: true,
        claimNotification: true
      })
      expect(inserted.shouldNotify).toBe(true)
      const fetchedGuard = store.getAutomationGuard('auto-1', '2026-12-30', 'needs_owner')
      expect(fetchedGuard?.needs).toBe('Confirm refund')
      expect(fetchedGuard?.fromExternalTrigger).toBe(true)

      const enq = store.enqueueDeferredAutomationEvent({
        automationId: 'auto-1',
        eventKey: 'evt-1',
        eventJson: JSON.stringify({ key: 'evt-1' }),
        reason: 'needsOwnerPausedToday'
      })
      expect(enq.enqueued).toBe(true)
      const pending = store.listPendingDeferredAutomationEvents('auto-1')
      expect(pending).toHaveLength(1)
      expect(store.markDeferredAutomationEventReplayed(pending[0]!.id)).toBe(true)
      expect(store.listPendingDeferredAutomationEvents('auto-1')).toHaveLength(0)

      const botPause = store.setBotDailySchedulePause('bot-1', '2026-12-30', true, 'auto-1')
      expect(botPause.paused).toBe(true)
      expect(store.isBotSchedulePausedForDay('bot-1', '2026-12-30').paused).toBe(true)

      const resolved = store.resolveAutomationGuard({
        automationId: 'auto-1',
        resolvedBy: 'owner_button'
      })
      expect(resolved).toBe(1)
      expect(store.listActiveAutomationGuards('needs_owner', '2026-12-30')).toHaveLength(0)
    } finally {
      store.dispose()
    }

    // 3. Verify PRAGMA user_version = latest schema and zero foreign key violations.
    const verify = new SyncDatabase(dbPath)
    expect(verify.pragma('user_version', { simple: true })).toBe(PELAGO_ORG_SCHEMA_VERSION)
    expect(verify.pragma('foreign_key_check')).toEqual([])
    verify.close()
  })

  it('migrates an authentic v7 pelago-org.sqlite to latest adding from_external_trigger and deferred events table', () => {
    const dbPath = join(dir, 'pelago-org-v7.sqlite')
    const v7 = openWalDatabase({
      path: dbPath,
      schemaVersion: 7,
      migrate: (conn) => {
        conn.exec(PELAGO_ORG_SCHEMA)
        conn.exec(PELAGO_DEPARTMENTS_SCHEMA)
        ensurePelagoDelegationColumnMigrations(conn, 5)
        ensureProposalMigrations(conn)
        ensureDepartmentAndGroupMetaMigrations(conn)
        ensureStandingPermissionMigrations(conn)
        conn.exec(`
          CREATE TABLE IF NOT EXISTS pelago_automation_guards (
            automation_id TEXT NOT NULL,
            day_key TEXT NOT NULL,
            kind TEXT NOT NULL,
            bot_id TEXT,
            run_id TEXT,
            session_id TEXT,
            summary TEXT,
            needs TEXT,
            notified_at INTEGER,
            resolved_at INTEGER,
            resolved_by TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (automation_id, day_key, kind)
          );
          CREATE TABLE IF NOT EXISTS pelago_bot_daily_schedule_pauses (
            bot_id TEXT NOT NULL,
            day_key TEXT NOT NULL,
            source_automation_id TEXT,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (bot_id, day_key)
          );
        `)
      }
    })
    v7.prepare(
      `INSERT INTO pelago_automation_guards
       (automation_id, day_key, kind, bot_id, run_id, session_id, summary, needs, notified_at, resolved_at, resolved_by, created_at, updated_at)
       VALUES ('auto-v7', '2026-12-30', 'needs_owner', 'bot-1', 'run-1', 'sess-1', 'V7 summary', 'V7 needs', 1000, NULL, NULL, 1000, 1000)`
    ).run()
    v7.close()

    const store = PelagoOrgStore.open(dbPath)
    try {
      const legacy = store.getAutomationGuard('auto-v7', '2026-12-30', 'needs_owner')
      expect(legacy?.needs).toBe('V7 needs')
      expect(legacy?.fromExternalTrigger).toBeUndefined()
      expect(
        store.enqueueDeferredAutomationEvent({
          automationId: 'auto-v7',
          eventKey: 'evt-v7-1',
          eventJson: '{"key":"evt-v7-1"}',
          reason: 'needsOwnerPausedToday'
        }).enqueued
      ).toBe(true)
      expect(store.listPendingDeferredAutomationEvents('auto-v7')).toHaveLength(1)
    } finally {
      store.dispose()
    }
    const verify = new SyncDatabase(dbPath)
    expect(verify.pragma('user_version', { simple: true })).toBe(PELAGO_ORG_SCHEMA_VERSION)
    expect(verify.pragma('foreign_key_check')).toEqual([])
    verify.close()
  })

  it('migrates an authentic v8 pelago-org.sqlite to v10 adding pelago_automation_emergency_stop, replaying_held, and keyset delegation index', () => {
    const dbPath = join(dir, 'pelago-org-v8.sqlite')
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
        conn.exec(`
          CREATE TABLE IF NOT EXISTS pelago_automation_guards (
            automation_id TEXT NOT NULL,
            day_key TEXT NOT NULL,
            kind TEXT NOT NULL,
            bot_id TEXT,
            run_id TEXT,
            session_id TEXT,
            summary TEXT,
            needs TEXT,
            from_external_trigger INTEGER NOT NULL DEFAULT 0,
            notified_at INTEGER,
            resolved_at INTEGER,
            resolved_by TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (automation_id, day_key, kind)
          );
          CREATE TABLE IF NOT EXISTS pelago_bot_daily_schedule_pauses (
            bot_id TEXT NOT NULL,
            day_key TEXT NOT NULL,
            source_automation_id TEXT,
            created_at INTEGER NOT NULL,
            PRIMARY KEY (bot_id, day_key)
          );
          CREATE TABLE IF NOT EXISTS pelago_automation_deferred_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            automation_id TEXT NOT NULL,
            event_key TEXT NOT NULL,
            event_json TEXT NOT NULL,
            reason TEXT NOT NULL,
            enqueued_at INTEGER NOT NULL,
            replayed_at INTEGER
          );
        `)
      }
    })
    v8.prepare(
      `INSERT INTO pelago_delegations (delegation_id, assignee_bot_id, assignee_session_id, title, body, status, last_activity_at, created_at, updated_at)
       VALUES ('D-v8-1', 'bot-1', 'sess-v8', 'V8 delegation', 'body', 'accepted', 1700000001000, 1700000000000, 1700000001000)`
    ).run()
    v8.close()

    const store = PelagoOrgStore.open(dbPath)
    try {
      expect(store.readAutomationEmergencyStop().stopped).toBe(false)
      const saved = store.writeAutomationEmergencyStop({
        stopped: true,
        actorKind: 'owner',
        reason: 'Upgrade smoke'
      })
      expect(saved.stopped).toBe(true)
      const rows = store.listDelegationsKeyset({ limit: 10 })
      expect(rows.map((r) => r.delegationId)).toContain('D-v8-1')
    } finally {
      store.dispose()
    }

    const verify = new SyncDatabase(dbPath)
    expect(verify.pragma('user_version', { simple: true })).toBe(PELAGO_ORG_SCHEMA_VERSION)
    expect(verify.pragma('foreign_key_check')).toEqual([])
    verify.close()
  })

  it('migrates an authentic v9 pelago-org.sqlite to v10 adding replaying_held column without losing emergency stop row', () => {
    const dbPath = join(dir, 'pelago-org-v9.sqlite')
    const v9 = openWalDatabase({
      path: dbPath,
      schemaVersion: 9,
      migrate: (conn) => {
        conn.exec(PELAGO_ORG_SCHEMA)
        conn.exec(PELAGO_DEPARTMENTS_SCHEMA)
        ensurePelagoDelegationColumnMigrations(conn, 5)
        ensureProposalMigrations(conn)
        ensureDepartmentAndGroupMetaMigrations(conn)
        ensureStandingPermissionMigrations(conn)
        conn.exec(`
          CREATE TABLE IF NOT EXISTS pelago_automation_emergency_stop (
            singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
            stopped INTEGER NOT NULL DEFAULT 0,
            stopped_at INTEGER,
            stopped_by_kind TEXT,
            stopped_by_bot_id TEXT,
            stopped_by_name TEXT,
            reason TEXT,
            resumed_at INTEGER,
            updated_at INTEGER NOT NULL
          );
        `)
      }
    })
    v9.prepare(
      'INSERT INTO pelago_automation_emergency_stop (singleton_id, stopped, stopped_at, reason, updated_at) VALUES (1, 1, 1700000000000, ?, 1700000000000)'
    ).run('Legacy v9 stop')
    v9.close()

    const store = PelagoOrgStore.open(dbPath)
    try {
      const state = store.readAutomationEmergencyStop()
      expect(state.stopped).toBe(true)
      expect(state.reason).toBe('Legacy v9 stop')
      expect(state.replayingHeld).toBe(false)
      store.writeAutomationEmergencyStop({ stopped: false, actorKind: 'owner', replayingHeld: true })
      expect(store.readAutomationEmergencyStop().replayingHeld).toBe(true)
    } finally {
      store.dispose()
    }

    const verify = new SyncDatabase(dbPath)
    expect(verify.pragma('user_version', { simple: true })).toBe(PELAGO_ORG_SCHEMA_VERSION)
    expect(verify.pragma('foreign_key_check')).toEqual([])
    verify.close()
  })

  it('keeps legacy Automation & AutomationRun records without outcome/limits safe and readable', () => {
    const legacyAutomation = { preventOverlap: undefined }
    expect(isAutomationOverlapPrevented(legacyAutomation)).toBe(true)

    const now = Date.parse('2026-12-30T10:00:00Z')
    const legacyRun = {
      id: 'run-legacy',
      automationId: 'auto-legacy',
      title: 'Legacy',
      scheduledFor: now,
      status: 'completed' as const,
      trigger: 'scheduled' as const,
      workspaceId: null,
      sessionKind: 'chat' as const,
      chatSessionId: null,
      terminalSessionId: null,
      terminalPaneKey: null,
      terminalPtyId: null,
      outputSnapshot: null,
      precheckResult: null,
      usage: null,
      error: null,
      startedAt: now,
      dispatchedAt: now,
      createdAt: now
    }
    const usage = summarizeAutomationRunUsage([legacyRun])
    expect(usage.lastRunStatus).toBe('completed')
    expect(usage.lastRunOutcome).toBeUndefined()

    const today = summarizeTodayAutomationRuns([legacyRun], { now, timezone: 'UTC' })
    expect(today.total).toBe(1)
    expect(today.achieved).toBe(0)
    expect(today.notSaid).toBe(0)
    expect(today.failed).toBe(0)
  })
})
