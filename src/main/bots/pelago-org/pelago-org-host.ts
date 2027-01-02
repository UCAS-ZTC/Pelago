// Runtime host for Pelago Org Governance (audit, proposals) and Zero-Token Event-Driven Delegations.
import { readDepartments } from './pelago-departments-read'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord, PelagoGroupMetaRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord, PelagoProposalStatus } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoApprovalDesk } from './pelago-approval-desk'
import { withPelagoApprovalOwnerNotices } from './pelago-approval-owner-notice'
import { invalidateExternalGrantCachesForProposal } from '../owner-named-places/approved-external-write-places'
import type { StructuredAgentSessionRequestFailure } from '../../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { BotsDbWorkerClient } from '../db-worker/bots-db-worker-client'
import { buildPelagoSupervisorDeps } from './pelago-delegation-session-cancel'
import { handleOrgBotRequestFailed, handleOrgBotTurnFinished, handleOrgBotUnavailable } from './pelago-org-host-bot-events'
import { createRuntimeApprovalDesk } from './pelago-approval-desk-runtime'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import {
  bindPelagoOrgHostResolvers,
  createPelagoOrgLifecycle,
  refreshToolServersAfterDepartmentChange,
  type PelagoOrgLifecycle
} from './pelago-org-host-lifecycle'
import { pelagoOrgStoreFile, type PelagoOrgRemote } from './pelago-org-ops'
import type { DelegationListFilter } from './pelago-delegation-list-queries'
import type { PelagoDepartmentUpsertRowInput, PelagoGroupMetaUpsertRowInput } from './pelago-department-queries'
import type { PelagoAuditAppendInput, PelagoProposalCreateInput } from './pelago-org-store'
import type { ProposalDecision, ProposalDecisionExtra } from './pelago-proposal-queries'
import type { StandingPermissionUpsertInput } from './pelago-standing-permission-queries'
import { createPelagoStandingHostOps, type PelagoStandingHostOps } from './pelago-standing-permission-use-buffer'
import { refreshTaskCardOfProposal } from './pelago-proposal-task-card'
import { createPelagoTaskReads } from './pelago-task-reads'
import { createPelagoAutomationGuardHostOps, type PelagoAutomationGuardHostOps } from './pelago-automation-guard-host-ops'

export type PelagoProposalLifecycleEvent =
  /** It waits for the owner from now on, new or passed on by a manager. */
  | { kind: 'created'; proposal: PelagoGovernanceProposalRecord; silentImPush?: boolean }
  | { kind: 'decided'; proposal: PelagoGovernanceProposalRecord }

export class PelagoOrgHost {
  private readonly stores = new Map<string, PelagoOrgRemote>()
  private readonly departmentsByPath = new Map<string, PelagoDepartmentRecord[]>()
  private readonly departmentsGenByPath = new Map<string, number>()
  private readonly proposalListeners = new Set<(event: PelagoProposalLifecycleEvent) => void>()
  private readonly standing: PelagoStandingHostOps
  private readonly lifecycle: PelagoOrgLifecycle
  private readonly refreshTaskCard: (proposal: PelagoGovernanceProposalRecord | null) => void
  private disposed = false
  private readonly unregisterResolvers: () => void
  readonly supervisor: PelagoDelegationSupervisor
  readonly approvals: PelagoApprovalDesk
  readonly automationGuards: PelagoAutomationGuardHostOps
  readonly taskReads = createPelagoTaskReads(() => this.lifecycle.hasActiveStoreStrict(), () => this.store())

