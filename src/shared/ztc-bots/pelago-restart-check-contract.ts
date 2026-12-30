// Shared read-only contracts for Pelago post-restart self-check findings and RPC payloads.
// Electron-free and ASCII-clean so desktop, headless orcad, CLI, and renderer share one source of truth.
import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { PelagoStorageDatabaseCategory } from './pelago-storage-reclaim-contract'

export const PELAGO_RESTART_CHECK_CATEGORIES = [
  'broken_reference',
  'stuck_work',
  'database'
] as const
export type PelagoRestartCheckCategory = (typeof PELAGO_RESTART_CHECK_CATEGORIES)[number]

export const PELAGO_RESTART_CHECK_KINDS = [
  'event_rule_missing_employee',
  'event_rule_missing_department',
  'event_rule_missing_workflow',
  'event_rule_missing_automation',
  'automation_missing_employee',
  'scheduled_task_missing_employee',
  'workflow_step_missing_employee',
  'workflow_step_missing_department',
  'workflow_step_missing_workflow',
  'workflow_owner_missing_employee',
  'department_missing_head',
  'department_missing_parent',
  'reporting_missing_manager',
  'reporting_missing_department',
  'stuck_delegation_missing_session',
  'stuck_delegation_missing_employee',
  'stuck_delegation_paused_employee',
  'stuck_workflow_run',
  'stale_workflow_gate_approval',
  'db_integrity_failed',
  'db_foreign_key_failed',
  'db_schema_newer'
] as const
export type PelagoRestartCheckKind = (typeof PELAGO_RESTART_CHECK_KINDS)[number]

export type PelagoRestartCheckActionTarget =
  | { kind: 'event_rule'; ruleId: string }
  | { kind: 'automation'; automationId: string }
  | { kind: 'workflow'; pipelineId: string; runId?: string | null }
  | { kind: 'delegation'; delegationId: string }
  | { kind: 'approval'; proposalId: string }
  | { kind: 'org_department'; deptId: string }
  | { kind: 'org_employee'; botId: string }
  | { kind: 'storage_settings' }

export type PelagoRestartCheckFinding = {
  /** Stable logical identifier for this item across restarts. */
  id: string
  /** Signature of the exact observed condition; if it changes, a prior "Got it" no longer suppresses it. */
  fingerprint: string
  category: PelagoRestartCheckCategory
  kind: PelagoRestartCheckKind
  /** Plain human-readable name of the affected rule, task, workflow, employee, department, or data area. */
  subjectName: string
  /** Optional related name (for example the paused employee name on a delegation). */
  relatedName?: string | null
  /** Optional workflow step title when a specific step has a broken reference. */
  stepName?: string | null
  /** Optional database category for localized plain-language labels on DB findings. */
  dbArea?: PelagoStorageDatabaseCategory | null
  actionTarget: PelagoRestartCheckActionTarget
  /** Optional technical details shown only when the user expands "Details". */
  technicalDetail?: string | null
  /** True when the owner marked this exact finding + fingerprint as "Got it". */
  dismissed?: boolean
  detectedAt: number
}

export type PelagoRestartCheckSourceName =
  | 'bots'
  | 'departments'
  | 'event_rules'
  | 'automations'
  | 'workflows'
  | 'delegations'
  | 'workflow_runs'
  | 'approvals'
  | 'databases'

export type PelagoRestartCheckUncheckedReason =
  | 'disabled'
  | 'read_failed'
  | 'timeout'
  | 'truncated'

export type PelagoRestartCheckUncheckedPart = {
  source: PelagoRestartCheckSourceName
  reason: PelagoRestartCheckUncheckedReason
  detail?: string
}

export type PelagoRestartCheckSkippedDb = {
  name: string
  dbArea: PelagoStorageDatabaseCategory
  reason: 'timeout' | 'busy' | 'unreadable'
  elapsedMs: number
}

export type PelagoRestartCheckCounts = {
  total: number
  brokenReferences: number
  stuckWork: number
  database: number
  dismissed: number
}

export type PelagoRestartCheckReport = {
  checkedAt: number
  status: 'pending' | 'clean' | 'issues' | 'incomplete'
  /** Active findings that need attention (dismissed items excluded). */
  findings: PelagoRestartCheckFinding[]
  /** Every finding from the check, including ones marked "Got it" (`dismissed: true`). */
  allFindings: PelagoRestartCheckFinding[]
  /** Parts of the self-check that could not be verified (for Chief / Morning Checkup; not shown on Home). */
  uncheckedParts: PelagoRestartCheckUncheckedPart[]
  /** Databases skipped because the read-only integrity check timed out or hit a lock (not errors). */
  skippedDatabases: PelagoRestartCheckSkippedDb[]
  counts: PelagoRestartCheckCounts
}

export function summarizePelagoRestartCheckCounts(input: {
  findings: readonly PelagoRestartCheckFinding[]
  allFindings: readonly PelagoRestartCheckFinding[]
}): PelagoRestartCheckCounts {
  let brokenReferences = 0
  let stuckWork = 0
  let database = 0
  for (const item of input.findings) {
    if (item.category === 'broken_reference') {
      brokenReferences += 1
    } else if (item.category === 'stuck_work') {
      stuckWork += 1
    } else if (item.category === 'database') {
      database += 1
    }
  }
  const dismissed = input.allFindings.filter((item) => item.dismissed === true).length
  return {
    total: input.findings.length,
    brokenReferences,
    stuckWork,
    database,
    dismissed
  }
}

export function emptyPelagoRestartCheckReport(
  status: 'pending' | 'clean' | 'incomplete' = 'pending',
  checkedAt = 0
): PelagoRestartCheckReport {
  return {
    checkedAt,
    status,
    findings: [],
    allFindings: [],
    uncheckedParts: [],
    skippedDatabases: [],
    counts: {
      total: 0,
      brokenReferences: 0,
      stuckWork: 0,
      database: 0,
      dismissed: 0
    }
  }
}

export const PelagoRestartCheckGetParams = lazyZodSchema(() => z.strictObject({}))

export const PelagoRestartCheckDismissParams = lazyZodSchema(() =>
  z.strictObject({
    findingId: z.string().trim().min(1).max(256),
    fingerprint: z.string().trim().min(1).max(256)
  })
)
