// SQLite store for Pelago Governance Audit, Approval Proposals, and Event-Driven Delegations.
import type { PelagoDelegationStatus } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoGovernanceAuditRecord,
  PelagoGovernanceProposalRecord,
  PelagoProposalStatus
} from '../../../shared/ztc-bots/pelago-governance-contract'
import type {
  PelagoAuditAppendInput,
  PelagoDelegationCreateInput,
  PelagoDelegationUpdatePatch,
  PelagoProposalCreateInput
} from './pelago-org-store-types'
export type * from './pelago-org-store-types'
import {
  openWalDatabase,
  runInWalTransaction,
  shrinkAndReclaimIdleWalDatabase
} from '../../sqlite/open-wal-database'
import { sqliteSchemaAccess } from '../../sqlite/sqlite-schema-write-floor'
import type SyncDatabase from '../../sqlite/sync-database'
import {
  applyStartupGraceRow,
  claimBatchNotificationRow,
  createDelegationRow,
  findActiveDelegationBySessionRow,
  findDelegationsForArtifactRow,
  getDelegationRow,
  hasOpenChildDelegationsRow,
  hasSweepableDelegationsRow, listBatchDelegationsRow,
  listDelegationRows,
  listStallCandidateRows,
  touchDelegationActivityRow,
  updateDelegationRow,
  type DelegationListFilter
} from './pelago-delegation-queries'
import { findLatestDelegationBySessionRow, readBotDelegationChatStatesRow, type BotDelegationChatStates } from './pelago-delegation-chat-states'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import * as deptQ from './pelago-department-queries'
import { auditRowToRecord, delegationRowToRecord, prunePelagoOrgRetentionRows, type PelagoOrgPruneResult } from './pelago-org-rows'
import { listSubmittedReviewCandidateRows } from './pelago-delegation-review-queries'
import * as correctionQ from './pelago-delegation-correction-queries'
import * as batchQ from './pelago-delegation-batch-queries'
import * as sharedFilesQ from './pelago-delegation-shared-files-queries'
import * as proposalQ from './pelago-proposal-queries'
import * as standingQ from './pelago-standing-permission-queries'
import * as autoGuardQ from './pelago-automation-guard-queries'
import * as deferredEventsQ from './pelago-automation-deferred-events-queries'
import * as questionQ from './pelago-delegation-question-queries'
import * as emergencyStopQ from './pelago-automation-emergency-stop-queries'
import { listDelegationsKeysetRows, type PelagoDelegationsKeysetFilter } from './pelago-delegation-keyset-queries'
import { queryBriefingFinishedDelegationsRow, type PelagoBriefingDelegationsFilter } from './pelago-delegation-finished-queries'
import { readDelegationStateRows, readOwnerWaitingRow, readTaskTallyRows, type OwnerWaitingFilter } from './pelago-owner-waiting-queries'
import { appendAuditRow } from './pelago-audit-queries'
import * as toolTicketQ from './pelago-tool-ticket-queries'
import * as afterQ from './pelago-task-after-queries'
import { listOrderNoteRows, listOrderRootRows, type OrderNote, saveOrderNoteRow } from './pelago-order-note-queries'
import * as agreementQ from './pelago-agreement-queries'
import * as matterStopQ from './pelago-matter-stop-queries'
import * as matterQ from './pelago-matter-queries'
import { runPelagoOrgMigrations } from './pelago-org-migrations'

export const PELAGO_ORG_SCHEMA_VERSION = 14
export const PELAGO_ORG_WRITE_FLOOR = 5

const ORG_PRUNE_EVERY_WRITES = 100
const ORG_PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1_000

export class PelagoOrgStore {
  private closed = false
  private writesSincePrune = 0
  private lastPrunedAt = 0

  private constructor(private readonly db: SyncDatabase, readonly isReadOnly = false) {}

  private write<T>(fn: () => T): T {
    if (this.isReadOnly) {
      throw new Error('Pelago org database was written by a newer version and is read-only in this build.')
    }
    return fn()
  }

