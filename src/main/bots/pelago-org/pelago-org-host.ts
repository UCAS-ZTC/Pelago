// Runtime host for Pelago Org Governance (audit, proposals) and Zero-Token Event-Driven Delegations.
import { access } from 'node:fs/promises'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord, PelagoGroupMetaRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { PelagoGovernanceProposalRecord, PelagoProposalStatus } from '../../../shared/ztc-bots/pelago-governance-contract'
import type { PelagoApprovalDesk } from './pelago-approval-desk'
import { withPelagoApprovalOwnerNotices } from './pelago-approval-owner-notice'
import { cancelExecutionApprovalsForBot } from './pelago-exec-approval-registry'
import type { StructuredAgentSessionRequestFailure } from '../../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botGroupRoomOfSession } from '../bot-group-runtime'
import { botOfSessionOrPersona } from '../bot-session-tabs'
import type { BotsDbWorkerClient } from '../db-worker/bots-db-worker-client'
import { buildPelagoSupervisorDeps } from './pelago-delegation-session-cancel'
import { closeOrphanedExecutionRequests, createRuntimeApprovalDesk } from './pelago-approval-desk-runtime'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import { bindPelagoGroupContextResolver, resolveSafeGroupFolderPath } from './pelago-group-context-registry'
import { pelagoOrgStoreFile, type PelagoOrgRemote } from './pelago-org-ops'
import type { PelagoDepartmentUpsertRowInput, PelagoGroupMetaUpsertRowInput } from './pelago-department-queries'
import type { PelagoAuditAppendInput, PelagoProposalCreateInput } from './pelago-org-store'
import type { ProposalDecision, ProposalDecisionExtra } from './pelago-proposal-queries'
import type { StandingPermissionUpsertInput } from './pelago-standing-permission-queries'
import {
  createPelagoStandingHostOps,
  type PelagoStandingHostOps
} from './pelago-standing-permission-use-buffer'