  constructor(
    private readonly deps: {
      db: Pick<BotsDbWorkerClient, 'org'>
      runtime: () => OrcaRuntimeService
      notify: () => void
      readUiLanguage?: () => string | undefined
    }
  ) {
    this.standing = createPelagoStandingHostOps({
      hasActiveStore: () => this.hasActiveStore(),
      store: () => this.store(),
      notifySaved: (op) => this.notifySaved(op),
      notifySettingsChanged: () => this.deps.runtime().notifyBotsChanged?.({ kinds: ['settings'] })
    })
    const supervisorDeps = buildPelagoSupervisorDeps({
      store: () => this.store(),
      listDepartments: () => this.listDepartments(),
      runtime: deps.runtime,
      notify: deps.notify,
      readUiLanguage: deps.readUiLanguage,
      armWatchdog: () => this.armStallWatchdog()
    })
    this.supervisor = new PelagoDelegationSupervisor(supervisorDeps)
    this.refreshTaskCard = (proposal) => refreshTaskCardOfProposal(supervisorDeps, proposal)
    this.approvals = createRuntimeApprovalDesk({
      store: () => this.store(),
      listDepartments: () => this.listDepartments(),
      runtime: deps.runtime,
      changed: deps.notify,
      askOwner: (proposal, silent) => this.askOwner(proposal, silent)
    })
    this.unregisterResolvers = bindPelagoOrgHostResolvers({
      isDisposed: () => this.disposed,
      runtime: this.deps.runtime,
      getGroupMeta: (groupId) => this.getGroupMeta(groupId),
      listActiveDelegations: (botId) => this.listDelegations({ botId, activeOnly: true, limit: 200 })
    })
    this.lifecycle = createPelagoOrgLifecycle({
      isDisposed: () => this.disposed,
      storePath: () => pelagoOrgStoreFile(getProfileUserDataPath()),
      hasOpenedStore: (path) => this.stores.has(path),
      listDepartments: () => this.listDepartments(),
      store: () => this.store(),
      notifyProposalDecided: (closed) => this.notifyProposalDecided(closed),
      approvals: this.approvals,
      supervisor: this.supervisor, ensureChatHost: () => this.deps.runtime().ensureStructuredAgentSessionHost()
    })
    this.automationGuards = createPelagoAutomationGuardHostOps({
      hasActiveStore: () => this.hasActiveStore(),
      hasActiveStoreStrict: () => this.lifecycle.hasActiveStoreStrict(),
      store: () => this.store(),
      runtime: deps.runtime,
      notify: deps.notify
    })
  }

  private storeAt(path: string): PelagoOrgRemote {
    let store = this.stores.get(path)
    if (!store) {
      store = this.deps.db.org(path)
      this.stores.set(path, store)
    }
    return store
  }

  store(): PelagoOrgRemote {
    return this.storeAt(pelagoOrgStoreFile(getProfileUserDataPath()))
  }

  private hasActiveStore(path?: string): Promise<boolean> {
    return this.lifecycle.hasActiveStore(path)
  }

  /** Startup reconciliation: close orphaned exec proposals, grant post-restart grace, and arm watchdog if sweepable tasks exist. */
  reconcileOnStartup = (): Promise<void> => this.lifecycle.reconcileOnStartup()
  whenStartupReconciled = (): Promise<void> => this.lifecycle.whenStartupReconciled()
  findLatestDelegationForSession = (sessionId: string) =>
    this.lifecycle.findLatestDelegationForSession(sessionId)
  armStallWatchdog = (): void => this.lifecycle.armStallWatchdog()

  async findActiveDelegationForSession(sessionId: string): Promise<PelagoDelegationRecord | null> {
    if (!(await this.hasActiveStore())) {
      return null
    }
    return this.store().findActiveDelegationBySession(sessionId)
  }

  async findDelegationsForArtifact(artifactId: string, sessionId?: string | null): Promise<PelagoDelegationRecord[]> {
    return (await this.hasActiveStore()) ? this.store().findDelegationsForArtifact(artifactId, sessionId) : []
  }

  private botHookDeps() {
    return {
      hasActiveStore: () => this.hasActiveStore(),
      runtime: this.deps.runtime,
      supervisor: this.supervisor,
      approvals: this.approvals,
      automationGuards: this.automationGuards
    }
  }

  onBotTurnFinished = (input: {
    botId: string; sessionId: string; turnId?: string; outcome: string; assistantText?: string; structuredResult?: Record<string, unknown> | null
  }) => handleOrgBotTurnFinished(this.botHookDeps(), input)

  onBotRequestFailed = (failure: StructuredAgentSessionRequestFailure, why?: string) =>
    handleOrgBotRequestFailed(this.botHookDeps(), failure, why)

  onBotUnavailable = (botId: string, reason: string) =>
    handleOrgBotUnavailable(this.botHookDeps(), botId, reason)

