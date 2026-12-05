// Runtime host for Pelago Org Governance (audit, proposals) and Zero-Token Event-Driven Delegations.
import { randomUUID } from 'node:crypto'
import { access } from 'node:fs/promises'
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import type { PelagoDelegationRecord } from '../../../shared/ztc-bots/pelago-delegation-contract'
import type {
  PelagoGovernanceAuditRecord,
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
import type { PelagoAuditAppendInput, PelagoProposalCreateInput } from './pelago-org-store'

const STALL_SWEEP_INTERVAL_MS = 30_000

export class PelagoOrgHost {
  private readonly stores = new Map<string, PelagoOrgRemote>()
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

  store(): PelagoOrgRemote {
    const path = pelagoOrgStoreFile(getProfileUserDataPath())
    let store = this.stores.get(path)
    if (!store) {
      store = this.deps.db.org(path)
      this.stores.set(path, store)
    }
    return store
  }

  private async hasActiveStore(): Promise<boolean> {
    if (this.disposed) {
      return false
    }
    const path = pelagoOrgStoreFile(getProfileUserDataPath())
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

  async recordAudit(input: PelagoAuditAppendInput): Promise<PelagoGovernanceAuditRecord> {
    const saved = await this.store().appendAudit(input)
    this.deps.notify()
    return saved
  }

  async listAudits(limit = 50): Promise<PelagoGovernanceAuditRecord[]> {
    return (await this.hasActiveStore()) ? this.store().listAudits(limit) : []
  }

  async getAudit(auditId: string): Promise<PelagoGovernanceAuditRecord | null> {
    return (await this.hasActiveStore()) ? this.store().getAudit(auditId) : null
  }

  async markAuditRolledBack(auditId: string): Promise<PelagoGovernanceAuditRecord | null> {
    const saved = await this.store().markAuditRolledBack(auditId)
    this.deps.notify()
    return saved
  }

  async createProposal(input: PelagoProposalCreateInput): Promise<PelagoGovernanceProposalRecord> {
    const saved = await this.store().createProposal(input)
    this.deps.notify()
    return saved
  }

  async listProposals(
    status?: PelagoProposalStatus,
    limit = 50
  ): Promise<PelagoGovernanceProposalRecord[]> {
    return (await this.hasActiveStore()) ? this.store().listProposals(status, limit) : []
  }

  async getProposal(proposalId: string): Promise<PelagoGovernanceProposalRecord | null> {
    return (await this.hasActiveStore()) ? this.store().getProposal(proposalId) : null
  }

  async decideProposal(
    proposalId: string,
    decision: 'approved' | 'rejected',
    note?: string | null
  ): Promise<PelagoGovernanceProposalRecord | null> {
    const saved = await this.store().decideProposal(proposalId, decision, note)
    this.deps.notify()
    return saved
  }

  async revertProposalToPending(
    proposalId: string
  ): Promise<PelagoGovernanceProposalRecord | null> {
    const saved = await this.store().revertProposalToPending(proposalId)
    this.deps.notify()
    return saved
  }

  async listDelegations(
    filter: { botId?: string; batchId?: string; activeOnly?: boolean; limit?: number } = {}
  ): Promise<PelagoDelegationRecord[]> {
    return (await this.hasActiveStore()) ? this.store().listDelegations(filter) : []
  }

  dispose(): void {
    this.disposed = true
    if (this.stallTimer) {
      clearTimeout(this.stallTimer)
      this.stallTimer = null
    }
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