const STALL_SWEEP_INTERVAL_MS = 30_000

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
  private disposed = false
  private stallTimer: ReturnType<typeof setTimeout> | null = null
  private readonly unregisterGroupContext: () => void
  readonly supervisor: PelagoDelegationSupervisor
  readonly approvals: PelagoApprovalDesk

  constructor(
    private readonly deps: {
      db: Pick<BotsDbWorkerClient, 'org'>; runtime: () => OrcaRuntimeService; notify: () => void; readUiLanguage?: () => string | undefined
    }
  ) {
    this.standing = createPelagoStandingHostOps({
      hasActiveStore: () => this.hasActiveStore(), store: () => this.store(),
      notifySaved: (op) => this.notifySaved(op), notifySettingsChanged: () => this.deps.runtime().notifyBotsChanged?.({ kinds: ['settings'] })
    })
    this.supervisor = new PelagoDelegationSupervisor(buildPelagoSupervisorDeps({
      store: () => this.store(), listDepartments: () => this.listDepartments(),
      runtime: deps.runtime, notify: deps.notify, readUiLanguage: deps.readUiLanguage
    }))
    this.approvals = createRuntimeApprovalDesk({
      store: () => this.store(), listDepartments: () => this.listDepartments(),
      runtime: deps.runtime, changed: deps.notify, askOwner: (proposal, silent) => this.askOwner(proposal, silent)
    })
    this.unregisterGroupContext = bindPelagoGroupContextResolver({
      isDisposed: () => this.disposed, findRoom: (sessionId) => botGroupRoomOfSession(this.deps.runtime(), sessionId),
      resolveGroupFolderPath: (group) => resolveSafeGroupFolderPath(this.deps.runtime().listFolderWorkspaces, group),
      getGroupMeta: (groupId) => this.getGroupMeta(groupId)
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

  private async hasActiveStore(
    path: string = pelagoOrgStoreFile(getProfileUserDataPath())
  ): Promise<boolean> {
    if (this.disposed) {
      return false
    }
    if (this.stores.has(path)) {
      return true
    }
    try {
      await access(path)
      return true
    } catch {
      return false
    }
  }

  /** Startup reconciliation: close orphaned exec proposals, grant post-restart grace, and arm watchdog if sweepable tasks exist. */
  async reconcileOnStartup(): Promise<void> {
    if (this.disposed || !(await this.hasActiveStore())) {
      return
    }
    await this.listDepartments().catch(() => [])
    await closeOrphanedExecutionRequests(this.store(), (closed) => this.notifyProposalDecided(closed))
    await this.approvals.resume().catch((error: unknown) => console.warn('[pelago-org] manager requests not resumed', error))
    const hasSweepable = await this.store().applyStartupGrace().catch(() => false)
    if (hasSweepable && !this.disposed) {
      this.armStallWatchdog()
    }
  }

  armStallWatchdog(): void {
    if (this.disposed || this.stallTimer) {
      return
    }
    this.stallTimer = setTimeout(() => {
      this.stallTimer = null
      void this.sweepStalledIfActive()
    }, STALL_SWEEP_INTERVAL_MS)
    this.stallTimer.unref?.()
  }

  private async sweepStalledIfActive(): Promise<void> {
    if (this.disposed || !(await this.hasActiveStore())) {
      return
    }
    await this.supervisor.sweepStalledDelegations().catch((error: unknown) => {
      console.warn('[pelago-org] stall watchdog sweep failed', error)
    })
    // Self-stop strictly when zero sweepable (in-flight) delegations remain — true zero-overhead when idle.
    const hasSweepable = await this.store()
      .hasSweepableDelegations()
      .catch(() => false)
    if (hasSweepable && !this.disposed) {
      this.armStallWatchdog()
    }
  }

  async findActiveDelegationForSession(sessionId: string): Promise<PelagoDelegationRecord | null> {
    if (!(await this.hasActiveStore())) {
      return null
    }
    return this.store().findActiveDelegationBySession(sessionId)
  }

  async findDelegationsForArtifact(artifactId: string, sessionId?: string | null): Promise<PelagoDelegationRecord[]> {
    return (await this.hasActiveStore()) ? this.store().findDelegationsForArtifact(artifactId, sessionId) : []
  }

  async onBotTurnFinished(input: {
    botId: string; sessionId: string; outcome: string; assistantText?: string; structuredResult?: Record<string, unknown> | null
  }): Promise<void> {
    if (!(await this.hasActiveStore())) { return }
    await this.supervisor.onSubordinateTurnFinished(input).catch((error: unknown) => {
      console.warn('[pelago-org] subordinate turn supervision failed', error)
    })
  }

  async onBotRequestFailed(failure: StructuredAgentSessionRequestFailure): Promise<void> {
    if (!(await this.hasActiveStore())) { return }
    const bot = botOfSessionOrPersona(this.deps.runtime().bots, failure.sessionId)
    if (!bot) { return }
    await this.onBotTurnFinished({
      botId: bot.id, sessionId: failure.sessionId, outcome: failure.outcome,
      assistantText: failure.death?.reason ?? `Agent ${failure.agent} ${failure.outcome}.`
    })
  }

  async onBotUnavailable(botId: string, reason: string): Promise<void> {
    cancelExecutionApprovalsForBot(botId, `Employee unavailable (${reason}) before approval.`)
    this.deps.runtime().pelagoPrCi?.untrackForBot(botId)
    if (!(await this.hasActiveStore())) { return }
    await this.approvals.managerUnavailable(botId).catch(() => undefined)
    await this.supervisor.onSubordinateUnavailable(botId, reason).catch((error: unknown) => {
      console.warn('[pelago-org] subordinate unavailable hook failed', error)
    })
  }

  private async notifySaved<T>(op: () => Promise<T>): Promise<T> {
    const saved = await op()
    this.deps.notify()
    return saved
  }
  recordAudit = (input: PelagoAuditAppendInput) => this.notifySaved(() => this.store().appendAudit(input))
  listAudits = async (limit = 50) => ((await this.hasActiveStore()) ? this.store().listAudits(limit) : [])
  listFileAuditsBy = async (botId: string, limit = 50) => ((await this.hasActiveStore()) ? this.store().listFileAuditsBy(botId, limit) : [])
  getAudit = async (id: string) => ((await this.hasActiveStore()) ? this.store().getAudit(id) : null)
  markAuditRolledBack = (id: string) => this.notifySaved(() => this.store().markAuditRolledBack(id))
  onProposalEvent(listener: (event: PelagoProposalLifecycleEvent) => void): () => void {
    this.proposalListeners.add(listener)
    return () => this.proposalListeners.delete(listener)
  }
  private emitProposalEvent(event: PelagoProposalLifecycleEvent): void {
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
    if (saved.approverBotId) { void this.approvals.ask(saved, { silent }) } else { this.askOwner(saved, silent) }
    return saved
  }
  /** What waits for the owner; requests a manager is asked about are not among them. */
  listOwnerProposals = async (limit = 50) => (await this.hasActiveStore()) ? this.store().listOwnerProposals(limit) : []
  listManagerProposals = async () => (await this.hasActiveStore()) ? this.store().listManagerProposals() : []
  listProposals = async (status?: PelagoProposalStatus, limit = 50) =>
    (await this.hasActiveStore()) ? this.store().listProposals(status, limit) : []
  listMemoryProposals = async (since: number) => (await this.hasActiveStore()) ? this.store().listMemoryProposals(since) : []
  listPendingPipelineProposals = async () =>
    (await this.hasActiveStore()) ? this.store().listPendingPipelineProposals() : []
  getProposal = async (id: string) => ((await this.hasActiveStore()) ? this.store().getProposal(id) : null)
  notifyProposalDecided(proposal: PelagoGovernanceProposalRecord): void {
    this.approvals.settled(proposal.proposalId)
    this.emitProposalEvent({ kind: 'decided', proposal })
  }
  decideProposal = async (
    id: string, decision: ProposalDecision, note?: string | null, options?: { silent?: boolean; extra?: ProposalDecisionExtra }
  ) => {
    const saved = await this.notifySaved(() => this.store().decideProposal(id, decision, note, undefined, options?.extra))
    if (saved && !options?.silent) { this.notifyProposalDecided(saved) }
    return saved
  }
  decideProposalWithScreenAskId = async (
    id: string, decision: ProposalDecision, note?: string | null, expectedScreenAskId?: string,
    options?: { silent?: boolean; extra?: ProposalDecisionExtra }
  ) => {
    const res = await this.store().decideProposalWithScreenAskId(id, decision, note, expectedScreenAskId, undefined, options?.extra)
    if (res.ok) {
      this.deps.notify()
      if (!options?.silent) { this.notifyProposalDecided(res.proposal) }
    }
    return res
  }
  revertProposalToPending = (id: string, before?: ProposalDecisionExtra) =>
    this.notifySaved(() => this.store().revertProposalToPending(id, before))
  listDelegations = async (
    filter: { botId?: string; batchId?: string; activeOnly?: boolean; limit?: number } = {}
  ) => ((await this.hasActiveStore()) ? this.store().listDelegations(filter) : [])
  listDepartmentsCached(): readonly PelagoDepartmentRecord[] {
    return this.departmentsByPath.get(pelagoOrgStoreFile(getProfileUserDataPath())) ?? []
  }
  async listDepartments(): Promise<PelagoDepartmentRecord[]> {
    const path = pelagoOrgStoreFile(getProfileUserDataPath())
    const gen = (this.departmentsGenByPath.get(path) ?? 0) + 1
    this.departmentsGenByPath.set(path, gen)
    const rows = (await this.hasActiveStore(path)) ? await this.storeAt(path).listDepartments() : []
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
    if (rows && !this.disposed && this.departmentsGenByPath.get(path) === gen) { this.departmentsByPath.set(path, rows) }
    void import('../../pelago-direct/pelago-direct-mcp-registry').then((m) => m.invalidatePelagoDirectMcpForVaultBindings()).catch(() => undefined)
    this.deps.notify()
    return res
  }
  upsertDepartment = (input: PelagoDepartmentUpsertRowInput) => this.mutateDepartments((store) => store.upsertDepartment(input))
  deleteDepartment = (deptId: string) => this.mutateDepartments((store) => store.deleteDepartment(deptId))
  onBotDeleted = async (botId: string, botName?: string) => {
    if (botName) { await this.onBotUnavailable(botId, `${botName} was deleted.`).catch(() => {}) }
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
  upsertGroupMeta = (input: PelagoGroupMetaUpsertRowInput) =>
    this.notifySaved(() => this.store().upsertGroupMeta(input))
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
    this.unregisterGroupContext()
    if (this.stallTimer) { clearTimeout(this.stallTimer); this.stallTimer = null }
    this.proposalListeners.clear()
    this.departmentsByPath.clear()
    this.departmentsGenByPath.clear()
    this.stores.clear()
  }
}

export const createRuntimePelagoOrg = (
  runtime: OrcaRuntimeService, db: Pick<BotsDbWorkerClient, 'org'>, notify: () => void, readUiLanguage?: () => string | undefined
): PelagoOrgHost => withPelagoApprovalOwnerNotices(runtime, new PelagoOrgHost({ db, runtime: () => runtime, notify, readUiLanguage }))