  private async notifySaved<T>(op: () => Promise<T>): Promise<T> {
    const saved = await op()
    this.deps.notify()
    return saved
  }
  recordAudit = (input: PelagoAuditAppendInput) => this.notifySaved(() => this.store().appendAudit(input))
  listAudits = async (limit = 50) => ((await this.hasActiveStore()) ? this.store().listAudits(limit) : [])
  listFileAudits = async (limit = 1000, fileName = '') => ((await this.hasActiveStore()) ? this.store().listFileAudits(limit, fileName) : [])
  listFileAuditsBy = async (botId: string, limit = 50) => ((await this.hasActiveStore()) ? this.store().listFileAuditsBy(botId, limit) : [])
  listUndeliveredToolTickets = async () => ((await this.hasActiveStore()) ? this.store().listUndeliveredToolTickets() : [])
  getAudit = async (id: string) => ((await this.hasActiveStore()) ? this.store().getAudit(id) : null)
  markAuditRolledBack = (id: string) => this.notifySaved(() => this.store().markAuditRolledBack(id))
  onProposalEvent(listener: (event: PelagoProposalLifecycleEvent) => void): () => void {
    this.proposalListeners.add(listener)
    return () => this.proposalListeners.delete(listener)
  }
  private emitProposalEvent(event: PelagoProposalLifecycleEvent): void {
    this.refreshTaskCard(event.proposal)
    for (const listener of this.proposalListeners) {
      try { listener(event) } catch (err) { console.warn('[pelago-org] proposal listener threw', err) }
    }
  }
  private askOwner(proposal: PelagoGovernanceProposalRecord, silent: boolean): void {
    this.emitProposalEvent({ kind: 'created', proposal, ...(silent ? { silentImPush: true } : {}) })
  }
  createProposal = async (input: PelagoProposalCreateInput, options?: { silentImPush?: boolean }) => {
    const approverBotId = await this.approvals.managerIdFor(input)
    const saved = await this.notifySaved(() => this.store().createProposal({ ...input, approverBotId }))
    const silent = options?.silentImPush === true
    if (saved.approverBotId) { this.refreshTaskCard(saved); void this.approvals.ask(saved, { silent }) } else { this.askOwner(saved, silent) }
    return saved
  }
  /** What waits for the owner; requests a manager is asked about are not among them. */
  listOwnerProposals = async (limit = 50) => (await this.hasActiveStore()) ? this.store().listOwnerProposals(limit) : []
  listManagerProposals = async () => (await this.hasActiveStore()) ? this.store().listManagerProposals() : []
  listApprovedExternalReadProposals = async (sessionId: string) =>
    (await this.hasActiveStore()) ? this.store().listApprovedExternalReadProposals(sessionId) : []
  listApprovedExternalWriteProposals = async (sessionId: string) =>
    (await this.hasActiveStore()) ? this.store().listApprovedExternalWriteProposals(sessionId) : []
  listProposals = async (status?: PelagoProposalStatus, limit = 50) =>
    (await this.hasActiveStore()) ? this.store().listProposals(status, limit) : []
  listMemoryProposals = async (since: number) => (await this.hasActiveStore()) ? this.store().listMemoryProposals(since) : []
  listPendingPipelineProposals = async () =>
    (await this.hasActiveStore()) ? this.store().listPendingPipelineProposals() : []
  getProposal = async (id: string) => ((await this.hasActiveStore()) ? this.store().getProposal(id) : null)
  notifyProposalDecided(proposal: PelagoGovernanceProposalRecord): void {
    this.approvals.settled(proposal.proposalId)
    invalidateExternalGrantCachesForProposal(proposal.payloadJson)
    this.emitProposalEvent({ kind: 'decided', proposal })
  }
  decideProposal = async (
    id: string, decision: ProposalDecision, note?: string | null, options?: { silent?: boolean; extra?: ProposalDecisionExtra }
  ) => {
    const saved = await this.notifySaved(() => this.store().decideProposal(id, decision, note, undefined, options?.extra))
    if (saved && !options?.silent) { this.notifyProposalDecided(saved) } else { this.refreshTaskCard(saved) }
    return saved
  }
  decideProposalWithScreenAskId = async (
    id: string, decision: ProposalDecision, note?: string | null, expectedScreenAskId?: string,
    options?: { silent?: boolean; extra?: ProposalDecisionExtra }
  ) => {
    const res = await this.store().decideProposalWithScreenAskId(id, decision, note, expectedScreenAskId, undefined, options?.extra)
    if (res.ok) {
      this.deps.notify()
      if (!options?.silent) { this.notifyProposalDecided(res.proposal) } else { this.refreshTaskCard(res.proposal) }
    }
    return res
  }
  revertProposalToPending = async (id: string, before?: ProposalDecisionExtra) => {
    const saved = await this.notifySaved(() => this.store().revertProposalToPending(id, before))
    this.refreshTaskCard(saved)
    return saved
  }
  listDelegations = async (filter: DelegationListFilter = {}) => ((await this.hasActiveStore()) ? this.store().listDelegations(filter) : [])
  listTaskWaits = async () => ((await this.hasActiveStore()) ? this.store().listTaskWaits() : [])
  listDelegationQuestions = async (filter: Parameters<PelagoOrgRemote['listDelegationQuestions']>[0] = {}) =>
    (await this.hasActiveStore()) ? this.store().listDelegationQuestions(filter) : []
  getDelegationQuestion = async (questionId: string) => (await this.hasActiveStore()) ? this.store().getDelegationQuestion(questionId) : null
  listDelegationsKeyset = this.taskReads.listKeyset
  listDepartmentsCached(): readonly PelagoDepartmentRecord[] {
    return this.departmentsByPath.get(pelagoOrgStoreFile(getProfileUserDataPath())) ?? []
  }
  async listDepartments(): Promise<PelagoDepartmentRecord[]> {
    const path = pelagoOrgStoreFile(getProfileUserDataPath())
    const gen = (this.departmentsGenByPath.get(path) ?? 0) + 1
    this.departmentsGenByPath.set(path, gen)
    const rows = await readDepartments(path, async () => ((await this.hasActiveStore(path)) ? this.storeAt(path).listDepartments() : []))
    if (!this.disposed && this.departmentsGenByPath.get(path) === gen) {
      this.departmentsByPath.set(path, rows)
    }
    return rows
  }
  getDepartment = async (deptId: string) =>
    (await this.hasActiveStore()) ? this.store().getDepartment(deptId) : null
  private async mutateDepartments<T>(op: (store: PelagoOrgRemote) => Promise<T>): Promise<T> {
    const path = pelagoOrgStoreFile(getProfileUserDataPath())
    const gen = (this.departmentsGenByPath.get(path) ?? 0) + 1
    this.departmentsGenByPath.set(path, gen)
    const store = this.storeAt(path)
    const res = await op(store)
    const rows = await store.listDepartments().catch(() => null)
    if (rows && !this.disposed && this.departmentsGenByPath.get(path) === gen) {
      this.departmentsByPath.set(path, rows)
    }
    refreshToolServersAfterDepartmentChange()
    this.deps.notify()
    return res
  }
  upsertDepartment = (input: PelagoDepartmentUpsertRowInput) => this.mutateDepartments((store) => store.upsertDepartment(input))
  deleteDepartment = (deptId: string) => this.mutateDepartments((store) => store.deleteDepartment(deptId))
  onBotDeleted = async (botId: string, botName?: string) => {
    await this.onBotUnavailable(botId, botName ? `${botName} was deleted.` : 'Employee was deleted.').catch(() => {})
    if (await this.hasActiveStore()) {
      await this.mutateDepartments((store) => store.clearDepartmentHeadBot(botId))
      await this.standing.removeForBot(botId).catch(() => 0)
    }
  }
  listStandingPermissions = () => this.standing.list()
  upsertStandingPermission = (input: StandingPermissionUpsertInput) => this.standing.upsert(input)
  deleteStandingPermission = (id: string) => this.standing.remove(id)
  onToolServerDeleted = (serverId: string) => this.standing.removeForServer(serverId)
  recordStandingPermissionUse = (id: string, now?: number) => this.standing.recordUse(id, now)
  flushStandingPermissionUses = () => this.standing.flushUses()
  onGroupDeleted = async (groupId: string) => {
    if (await this.hasActiveStore()) { await this.mutateDepartments((store) => store.unlinkDepartmentGroup(groupId)) }
  }
  listGroupMeta = async (): Promise<PelagoGroupMetaRecord[]> =>
    (await this.hasActiveStore()) ? this.store().listGroupMeta() : []
  getGroupMeta = async (id: string): Promise<PelagoGroupMetaRecord | null> =>
    (await this.hasActiveStore()) ? this.store().getGroupMeta(id) : null
  upsertGroupMeta = (input: PelagoGroupMetaUpsertRowInput) => this.notifySaved(() => this.store().upsertGroupMeta(input))
  upsertGroupMetaWithPurposePrecondition = async (input: PelagoGroupMetaUpsertRowInput, expectedSig: string) => {
    const res = await this.store().upsertGroupMetaWithPurposePrecondition(input, expectedSig)
    if (res.ok) { this.deps.notify() }
    return res
  }
  deleteGroupMeta = async (id: string): Promise<boolean> =>
    (await this.hasActiveStore()) ? this.notifySaved(() => this.store().deleteGroupMeta(id)) : false

  dispose(): void {
    this.disposed = true
    this.standing.dispose()
    this.approvals.dispose()
    this.lifecycle.dispose()
    this.unregisterResolvers()
    this.proposalListeners.clear()
    this.departmentsByPath.clear()
    this.departmentsGenByPath.clear()
    this.stores.clear()
  }
}

export const createRuntimePelagoOrg = (
  runtime: OrcaRuntimeService, db: Pick<BotsDbWorkerClient, 'org'>, notify: () => void, readUiLanguage?: () => string | undefined
): PelagoOrgHost => withPelagoApprovalOwnerNotices(runtime, new PelagoOrgHost({ db, runtime: () => runtime, notify, readUiLanguage }))
