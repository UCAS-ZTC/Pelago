// Runtime host for Pelago Org Governance (audit, proposals) and Zero-Token Event-Driven Delegations.
import { access } from 'node:fs/promises'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord, PelagoGroupMetaRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { isPelagoExecutionGovernanceAction, type PelagoGovernanceProposalRecord, type PelagoProposalStatus } from '../../../shared/ztc-bots/pelago-governance-contract'
import { withPelagoApprovalOwnerNotices } from './pelago-approval-owner-notice'
import { cancelExecutionApprovalsForBot } from './pelago-exec-approval-registry'
import type { StructuredAgentSessionRequestFailure } from '../../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botGroupRoomOfSession } from '../bot-group-runtime'
import { botOfSessionOrPersona } from '../bot-session-tabs'
import type { BotsDbWorkerClient } from '../db-worker/bots-db-worker-client'
import { buildPelagoSupervisorDeps } from './pelago-delegation-session-cancel'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import { bindPelagoGroupContextResolver, resolveSafeGroupFolderPath } from './pelago-group-context-registry'
import { pelagoOrgStoreFile, type PelagoOrgRemote } from './pelago-org-ops'
import type { PelagoDepartmentUpsertRowInput, PelagoGroupMetaUpsertRowInput } from './pelago-department-queries'
import type { PelagoAuditAppendInput, PelagoProposalCreateInput } from './pelago-org-store'

const STALL_SWEEP_INTERVAL_MS = 30_000

export type PelagoProposalLifecycleEvent =
  | { kind: 'created'; proposal: PelagoGovernanceProposalRecord; silentImPush?: boolean }
  | { kind: 'decided'; proposal: PelagoGovernanceProposalRecord }

export class PelagoOrgHost {
  private readonly stores = new Map<string, PelagoOrgRemote>()
  private readonly departmentsByPath = new Map<string, PelagoDepartmentRecord[]>()
  private readonly departmentsGenByPath = new Map<string, number>()
  private readonly proposalListeners = new Set<(event: PelagoProposalLifecycleEvent) => void>()
  private disposed = false
  private stallTimer: ReturnType<typeof setTimeout> | null = null
  private readonly unregisterGroupContext: () => void
  readonly supervisor: PelagoDelegationSupervisor

  constructor(
    private readonly deps: {
      db: Pick<BotsDbWorkerClient, 'org'>
      runtime: () => OrcaRuntimeService
      notify: () => void
      readUiLanguage?: () => string | undefined
    }
  ) {
    this.supervisor = new PelagoDelegationSupervisor(
      buildPelagoSupervisorDeps({
        store: () => this.store(),
        listDepartments: () => this.listDepartments(),
        runtime: deps.runtime,
        notify: deps.notify,
        readUiLanguage: deps.readUiLanguage
      })
    )
    this.unregisterGroupContext = bindPelagoGroupContextResolver({
      isDisposed: () => this.disposed,
      findRoom: (sessionId) => botGroupRoomOfSession(this.deps.runtime(), sessionId),
      resolveGroupFolderPath: (group) =>
        resolveSafeGroupFolderPath(this.deps.runtime().listFolderWorkspaces, group),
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
    // In-memory execution approval waiters do not survive process restart; close orphaned pending `exec.*` proposals cleanly.
    const pending = await this.store()
      .listProposals('pending', 200)
      .catch(() => [] as PelagoGovernanceProposalRecord[])
    for (const prop of pending) {
      if (!isPelagoExecutionGovernanceAction(prop.action)) {
        continue
      }
      const closed = await this.store()
        .decideProposal(
          prop.proposalId,
          'rejected',
          'Session ended or app restarted before approval.'
        )
        .catch(() => null)
      if (closed) {
        this.notifyProposalDecided(closed)
      }
    }
    const hasSweepable = await this.store()
      .applyStartupGrace()
      .catch(() => false)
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
  createProposal = async (input: PelagoProposalCreateInput, options?: { silentImPush?: boolean }) => {
    const saved = await this.notifySaved(() => this.store().createProposal(input))
    this.emitProposalEvent({
      kind: 'created',
      proposal: saved,
      ...(options?.silentImPush ? { silentImPush: true } : {})
    })
    return saved
  }
  listProposals = async (status?: PelagoProposalStatus, limit = 50) =>
    (await this.hasActiveStore()) ? this.store().listProposals(status, limit) : []
  listPendingPipelineProposals = async () =>
    (await this.hasActiveStore()) ? this.store().listPendingPipelineProposals() : []
  getProposal = async (id: string) => ((await this.hasActiveStore()) ? this.store().getProposal(id) : null)
  notifyProposalDecided(proposal: PelagoGovernanceProposalRecord): void {
    this.emitProposalEvent({ kind: 'decided', proposal })
  }
  decideProposal = async (
    id: string, decision: 'approved' | 'rejected', note?: string | null, options?: { silent?: boolean }
  ) => {
    const saved = await this.notifySaved(() => this.store().decideProposal(id, decision, note))
    if (saved && !options?.silent) {
      this.emitProposalEvent({ kind: 'decided', proposal: saved })
    }
    return saved
  }
  decideProposalWithScreenAskId = async (
    id: string, decision: 'approved' | 'rejected', note?: string | null, expectedScreenAskId?: string, options?: { silent?: boolean }
  ) => {
    const res = await this.store().decideProposalWithScreenAskId(id, decision, note, expectedScreenAskId)
    if (res.ok) {
      this.deps.notify()
      if (!options?.silent) { this.emitProposalEvent({ kind: 'decided', proposal: res.proposal }) }
    }
    return res
  }
  revertProposalToPending = (id: string) =>
    this.notifySaved(() => this.store().revertProposalToPending(id))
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
    if (rows && !this.disposed && this.departmentsGenByPath.get(path) === gen) {
      this.departmentsByPath.set(path, rows)
    }
    void import('../../pelago-direct/pelago-direct-mcp-registry')
      .then(({ invalidatePelagoDirectMcpForVaultBindings }) =>
        invalidatePelagoDirectMcpForVaultBindings()
      )
      .catch(() => undefined)
    this.deps.notify()
    return res
  }
  upsertDepartment = (input: PelagoDepartmentUpsertRowInput) => this.mutateDepartments((store) => store.upsertDepartment(input))
  deleteDepartment = (deptId: string) => this.mutateDepartments((store) => store.deleteDepartment(deptId))
  onBotDeleted = async (botId: string, botName?: string) => {
    if (botName) { await this.onBotUnavailable(botId, `${botName} was deleted.`).catch(() => {}) }
    if (await this.hasActiveStore()) { await this.mutateDepartments((store) => store.clearDepartmentHeadBot(botId)) }
  }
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
