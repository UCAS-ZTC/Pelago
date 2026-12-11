// Runtime host for Pelago Org Governance (audit, proposals) and Zero-Token Event-Driven Delegations.
import { randomUUID } from 'node:crypto'
import { access } from 'node:fs/promises'
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoDepartmentRecord,
  PelagoGroupMetaRecord
} from '../../../shared/ztc-bots/pelago-department-schema'
import type {
  PelagoGovernanceProposalRecord,
  PelagoProposalStatus
} from '../../../shared/ztc-bots/pelago-governance-contract'
import type { StructuredAgentSessionRequestFailure } from '../../native-chat/agent-session-wire/observations/structured-agent-session-request-failures'
import { getProfileUserDataPath } from '../../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotChats, startBotSession } from '../bot-chat-session'
import { botGroupRoomOfSession } from '../bot-group-runtime'
import { botOfSession } from '../bot-session-tabs'
import type { BotsDbWorkerClient } from '../db-worker/bots-db-worker-client'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import { PelagoDelegationSupervisor } from './pelago-delegation-supervisor'
import { enrichPelagoEventActor } from './pelago-event-hooks'
import { pelagoOrgStoreFile, type PelagoOrgRemote } from './pelago-org-ops'
import type {
  PelagoDepartmentUpsertRowInput,
  PelagoGroupMetaUpsertRowInput
} from './pelago-department-queries'
import type { PelagoAuditAppendInput, PelagoProposalCreateInput } from './pelago-org-store'

const STALL_SWEEP_INTERVAL_MS = 30_000

export type PelagoProposalLifecycleEvent =
  | { kind: 'created'; proposal: PelagoGovernanceProposalRecord }
  | { kind: 'decided'; proposal: PelagoGovernanceProposalRecord }

export class PelagoOrgHost {
  private readonly stores = new Map<string, PelagoOrgRemote>()
  private readonly departmentsByPath = new Map<string, PelagoDepartmentRecord[]>()
  private readonly departmentsGenByPath = new Map<string, number>()
  private readonly proposalListeners = new Set<(event: PelagoProposalLifecycleEvent) => void>()
  private disposed = false
  private stallTimer: ReturnType<typeof setTimeout> | null = null
  readonly supervisor: PelagoDelegationSupervisor