  static open(path: string): PelagoOrgStore {
    const db = openWalDatabase({
      path,
      schemaVersion: PELAGO_ORG_SCHEMA_VERSION,
      migrate: (conn) => runPelagoOrgMigrations(conn, PELAGO_ORG_WRITE_FLOOR)
    })
    const access = sqliteSchemaAccess(db, PELAGO_ORG_SCHEMA_VERSION)
    return new PelagoOrgStore(db, access === 'read-only')
  }

  private maybePruneRetention(now: number): void {
    this.writesSincePrune += 1
    const intervalElapsed = this.lastPrunedAt > 0 && now - this.lastPrunedAt >= ORG_PRUNE_INTERVAL_MS
    if (this.writesSincePrune < ORG_PRUNE_EVERY_WRITES && !intervalElapsed) {
      return
    }
    this.pruneRetention(now)
  }

  pruneRetention(now = Date.now()): PelagoOrgPruneResult {
    return this.write(() => {
      this.writesSincePrune = 0
      this.lastPrunedAt = now
      return runInWalTransaction(this.db, () => {
        const res = prunePelagoOrgRetentionRows(this.db, now)
        questionQ.pruneDelegationQuestionRetentionRows(this.db, now - 90 * 24 * 60 * 60 * 1_000)
        return res
      })
    })
  }

  dispose(): void { if (!this.closed) { this.closed = true; this.db.close() } }
  shrinkMemory(): void { shrinkAndReclaimIdleWalDatabase(this.db) }

  appendAudit(input: PelagoAuditAppendInput, now = Date.now()): PelagoGovernanceAuditRecord {
    return this.write(() => {
      const created = appendAuditRow(this.db, input, now)
      this.maybePruneRetention(now)
      return created
    })
  }

  getAudit(auditId: string): PelagoGovernanceAuditRecord | null {
    const row = this.db.prepare('SELECT * FROM pelago_governance_audit WHERE audit_id = ?').get(auditId)
    return row ? auditRowToRecord(row) : null
  }

  listAudits(limit = 50): PelagoGovernanceAuditRecord[] {
    return this.db.prepare('SELECT * FROM pelago_governance_audit ORDER BY created_at DESC, rowid DESC LIMIT ?').all(Math.max(1, Math.min(200, limit))).map(auditRowToRecord)
  }

  /** The latest file changes one employee made, newest first; not those it only saw. */
  listFileAuditsBy(botId: string, limit = 50): PelagoGovernanceAuditRecord[] {
    return this.db.prepare("SELECT * FROM pelago_governance_audit WHERE actor_bot_id = ? AND after_json LIKE '{\"kind\":\"exec_file_after\"%' AND after_json NOT LIKE '%\"isObserved\":true%' ORDER BY created_at DESC, rowid DESC LIMIT ?").all(botId, Math.max(1, Math.min(200, limit))).map(auditRowToRecord)
  }

  /** Recent file write/delete audits across all actors, newest first (rowid breaks same-ms ties). */
  listFileAudits(limit = 1000, fileName = ''): PelagoGovernanceAuditRecord[] {
    const named = `%${fileName.replace(/[\\%_]/g, '\\$&')}%`
    return this.db.prepare("SELECT * FROM pelago_governance_audit WHERE action IN ('exec.file_write', 'exec.file_delete') AND (after_json LIKE ?1 ESCAPE '\\' OR before_json LIKE ?1 ESCAPE '\\') ORDER BY created_at DESC, rowid DESC LIMIT ?2").all(named, Math.max(1, Math.min(5000, limit))).map(auditRowToRecord)
  }

  markAuditRolledBack(auditId: string, now = Date.now()): PelagoGovernanceAuditRecord | null {
    return this.write(() => {
      const changed = this.db.prepare('UPDATE pelago_governance_audit SET rolled_back_at = ? WHERE audit_id = ? AND rolled_back_at IS NULL').run(now, auditId)
      return changed.changes > 0 ? this.getAudit(auditId) : null
    })
  }

