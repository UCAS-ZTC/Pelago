// Zero-token deterministic event-driven supervision engine for hierarchical Bot delegations.
// Guarantees no subordinate can silently stop, crash, pause, or stall without notifying its superior.
import type { Bot } from '../../../shared/bot-types'
import type {
  PelagoDelegationNotifyPolicy,
  PelagoDelegationRecord
} from '../../../shared/ztc-bots/pelago-delegation-contract'
import type { PelagoCodeDeliverySummary } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import {
  canIssuerDelegateGrant,
  effectiveBotAuthority
} from '../../../shared/ztc-bots/pelago-org-authority'
import {
  PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES,
  PELAGO_DEFAULT_MAX_REVISIONS,
  PELAGO_MAX_DELEGATION_DEPTH,
  type PelagoDelegationGrantScope,
  type PelagoGovernancePolicy
} from '../../../shared/ztc-bots/pelago-org-schema'
import { isOrgAncestor, resolveDynamicOrgBotTarget } from '../../../shared/ztc-bots/pelago-org-tree'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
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
  abortBatchSiblingsOnFailFast,
  notifyBatchBarrierIfComplete
} from './pelago-delegation-wake'
import {
  handleSubordinateTurnFinished,
  reportPelagoDelegationLocked,
  type SubordinateTurnFinishedInput
} from './pelago-delegation-turn-hook'
import type {
  PelagoModelSpecialty,
  PelagoRoutableTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { PelagoPolicyRouteBlockedError } from '../pelago-model-routing/pelago-auto-routing'
import type { DelegationSessionRouteBinding } from './pelago-delegation-routing'
import type { PelagoOrgRemote } from './pelago-org-ops'

export type PelagoSupervisorDeps = {
  store: () => PelagoOrgRemote
  listBots: () => readonly Bot[]
  listDepartments?: () => Promise<readonly PelagoDepartmentRecord[]>
  readPolicy: () => Promise<{ policy: PelagoGovernancePolicy; defaultTimeoutMinutes: number }>
  startSubordinateSession: (
    bot: Bot,
    prompt: string,
    route?: DelegationSessionRouteBinding | null
  ) => Promise<string>
  resolveDelegationRoute?: (
    target: Bot,
    input: {
      taskKind?: 'delegation_code' | 'delegation_general'
      tier?: PelagoRoutableTier
      specialty?: PelagoModelSpecialty
      title: string
      body: string
    }
  ) => Promise<DelegationSessionRouteBinding | null>
  resolveDelegationEscalation?: (
    target: Bot,
    record: PelagoDelegationRecord,
    errorText: string
  ) => Promise<DelegationSessionRouteBinding | null>
  sendToBotSession: (
    bot: Bot,
    sessionId: string | null,
    prompt: string,
    routing?: { taskKind?: 'report_upward' | 'delegation_code' | 'delegation_general'; tier?: PelagoRoutableTier }
  ) => Promise<string | void>
  cancelSessionTurn?: (sessionId: string, delegationId?: string) => Promise<void>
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
  botsRoot?: string | null
  collectVaultSecrets?: () => Promise<readonly string[]>
  collectCodeDelivery?: (
    sessionId: string,
    vaultSecrets: readonly string[],
    options?: { sinceAt?: number }
  ) => Promise<PelagoCodeDeliverySummary | null>
  syncDelegationBriefingCard?: (delegation: PelagoDelegationRecord) => Promise<void>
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
    expectedCount?: number
    parentDelegationId?: string
    notifyPolicy?: PelagoDelegationNotifyPolicy
    grantScopes?: readonly PelagoDelegationGrantScope[]
    timeoutMinutes?: number
    maxRevisions?: number
    tier?: PelagoRoutableTier
    specialty?: PelagoModelSpecialty
    taskKind?: 'delegation_code' | 'delegation_general'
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
    if (input.issuerBot && !effectiveBotAuthority(input.issuerBot, policy).manageSubordinates) {
      throw new Error(`${input.issuerBot.name} is not authorized to dispatch subordinate directives.`)
    }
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
    const notifyPolicy = input.notifyPolicy ?? 'each'
    if (notifyPolicy !== 'each' && !input.batchId?.trim()) {
      throw new Error(`batchId is required when notifyPolicy is "${notifyPolicy}".`)
    }
    const expectedCount =
      typeof input.expectedCount === 'number' &&
      Number.isInteger(input.expectedCount) &&
      input.expectedCount > 0
        ? input.expectedCount
        : null
    const timeoutMinutes =
      input.timeoutMinutes ?? defaultTimeoutMinutes ?? PELAGO_DEFAULT_DELEGATION_TIMEOUT_MINUTES
    let route: DelegationSessionRouteBinding | null = null
    if (this.deps.resolveDelegationRoute) {
      try {
        route = await this.deps.resolveDelegationRoute(target, {
          taskKind: input.taskKind,
          tier: input.tier,
          specialty: input.specialty,
          title: input.title,
          body: input.body
        })
      } catch (err) {
        if (err instanceof PelagoPolicyRouteBlockedError) {
          throw err
        }
        route = null
      }
    }
    const created = await store.createDelegation(
      {
        batchId: input.batchId?.trim() || null,
        expectedCount,
        parentDelegationId: parent?.delegationId ?? null,
        issuerBotId: input.issuerBot?.id ?? null,
        issuerSessionId: input.issuerSessionId ?? null,
        assigneeBotId: target.id,
        title: input.title,
        body: input.body,
        acceptanceCriteria: input.acceptanceCriteria ?? null,
        notifyPolicy,
        grantScopes,
        depth,
        maxRevisions: input.maxRevisions ?? PELAGO_DEFAULT_MAX_REVISIONS,
        timeoutMs: timeoutMinutes * 60_000,
        routingJson: route?.meta ? JSON.stringify(route.meta) : null
      },
      this.now()
    )

    let sessionId: string
    try {
      const effectiveAgent = route?.bot.agent ?? target.agent
      sessionId = await this.deps.startSubordinateSession(
        target,
        buildPelagoDirectivePrompt(created, input.issuerBot, {
          useNativeCollabTools: effectiveAgent === 'pelago-direct'
        }),
        route
      )
    } catch (error) {
      const vaultSecrets = this.deps.collectVaultSecrets
        ? await this.deps.collectVaultSecrets().catch(() => [])
        : []
      const msg = scrubDirectToolText(
        error instanceof Error ? error.message : String(error),
        vaultSecrets
      )
      const failNow = this.now()
      const failed = await store.updateDelegation(
        created.delegationId,
        { status: 'failed', lastError: `Session start failed: ${msg}`, settledAt: failNow },
        failNow
      )
      this.deps.notifyChanged()
      if (failed) {
        await this.deps.syncDelegationBriefingCard?.(failed).catch(() => undefined)
        await abortBatchSiblingsOnFailFast(
          this.deps,
          failed,
          `Session start failed: ${msg}`,
          failNow
        )
        await notifyBatchBarrierIfComplete(this.deps, failed, failNow)
      }
      throw error
    }

    const now = this.now()
    const active = await store.updateDelegation(
      created.delegationId,
      { assigneeSessionId: sessionId, status: 'in_progress', lastActivityAt: now },
      now,
      ['assigned']
    )
    if (!active) {
      await this.deps.cancelSessionTurn?.(sessionId).catch(() => undefined)
      return (await store.getDelegation(created.delegationId)) ?? created
    }
    if (parent) { await store.touchDelegationActivity(parent.delegationId, now) }
    this.deps.notifyChanged()
    await this.deps.syncDelegationBriefingCard?.(active).catch(() => undefined)
    await this.deps.emitEvent({
      type: 'delegation.assigned',
      source: input.issuerBot ? `bot:${input.issuerBot.id}` : 'owner',
      subject: active.delegationId,
      actorBotId: input.issuerBot?.id,
      payload: { delegationId: active.delegationId, batchId: active.batchId, assigneeBotId: target.id, assigneeName: target.name, title: active.title },
      result: { status: 'in_progress', delegationId: active.delegationId }
    })
    return active
  }

  /** Explicit subordinate completion report (`orca bot report`). */
  async report(input: { callerBot: Bot | null; callerSessionId?: string; delegationId?: string; summary: string; result?: Record<string, unknown> }): Promise<PelagoDelegationRecord> {
    const store = this.deps.store()
    const lookup = input.delegationId
      ? await store.getDelegation(input.delegationId)
      : input.callerSessionId ? await store.findActiveDelegationBySession(input.callerSessionId) : null
    if (!lookup) { throw new Error('No active delegation found for this report.') }
    return this.withKeyLock(`del:${lookup.delegationId}`, () =>
      reportPelagoDelegationLocked(this.deps, this.now(), this.reportedMidTurnSessions, lookup.delegationId, input)
    )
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
    this.withKeyLock('sweep:stalled', () =>
      sweepStalledPelagoDelegations(this.deps, now, (delegationId, fn) =>
        this.withKeyLock(`del:${delegationId}`, fn)
      )
    )
  onSubordinateUnavailable = (botId: string, reason: string) =>
    this.withKeyLock(`unavail:${botId}`, () =>
      handleUnavailableSubordinate(this.deps, this.now(), botId, reason)
    )
}