  constructor(
    private readonly deps: {
      db: Pick<BotsDbWorkerClient, 'org'>
      runtime: () => OrcaRuntimeService
      notify: () => void
    }
  ) {
    this.supervisor = new PelagoDelegationSupervisor({
      store: () => this.store(),
      listBots: () => deps.runtime().bots.list(),
      listDepartments: () => this.listDepartments(),
      readPolicy: async () => {
        const defaults = await readZtcSharedDefaults()
        return {
          policy: defaults.governancePolicy,
          defaultTimeoutMinutes: defaults.defaultDelegationTimeoutMinutes
        }
      },
      startSubordinateSession: async (bot: Bot, prompt: string) =>
        startBotSession(deps.runtime(), bot, {
          // Owner provenance was already verified at dispatch time; record it so scoped grants work cleanly.
          actsFor: { actsFor: [...OWNER_ACTS_FOR] },
          message: { text: prompt, clientMessageId: `pelago-del-${randomUUID()}` }
        }),
      sendToBotSession: async (bot: Bot, sessionId: string | null, prompt: string) => {
        const runtime = deps.runtime()
        const chats = runtimeBotChats(runtime)
        // Deliver directly to the bound session unless it is a group room (which rejects person-origin injects).
        if (sessionId && !botGroupRoomOfSession(runtime, sessionId)) {
          try {
            const delivered = await chats.sendToSession(bot.id, sessionId, prompt)
            const accepted =
              delivered.outcome.kind === 'sent' &&
              delivered.outcome.submission?.dispatchState !== 'rejected'
            if (accepted) {
              return delivered.sessionId
            }
          } catch {
            // Fall back to Home Chat if original session was closed or unavailable.
          }
        }
        const fallback = await chats.sendToChat(bot.id, prompt, undefined)
        return fallback.sessionId
      },
      hasActiveWorkersForSession: (sessionId: string) => {
        try {
          if (deps.runtime().pelagoPipelines.hasActivePipelinesForSession(sessionId)) {
            return true
          }
          const db = deps.runtime().getExistingOrchestrationDb?.()
          if (!db) {
            return false
          }
          return (
            db.listDispatchesCreatedByAny({ orcaSessionIds: [sessionId], paneKeys: [] }, 0).length >
            0
          )
        } catch {
          return false
        }
      },
      emitEvent: (ev) =>
        deps.runtime().ztcEvents.engine.emit(enrichPelagoEventActor(deps.runtime(), ev)),
      notifyChanged: deps.notify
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

  /** Startup reconciliation: grant a post-restart grace window and arm watchdog only if sweepable tasks exist. */
  async reconcileOnStartup(): Promise<void> {
    if (this.disposed || !(await this.hasActiveStore())) {
      return
    }
    await this.listDepartments().catch(() => [])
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

  async onBotTurnFinished(input: {
    botId: string
    sessionId: string
    outcome: string
    assistantText?: string
    structuredResult?: Record<string, unknown> | null
  }): Promise<void> {
    if (!(await this.hasActiveStore())) {
      return
    }
    await this.supervisor.onSubordinateTurnFinished(input).catch((error: unknown) => {
      console.warn('[pelago-org] subordinate turn supervision failed', error)
    })
  }

  async onBotRequestFailed(failure: StructuredAgentSessionRequestFailure): Promise<void> {
    if (!(await this.hasActiveStore())) {
      return
    }
    const bot = botOfSession(this.deps.runtime().bots, failure.sessionId)
    if (!bot) {
      return
    }
    await this.onBotTurnFinished({
      botId: bot.id,
      sessionId: failure.sessionId,
      outcome: failure.outcome,
      assistantText: failure.death?.reason ?? `Agent ${failure.agent} ${failure.outcome}.`
    })
  }

  async onBotUnavailable(botId: string, reason: string): Promise<void> {
    if (!(await this.hasActiveStore())) {
      return
    }
    await this.supervisor.onSubordinateUnavailable(botId, reason).catch((error: unknown) => {
      console.warn('[pelago-org] subordinate unavailable hook failed', error)
    })
  }

  private async notifySaved<T>(op: () => Promise<T>): Promise<T> {
    const saved = await op()
    this.deps.notify()
    return saved
  }
  recordAudit = (input: PelagoAuditAppendInput) =>
    this.notifySaved(() => this.store().appendAudit(input))
  listAudits = async (limit = 50) =>
    (await this.hasActiveStore()) ? this.store().listAudits(limit) : []
  getAudit = async (id: string) =>
    (await this.hasActiveStore()) ? this.store().getAudit(id) : null
  markAuditRolledBack = (id: string) => this.notifySaved(() => this.store().markAuditRolledBack(id))
  onProposalEvent(listener: (event: PelagoProposalLifecycleEvent) => void): () => void {
    this.proposalListeners.add(listener)
    return () => this.proposalListeners.delete(listener)
  }
  private emitProposalEvent(event: PelagoProposalLifecycleEvent): void {
    for (const listener of this.proposalListeners) {
      try {
        listener(event)
      } catch (err) {
        console.warn('[pelago-org] proposal listener threw', err)
      }
    }
  }
  createProposal = async (input: PelagoProposalCreateInput) => {
    const saved = await this.notifySaved(() => this.store().createProposal(input))
    this.emitProposalEvent({ kind: 'created', proposal: saved })
    return saved
  }
  listProposals = async (status?: PelagoProposalStatus, limit = 50) =>
    (await this.hasActiveStore()) ? this.store().listProposals(status, limit) : []
  getProposal = async (id: string) =>
    (await this.hasActiveStore()) ? this.store().getProposal(id) : null
  notifyProposalDecided(proposal: PelagoGovernanceProposalRecord): void {
    this.emitProposalEvent({ kind: 'decided', proposal })
  }
  decideProposal = async (
    id: string,
    decision: 'approved' | 'rejected',
    note?: string | null,
    options?: { silent?: boolean }
  ) => {
    const saved = await this.notifySaved(() => this.store().decideProposal(id, decision, note))
    if (saved && !options?.silent) {
      this.emitProposalEvent({ kind: 'decided', proposal: saved })
    }
    return saved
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
    this.deps.notify()
    return res
  }
  upsertDepartment = (input: PelagoDepartmentUpsertRowInput) =>
    this.mutateDepartments((store) => store.upsertDepartment(input))
  deleteDepartment = (deptId: string) =>
    this.mutateDepartments((store) => store.deleteDepartment(deptId))
  onBotDeleted = async (botId: string, botName?: string) => {
    if (botName) {
      await this.onBotUnavailable(botId, `${botName} was deleted.`).catch(() => {})
    }
    if (await this.hasActiveStore()) {
      await this.mutateDepartments((store) => store.clearDepartmentHeadBot(botId))
    }
  }
  onGroupDeleted = async (groupId: string) => {
    if (await this.hasActiveStore()) {
      await this.mutateDepartments((store) => store.unlinkDepartmentGroup(groupId))
    }
  }
  listGroupMeta = async (): Promise<PelagoGroupMetaRecord[]> =>
    (await this.hasActiveStore()) ? this.store().listGroupMeta() : []
  getGroupMeta = async (id: string): Promise<PelagoGroupMetaRecord | null> =>
    (await this.hasActiveStore()) ? this.store().getGroupMeta(id) : null
  upsertGroupMeta = (input: PelagoGroupMetaUpsertRowInput) =>
    this.notifySaved(() => this.store().upsertGroupMeta(input))
  deleteGroupMeta = async (id: string): Promise<boolean> =>
    (await this.hasActiveStore()) ? this.notifySaved(() => this.store().deleteGroupMeta(id)) : false

  dispose(): void {
    this.disposed = true
    if (this.stallTimer) {
      clearTimeout(this.stallTimer)
      this.stallTimer = null
    }
    this.proposalListeners.clear()
    this.departmentsByPath.clear()
    this.departmentsGenByPath.clear()
    this.stores.clear()
  }
}

export function createRuntimePelagoOrg(
  runtime: OrcaRuntimeService,
  db: Pick<BotsDbWorkerClient, 'org'>,
  notify: () => void
): PelagoOrgHost {
  return new PelagoOrgHost({
    db,
    runtime: () => runtime,
    notify
  })
}