  createProposal(input: PelagoProposalCreateInput, now = Date.now()): PelagoGovernanceProposalRecord {
    return this.write(() => {
      const created = proposalQ.createProposalRow(this.db, input, now)
      this.maybePruneRetention(now)
      return created
    })
  }
  getProposal = (proposalId: string) => proposalQ.getProposalRow(this.db, proposalId)
  listPendingPipelineProposals = () => proposalQ.listPendingPipelineProposalRows(this.db)
  listProposals = (status?: PelagoProposalStatus, limit = 50) => proposalQ.listProposalRows(this.db, status, limit)
  listMemoryProposals = (since: number) => proposalQ.listMemoryProposalRows(this.db, since)
  listOwnerProposals = (limit = 50) => proposalQ.listOwnerProposalRows(this.db, limit)
  listManagerProposals = () => proposalQ.listManagerProposalRows(this.db)
  listApprovedExternalReadProposals = (sessionId: string) => proposalQ.listApprovedExternalReadProposalRows(this.db, sessionId)
  listApprovedExternalWriteProposals = (sessionId: string) => proposalQ.listApprovedExternalWriteProposalRows(this.db, sessionId)
  passProposalOn = (input: { proposalId: string; from: string; to: string | null; note: string | null }) =>
    this.write(() => proposalQ.passProposalOnRow(this.db, input))

  decideProposal(
    proposalId: string, decision: proposalQ.ProposalDecision, note?: string | null, now = Date.now(),
    extra?: proposalQ.ProposalDecisionExtra
  ): PelagoGovernanceProposalRecord | null {
    return this.write(() => {
      const updated = proposalQ.decideProposalRow(this.db, proposalId, decision, note ?? null, now, extra)
      if (updated) { this.maybePruneRetention(now) }
      return updated
    })
  }

  /** Atomically verifies status + optional ScreenAskID and commits the proposal decision inside one WAL transaction. */
  decideProposalWithScreenAskId(
    proposalId: string, decision: proposalQ.ProposalDecision, note?: string | null,
    expectedScreenAskId?: string, now = Date.now(), extra?: proposalQ.ProposalDecisionExtra
  ): proposalQ.ProposalScreenDecision {
    return this.write(() => runInWalTransaction(this.db, () => {
      const res = proposalQ.decideProposalWithScreenAskIdRow(this.db, proposalId, decision, note ?? null, expectedScreenAskId, now, extra)
      if (res.ok) { this.maybePruneRetention(now) }
      return res
    }))
  }

  revertProposalToPending = (proposalId: string, before?: proposalQ.ProposalDecisionExtra) =>
    this.write(() => proposalQ.revertProposalToPendingRow(this.db, proposalId, before))

