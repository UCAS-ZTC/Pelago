// Zero-token deterministic event-driven supervision engine for hierarchical Bot delegations.
// Guarantees no subordinate can silently stop, crash, pause, or stall without notifying its superior.
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoDelegationNotifyPolicy,
  PelagoDelegationRecord
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { canIssuerDelegateGrant } from '../../../shared/ztc-bots/pelago-org-authority'
import {
  PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES,
  PELAGO_DEFAULT_MAX_REVISIONS,
  PELAGO_MAX_DELEGATION_DEPTH,
  type PelagoDelegationGrantScope,
  type PelagoGovernancePolicy
} from '../../../shared/ztc-bots/pelago-org-schema'
import { isOrgAncestor, resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'
import { BOT_ORCA_CLI } from '../bot-preamble'
import {
  actOnPelagoDelegation,
  escalatePelagoDelegation,
  handleUnavailableSubordinate,
  sweepStalledPelagoDelegations
} from './pelago-delegation-actions'
import { buildPelagoDirectivePrompt } from './pelago-delegation-prompts'
import {
  RECOVERABLE_DELEGATION_STATUSES,
  notifySuperiorOnDelegationSettlement
} from './pelago-delegation-wake'
import {
  handleSubordinateTurnFinished,
  type SubordinateTurnFinishedInput
} from './pelago-delegation-turn-hook'
import type { PelagoOrgRemote } from './pelago-org-ops'

export type PelagoSupervisorDeps = {
  store: () => PelagoOrgRemote
  listBots: () => readonly Bot[]
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  readPolicy: () => Promise<{ policy: PelagoGovernancePolicy; defaultTimeoutMinutes: number }>
  startSubordinateSession: (bot: Bot, prompt: string) => Promise<string>
  sendToBotSession: (bot: Bot, sessionId: string | null, prompt: string) => Promise<string | void>
  hasActiveWorkersForSession: (sessionId: string) => boolean
  emitEvent: (input: {
    type: string
    source: string
    subject?: string
    actorBotId?: string
    payload?: Record<string, unknown>
    result?: Record<string, unknown>
  }) => Promise<unknown>
  notifyChanged: () => void
  now?: () => number
}

export class PelagoDelegationSupervisor {
  private readonly opLocks = new Map<string, Promise<unknown>>()
  // Tracks sessions that explicitly called `report()` mid-turn so an instant `reject()` cannot
  // let the still-finishing original turn get auto-captured as the rework deliverable.
  private readonly reportedMidTurnSessions = new Set<string>()

  constructor(private readonly deps: PelagoSupervisorDeps) {}

  private now = () => (this.deps.now ? this.deps.now() : Date.now())

  private async withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const next = (this.opLocks.get(key) ?? Promise.resolve()).catch(() => {}).then(fn)
    this.opLocks.set(key, next)
    try {
      return await next
    } finally {
      if (this.opLocks.get(key) === next) {
        this.opLocks.delete(key)
      }
    }
  }

  /** Dispatches a top-down directive from Owner or an ancestor Bot to a subordinate in an isolated session. */
  async dispatch(input: {
    issuerBot: Bot | null
    issuerSessionId?: string | null
    toBot: string
    title: string
    body: string
    acceptanceCriteria?: string
    batchId?: string
    parentDelegationId?: string
    notifyPolicy?: PelagoDelegationNotifyPolicy
    grantScopes?: readonly PelagoDelegationGrantScope[]
    timeoutMinutes?: number
    maxRevisions?: number
  }): Promise<PelagoDelegationRecord> {
    const bots = this.deps.listBots()
    const departments = this.deps.listDepartments ? await this.deps.listDepartments() : undefined
    const target = resolveDynamicOrgBotTarget(
      bots,
      input.toBot,
      input.issuerBot?.id ?? null,
      departments
    )
    if (!target) {
      throw new Error(`Target bot not found: ${input.toBot}`)
    }
    if (target.paused) {
      throw new Error(`Cannot dispatch to paused bot "${target.name}". Unpause it first.`)
    }
    if (input.issuerBot?.id === target.id) {
      throw new Error('A bot cannot dispatch a directive to itself.')
    }
    if (input.issuerBot && !isOrgAncestor(bots, input.issuerBot.id, target.id, departments)) {
      throw new Error(
        `${input.issuerBot.name} is not a superior of ${target.name}. Use peer question (\`${BOT_ORCA_CLI} orchestration send --type question\`) or \`${BOT_ORCA_CLI} bot escalate\` instead.`
      )
    }

    const { policy, defaultTimeoutMinutes } = await this.deps.readPolicy()
    const grantScopes = [...new Set(input.grantScopes ?? [])]
    if (input.issuerBot) {
      for (const scope of grantScopes) {
        if (!canIssuerDelegateGrant(input.issuerBot, scope, policy)) {
          throw new Error(
            `${input.issuerBot.name} cannot delegate grant "${scope}" because it does not hold that authority.`
          )
        }
      }
    }

    const store = this.deps.store()
    let parent: PelagoDelegationRecord | null = null
    if (input.parentDelegationId) {
      parent = await store.getDelegation(input.parentDelegationId)
      if (!parent) {
        throw new Error(`Parent delegation not found: ${input.parentDelegationId}`)
      }
      if (!RECOVERABLE_DELEGATION_STATUSES.includes(parent.status)) {
        throw new Error(
          `Parent delegation ${parent.delegationId} is not active (${parent.status}).`
        )
      }
      if (input.issuerBot && parent.assigneeBotId !== input.issuerBot.id) {
        throw new Error(
          `Parent delegation ${parent.delegationId} is not assigned to ${input.issuerBot.name}.`
        )
      }
    } else if (input.issuerSessionId) {
      const candidate = await store.findActiveDelegationBySession(input.issuerSessionId)
      if (candidate && (!input.issuerBot || candidate.assigneeBotId === input.issuerBot.id)) {
        parent = candidate
      }
    }

    const depth = (parent?.depth ?? 0) + 1
    if (depth > PELAGO_MAX_DELEGATION_DEPTH) {
      throw new Error(`Delegation depth ${depth} exceeds maximum (${PELAGO_MAX_DELEGATION_DEPTH}).`)
    }

    const timeoutMinutes =
      input.timeoutMinutes ?? defaultTimeoutMinutes ?? PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES
    const created = await store.createDelegation(
      {
        batchId: input.batchId ?? null,
        parentDelegationId: parent?.delegationId ?? null,
        issuerBotId: input.issuerBot?.id ?? null,
        issuerSessionId: input.issuerSessionId ?? null,
        assigneeBotId: target.id,
        title: input.title,
        body: input.body,
        acceptanceCriteria: input.acceptanceCriteria ?? null,
        notifyPolicy: input.notifyPolicy ?? 'each',
        grantScopes,
        depth,
        maxRevisions: input.maxRevisions ?? PELAGO_DEFAULT_MAX_REVISIONS,
        timeoutMs: timeoutMinutes * 60_000
      },
      this.now()
    )

    let sessionId: string
    try {
      sessionId = await this.deps.startSubordinateSession(
        target,
        buildPelagoDirectivePrompt(created, input.issuerBot)
      )
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      await store.updateDelegation(
        created.delegationId,
        { status: 'failed', lastError: `Session start failed: ${msg}`, settledAt: this.now() },
        this.now()
      )
      this.deps.notifyChanged()
      throw error
    }

    const active =
      (await store.updateDelegation(
        created.delegationId,
        { assigneeSessionId: sessionId, status: 'in_progress', lastActivityAt: this.now() },
        this.now()
      )) ?? created
    if (parent) {
      await store.touchDelegationActivity(parent.delegationId, this.now())
    }
    this.deps.notifyChanged()
    await this.deps.emitEvent({
      type: 'delegation.assigned',
      source: input.issuerBot ? `bot:${input.issuerBot.id}` : 'owner',
      subject: active.delegationId,
      actorBotId: input.issuerBot?.id,
      payload: {
        delegationId: active.delegationId,
        batchId: active.batchId,
        assigneeBotId: target.id,
        assigneeName: target.name,
        title: active.title
      },
      result: { status: 'in_progress', delegationId: active.delegationId }
    })
    return active
  }

  /** Explicit subordinate completion report (`orca bot report`). */
  async report(input: {
    callerBot: Bot | null
    callerSessionId?: string
    delegationId?: string
    summary: string
    result?: Record<string, unknown>
  }): Promise<PelagoDelegationRecord> {
    const store = this.deps.store()
    const lookup = input.delegationId
      ? await store.getDelegation(input.delegationId)
      : input.callerSessionId
        ? await store.findActiveDelegationBySession(input.callerSessionId)
        : null
    if (!lookup) {
      throw new Error('No active delegation found for this report.')
    }
    return this.withKeyLock(`del:${lookup.delegationId}`, async () => {
      const record = await store.getDelegation(lookup.delegationId)
      if (!record) {
        throw new Error('No active delegation found for this report.')
      }
      if (input.callerBot && record.assigneeBotId !== input.callerBot.id) {
        throw new Error(`Delegation ${record.delegationId} is assigned to another bot.`)
      }
      const now = this.now()
      const updated = await store.updateDelegation(
        record.delegationId,
        {
          status: 'submitted',
          autoCaptured: false,
          summary: input.summary,
          resultJson: input.result ? JSON.stringify(input.result) : null,
          settledAt: now,
          lastActivityAt: now
        },
        now,
        RECOVERABLE_DELEGATION_STATUSES
      )
      if (!updated) {
        throw new Error(
          `Delegation ${record.delegationId} is already in status "${record.status}" and cannot accept a new report.`
        )
      }
      if (record.assigneeSessionId && input.callerSessionId === record.assigneeSessionId) {
        this.reportedMidTurnSessions.add(record.assigneeSessionId)
      }
      if (updated.parentDelegationId) {
        await store.touchDelegationActivity(updated.parentDelegationId, now)
      }

      this.deps.notifyChanged()
      await this.deps.emitEvent({
        type: 'delegation.reported',
        source: `bot:${record.assigneeBotId}`,
        subject: record.delegationId,
        actorBotId: record.assigneeBotId,
        payload: {
          delegationId: record.delegationId,
          batchId: record.batchId,
          issuerBotId: record.issuerBotId,
          autoCaptured: false
        },
        result: { status: 'submitted', summary: input.summary, ...input.result }
      })
      await notifySuperiorOnDelegationSettlement(this.deps, updated, now)
      return updated
    })
  }

  /**
   * Anti-Silent-Stop Runtime Hook: invoked on every `bot.turn.completed` / `bot.turn.failed`.
   * Zero LLM tokens when idle; guarantees superiors always learn about silent completion or crashes.
   */
  async onSubordinateTurnFinished(input: SubordinateTurnFinishedInput) {
    if (input.outcome === 'superseded') {
      return null
    }
    const lookup = await this.deps.store().findActiveDelegationBySession(input.sessionId)
    if (!lookup || lookup.assigneeBotId !== input.botId) {
      this.reportedMidTurnSessions.delete(input.sessionId)
      return null
    }
    return this.withKeyLock(`del:${lookup.delegationId}`, () =>
      handleSubordinateTurnFinished(this.deps, this.now(), this.reportedMidTurnSessions, input)
    )
  }

  escalate = (input: Parameters<typeof escalatePelagoDelegation>[2]) =>
    this.withKeyLock(
      input.delegationId ? `del:${input.delegationId}` : `esc:${input.callerBot.id}`,
      () => escalatePelagoDelegation(this.deps, this.now(), input)
    )
  actOnDelegation = (input: Parameters<typeof actOnPelagoDelegation>[2]) =>
    this.withKeyLock(`del:${input.delegationId}`, () =>
      actOnPelagoDelegation(this.deps, this.now(), input)
    )
  sweepStalledDelegations = (now = this.now()) =>
    this.withKeyLock('sweep:stalled', () => sweepStalledPelagoDelegations(this.deps, now))
  onSubordinateUnavailable = (botId: string, reason: string) =>
    this.withKeyLock(`unavail:${botId}`, () =>
      handleUnavailableSubordinate(this.deps, this.now(), botId, reason)
    )
}
