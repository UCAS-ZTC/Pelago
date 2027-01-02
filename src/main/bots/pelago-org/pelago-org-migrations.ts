// Consolidated transactional schema migration runner for pelago-org.sqlite.
import type SyncDatabase from '../../sqlite/sync-database'
import { ensureAutomationEmergencyStopMigration } from './pelago-automation-emergency-stop-queries'
import { ensureAutomationGuardMigrations } from './pelago-automation-guard-queries'
import { ensureDelegationFinishedIndex } from './pelago-delegation-finished-queries'
import { ensureDelegationQuestionMigrations } from './pelago-delegation-question-queries'
import { ensureOrderNoteMigrations } from './pelago-order-note-queries'
import { ensurePelagoDelegationColumnMigrations } from './pelago-delegation-shared-files-queries'
import { PELAGO_DEPARTMENTS_SCHEMA } from './pelago-department-queries'
import { ensureDepartmentAndGroupMetaMigrations } from './pelago-group-meta-queries'
import { PELAGO_ORG_SCHEMA } from './pelago-org-rows'
import { ensureProposalMigrations } from './pelago-proposal-queries'
import { ensureStandingPermissionMigrations } from './pelago-standing-permission-queries'
import { ensureTaskAfterMigrations } from './pelago-task-after-queries'
import { ensureToolTicketMigrations } from './pelago-tool-ticket-queries'

export function runPelagoOrgMigrations(conn: SyncDatabase, writeFloor: number): void {
  conn.exec(PELAGO_ORG_SCHEMA)
  conn.exec(PELAGO_DEPARTMENTS_SCHEMA)
  ensurePelagoDelegationColumnMigrations(conn, writeFloor)
  ensureDelegationFinishedIndex(conn)
  ensureDelegationQuestionMigrations(conn)
  ensureProposalMigrations(conn)
  ensureDepartmentAndGroupMetaMigrations(conn)
  ensureStandingPermissionMigrations(conn)
  ensureAutomationGuardMigrations(conn)
  ensureAutomationEmergencyStopMigration(conn)
  ensureToolTicketMigrations(conn)
  ensureOrderNoteMigrations(conn)
  ensureTaskAfterMigrations(conn)
}