  createDelegation = (i: PelagoDelegationCreateInput, now = Date.now()) => this.write(() => { const created = createDelegationRow(this.db, i, now); this.maybePruneRetention(now); return created })
  getDelegation = (id: string) => getDelegationRow(this.db, id)
  findActiveDelegationBySession = (id: string) => findActiveDelegationBySessionRow(this.db, id)
  findLatestDelegationBySession = (id: string) => findLatestDelegationBySessionRow(this.db, id)
  findDelegationsForArtifact = (artifactId: string, sessionId?: string | null) => findDelegationsForArtifactRow(this.db, artifactId, sessionId)
  /** With `reportVersion` the change is for that report only; null once another one stands there. */
  updateDelegation = (id: string, patch: PelagoDelegationUpdatePatch, now = Date.now(), expected?: readonly PelagoDelegationStatus[], reportVersion?: number) => this.write(() => {
    const updated = reportVersion === undefined ? updateDelegationRow(this.db, id, patch, now, expected) : correctionQ.updateDelegationAtReportVersionRow(this.db, id, patch, now, expected, reportVersion)
    if (updated && updated.settledAt !== null) { this.maybePruneRetention(now) }
    return updated
  })
  keepLateReport = (input: correctionQ.KeepLateReportInput, now = Date.now()) => this.write(() => correctionQ.keepLateReportRow(this.db, input, now))
  replaceSubmittedReport = (input: correctionQ.ReplaceSubmittedReportInput, now = Date.now()) => this.write(() => correctionQ.replaceSubmittedReportRow(this.db, input, now))
  listDelegations = (filter: DelegationListFilter = {}) => listDelegationRows(this.db, filter)
  listDelegationsKeyset = (filter: PelagoDelegationsKeysetFilter = {}) => listDelegationsKeysetRows(this.db, filter)
  queryBriefingDelegations = (filter: PelagoBriefingDelegationsFilter) => queryBriefingFinishedDelegationsRow(this.db, filter)
  readOwnerWaiting = (filter: OwnerWaitingFilter) => readOwnerWaitingRow(this.db, filter)
  readTaskTallies = () => readTaskTallyRows(this.db)
  readDelegationStates = (ids: readonly string[]) => readDelegationStateRows(this.db, ids)
  readBotDelegationChatStates = (botId: string): BotDelegationChatStates => readBotDelegationChatStatesRow(this.db, botId)
  listBatchDelegations = (scope: { batchId: string; issuerBotId: string | null; parentDelegationId: string | null }) => listBatchDelegationsRow(this.db, scope)
  claimBatchNotification = (scope: { batchId: string; issuerBotId: string | null; parentDelegationId: string | null; now?: number; delegationIds?: readonly string[] }) => this.write(() => claimBatchNotificationRow(this.db, scope))
  unclaimBatchNotification = (scope: { batchId: string; issuerBotId: string | null; parentDelegationId: string | null; claimedAt: number }) => this.write(() => batchQ.unclaimBatchNotificationRow(this.db, scope))
  listPendingBatchScopes = (now?: number) => batchQ.listPendingBatchScopesRows(this.db, now)
  listIncompleteExpectedBatches = (issuerBotId?: string, now?: number) => batchQ.listIncompleteExpectedBatchesRows(this.db, issuerBotId, now)
  hasOpenChildDelegations = (parentId: string) => hasOpenChildDelegationsRow(this.db, parentId)
  hasPendingExpectedBatchChildren = (parentId: string) => sharedFilesQ.hasPendingExpectedBatchChildrenRow(this.db, parentId)
  hasSweepableDelegations = (now?: number) => hasSweepableDelegationsRow(this.db, now)
  touchDelegationActivity = (id: string, now = Date.now()) => this.write(() => touchDelegationActivityRow(this.db, id, now))
  applyStartupGrace = (now = Date.now()) => this.write(() => applyStartupGraceRow(this.db, now))
  listStallCandidates = (now = Date.now()) => listStallCandidateRows(this.db, now)
  listSubmittedReviewCandidates = () => listSubmittedReviewCandidateRows(this.db, delegationRowToRecord)
  listExpiredSharedFilesCandidates = (cutoffMs: number) => sharedFilesQ.listExpiredSharedFilesCandidateRows(this.db, cutoffMs, delegationRowToRecord)
  markSharedFilesCleaned = (id: string, now = Date.now()) => this.write(() => sharedFilesQ.markSharedFilesCleanedRow(this.db, id, now))
  listPendingBatchInterimCandidates = () => sharedFilesQ.listPendingBatchInterimCandidateRows(this.db, delegationRowToRecord)
  claimBatchInterimNotifications = (items: readonly sharedFilesQ.BatchInterimClaimItem[]) => this.write(() => sharedFilesQ.claimBatchInterimNotificationsRow(this.db, items))
  unclaimBatchInterimNotifications = (items: readonly sharedFilesQ.BatchInterimClaimItem[]) => this.write(() => sharedFilesQ.unclaimBatchInterimNotificationsRow(this.db, items))
  listTasksBelow = (ids: readonly string[]) => matterStopQ.listTasksBelowRows(this.db, ids)
  listLooseTasksOfChats = (sessionIds: readonly string[], since: number) => matterStopQ.listLooseTasksOfChatsRows(this.db, sessionIds, since)
  listUnfinishedMatterStops = () => matterStopQ.listUnfinishedMatterStopRows(this.db)
  listStoppedTaskChats = (since: number) => matterStopQ.listStoppedTaskChatRows(this.db, since)
  listMatterAudits = (ids: readonly string[]) => matterStopQ.listMatterAuditRows(this.db, ids)
  listMatterSheets = (ids: readonly string[], sessionIds: readonly string[]) => matterStopQ.listMatterSheetRows(this.db, ids, sessionIds)
  readMatterTopTask = (id: string) => matterQ.readMatterTopTaskRow(this.db, id)
  readTaskOfChatAt = (sessionIds: readonly string[], at: number) => matterQ.readTaskOfChatAtRow(this.db, sessionIds, at)
  listMatterSheetsOfAllTime = (query: matterQ.MatterRecordsQuery) => matterQ.listMatterSheetsOfAllTimeRows(this.db, query)
  listFilesOfChats = (chats: matterQ.MatterRecordsQuery['chats']) => matterQ.listFilesOfChatsRows(this.db, chats)
  listMatterQuestions = (query: Pick<matterQ.MatterRecordsQuery, 'delegationIds' | 'runIds'>) => matterQ.listMatterQuestionRows(this.db, query)
  listDepartments = (): PelagoDepartmentRecord[] => deptQ.listDepartmentRows(this.db)
  getDepartment = (id: string): PelagoDepartmentRecord | null => deptQ.getDepartmentRow(this.db, id)
  upsertDepartment = (input: deptQ.PelagoDepartmentUpsertRowInput, now = Date.now()) => this.write(() => deptQ.upsertDepartmentRow(this.db, input, now))
  deleteDepartment = (id: string, now = Date.now()) => this.write(() => deptQ.deleteDepartmentRow(this.db, id, now))
  clearDepartmentHeadBot = (id: string, now = Date.now()) => this.write(() => deptQ.clearDepartmentHeadBotRows(this.db, id, now))
  unlinkDepartmentGroup = (id: string, now = Date.now()) => this.write(() => deptQ.unlinkDepartmentGroupRows(this.db, id, now))
  listGroupMeta = (): PelagoGroupMetaRecord[] => deptQ.listGroupMetaRows(this.db)
  getGroupMeta = (id: string): PelagoGroupMetaRecord | null => deptQ.getGroupMetaRow(this.db, id)
  upsertGroupMeta = (input: deptQ.PelagoGroupMetaUpsertRowInput, now = Date.now()) => this.write(() => deptQ.upsertGroupMetaRow(this.db, input, now))
  upsertGroupMetaWithPurposePrecondition = (input: deptQ.PelagoGroupMetaUpsertRowInput, expectedPurposeSignature: string, now = Date.now()) =>
    this.write(() => deptQ.upsertGroupMetaWithPurposePreconditionRow(this.db, input, expectedPurposeSignature, now))
  deleteGroupMeta = (id: string): boolean => this.write(() => deptQ.deleteGroupMetaRow(this.db, id))
  listStandingPermissions = () => standingQ.listStandingPermissionRows(this.db)
  getStandingPermission = (id: string) => standingQ.getStandingPermissionRow(this.db, id)
  upsertStandingPermission = (input: standingQ.StandingPermissionUpsertInput, now = Date.now()) => this.write(() => standingQ.upsertStandingPermissionRow(this.db, input, now))
  deleteStandingPermission = (id: string): boolean => this.write(() => standingQ.deleteStandingPermissionRow(this.db, id))
  deleteStandingPermissionsForBot = (botId: string): number => this.write(() => standingQ.deleteStandingPermissionsForBotRows(this.db, botId))
  deleteStandingPermissionsForServer = (serverId: string): number => this.write(() => standingQ.deleteStandingPermissionsForServerRows(this.db, serverId))
  recordStandingPermissionUsesBatch = (updates: readonly standingQ.StandingPermissionUseDelta[]): number => this.write(() => standingQ.recordStandingPermissionUsesBatch(this.db, updates))
  upsertAutomationGuard = (input: autoGuardQ.AutomationGuardUpsertInput, now = Date.now()) => this.write(() => autoGuardQ.upsertAutomationGuardRow(this.db, input, now))
  getAutomationGuard = (automationId: string, dayKey: string, kind: autoGuardQ.AutomationGuardKind) => autoGuardQ.getAutomationGuardRow(this.db, automationId, dayKey, kind)
  resolveAutomationGuard = (input: autoGuardQ.AutomationGuardResolveInput, now = Date.now()) => this.write(() => autoGuardQ.resolveAutomationGuardRows(this.db, input, now))
  listActiveAutomationGuards = (kind?: autoGuardQ.AutomationGuardKind, dayKey?: string) => autoGuardQ.listActiveAutomationGuardRows(this.db, kind, dayKey)
  listAutomationNeedsOfRuns = () => autoGuardQ.listAutomationNeedOfRunRows(this.db)
  setBotDailySchedulePause = (botId: string, dayKey: string, paused: boolean, sourceAutomationId?: string | null, now = Date.now()) =>
    this.write(() => autoGuardQ.setBotDailySchedulePauseRow(this.db, botId, dayKey, paused, sourceAutomationId ?? null, now))
  isBotSchedulePausedForDay = (botId: string, dayKey: string, options?: { timezone?: string; now?: number }) =>
    autoGuardQ.isBotSchedulePausedForDayRow(this.db, botId, dayKey, options)
  enqueueDeferredAutomationEvent = (input: { automationId: string; eventKey: string; eventJson: string; reason: string }, now = Date.now()) =>
    this.write(() => deferredEventsQ.enqueueDeferredAutomationEventRow(this.db, input, now))
  listPendingDeferredAutomationEvents = (automationId?: string) => deferredEventsQ.listPendingDeferredAutomationEventRows(this.db, automationId)
  markDeferredAutomationEventReplayed = (id: number, now = Date.now()) => this.write(() => deferredEventsQ.markDeferredAutomationEventReplayedRow(this.db, id, now))
  createDelegationQuestion = (input: questionQ.PelagoDelegationQuestionCreateInput, now = Date.now()) =>
    this.write(() => { const created = questionQ.createDelegationQuestionRow(this.db, input, now); this.maybePruneRetention(now); return created })
  getDelegationQuestion = (questionId: string) => questionQ.getDelegationQuestionRow(this.db, questionId)
  updateDelegationQuestion = (
    questionId: string, patch: questionQ.PelagoDelegationQuestionUpdatePatch, now = Date.now(),
    expected?: readonly ('open' | 'answered' | 'canceled' | 'closed')[]
  ) => this.write(() => questionQ.updateDelegationQuestionRow(this.db, questionId, patch, now, expected))
  listDelegationQuestions = (filter?: questionQ.PelagoDelegationQuestionListFilter) => questionQ.listDelegationQuestionsRow(this.db, filter)
  hasOpenQuestionForDelegation = (delegationId: string, direction?: 'upward' | 'downward') => questionQ.hasOpenQuestionForDelegationRow(this.db, delegationId, direction)
  hasOpenQuestionForSession = (sessionId: string, direction?: 'upward' | 'downward') => questionQ.hasOpenQuestionForSessionRow(this.db, sessionId, direction)
  closeOpenQuestionsForDelegation = (delegationId: string, status: 'canceled' | 'closed', closeReason: string, now = Date.now()) =>
    this.write(() => questionQ.closeOpenQuestionsForDelegationRow(this.db, delegationId, status, closeReason, now))
  closeOpenQuestionsForPipelineRun = (pipelineRunId: string, status: 'canceled' | 'closed', closeReason: string, now = Date.now()) =>
    this.write(() => questionQ.closeOpenQuestionsForPipelineRunRow(this.db, pipelineRunId, status, closeReason, now))
  closeOpenQuestionsForPipelineStep = (pipelineRunId: string, pipelineStepId: string, status: 'canceled' | 'closed', closeReason: string, now = Date.now()) =>
    this.write(() => questionQ.closeOpenQuestionsForPipelineStepRow(this.db, pipelineRunId, pipelineStepId, status, closeReason, now))
  listUndeliveredAnsweredQuestions = (botId?: string) => questionQ.listUndeliveredAnsweredQuestionsRow(this.db, botId)
  readAutomationEmergencyStop = () => emergencyStopQ.readAutomationEmergencyStopRow(this.db)
  writeAutomationEmergencyStop = (input: emergencyStopQ.WriteEmergencyStopRowInput, now = Date.now()) =>
    this.write(() => emergencyStopQ.writeAutomationEmergencyStopRow(this.db, input, now))
  setAutomationEmergencyStopReplaying = (replaying: boolean, now = Date.now()) => this.write(() => emergencyStopQ.setAutomationEmergencyStopReplayingRow(this.db, replaying, now))
  listPendingDeferredEventsByReasonPrefix = (reasonPrefix: string) => emergencyStopQ.listPendingDeferredEventsByReasonPrefixRow(this.db, reasonPrefix)
  markDeferredEventsReplayedByIds = (ids: readonly number[], now = Date.now()) => this.write(() => emergencyStopQ.markDeferredEventsReplayedByIdsRow(this.db, ids, now))
  saveToolTicket = (row: Parameters<typeof toolTicketQ.saveToolTicketRow>[1]) => this.write(() => toolTicketQ.saveToolTicketRow(this.db, row))
  markToolTicketDelivered = (ticketId: string, now = Date.now()) => this.write(() => toolTicketQ.markToolTicketDeliveredRow(this.db, ticketId, now))
  listUndeliveredToolTickets = () => toolTicketQ.listUndeliveredToolTicketRows(this.db)
  saveToolEntranceKey = (input: toolTicketQ.ToolEntranceKeyRow & { keyHash: string }, now = Date.now()) => this.write(() => toolTicketQ.saveToolEntranceKeyRow(this.db, input, now))
  findToolEntranceKey = (keyHash: string) => toolTicketQ.findToolEntranceKeyRow(this.db, keyHash)
  readToolEntranceTold = (sessionId: string) => toolTicketQ.readToolEntranceToldRow(this.db, sessionId)
  saveToolEntranceTold = (sessionId: string, told: string) => this.write(() => toolTicketQ.saveToolEntranceToldRow(this.db, sessionId, told))
  saveOrderNote = (rootIds: readonly string[], note: OrderNote) => this.write(() => saveOrderNoteRow(this.db, rootIds, note))
  listOrderNotes = (rootIds: readonly string[]) => listOrderNoteRows(this.db, rootIds)
  listOrderRoots = (originNoteId: string) => listOrderRootRows(this.db, originNoteId)
  readAgreement = (rootIds: readonly string[]) => agreementQ.readAgreementRow(this.db, rootIds)
  listAgreements = (rootIds: readonly string[]) => agreementQ.listAgreementRows(this.db, rootIds)
  saveNewVersion = (input: agreementQ.NewVersion) => this.write(() => agreementQ.saveNewVersionRow(this.db, input))
  readPartVersion = (id: string) => agreementQ.readPartVersionRow(this.db, id)
  patchPartVersion = (id: string, patch: Partial<Omit<agreementQ.PartVersion, 'delegationId'>>, now: number, onlyAt?: number) => this.write(() => agreementQ.patchPartVersionRow(this.db, id, patch, now, undefined, onlyAt))
  notePartsGiven = (ids: readonly string[], version: number, now: number) => this.write(() => agreementQ.notePartsGivenRow(this.db, ids, version, now))
  listOpenParts = () => agreementQ.listOpenPartRows(this.db)
  saveTaskAfter = (id: string, afterIds: readonly string[], batchId: string, now = Date.now()) => this.write(() => afterQ.saveTaskAfterRows(this.db, id, afterIds, batchId, now))
  listTasksBefore = (id: string) => afterQ.listTasksBeforeRows(this.db, id)
  listTasksAfter = (id: string) => afterQ.listTasksAfterRows(this.db, id, delegationRowToRecord)
  listWaitingTasks = () => afterQ.listWaitingTaskRows(this.db, delegationRowToRecord)
  listTaskWaits = () => afterQ.listTaskWaitRows(this.db)
}
