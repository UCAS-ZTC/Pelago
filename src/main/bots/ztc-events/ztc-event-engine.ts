// Result-driven event engine: rule evaluation, loop/cooldown/circuit-breaker guards, and tracing.
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { FAILURE_TRIAGE_RULE_ID } from '../../../shared/ztc-events/pelago-failure-triage'
import {
  evaluateZtcCondition,
  matchesZtcEventType
} from '../../../shared/ztc-events/ztc-event-matcher'
import {
  ZTC_EVENT_HARD_MAX_DEPTH,
  type ZtcEventDispatchRecord,
  type ZtcEventEnvelope,
  type ZtcEventRule,
  type ZtcEventRuleLastRuns,
  type ZtcEventTrace
} from '../../../shared/ztc-events/ztc-event-types'
import {
  ZtcEventGuardTracker,
  buildZtcEventEnvelope,
  buildZtcGuardDispatch,
  recordAsyncZtcRuleOutcome,
  type PendingEarlyAsyncOutcome
} from './ztc-event-engine-guards'
import {
  buildEventActionExecutorDeps,
  executeMatchedRuleRoutes,
  filterBotCustomEmitRoutes
} from './ztc-event-bot-emit-guard'
import {
  replayDeferredZtcRuleEvent,
  replayStoredZtcEventById,
  takeExplicitReturnFromCache
} from './ztc-event-deferred-replay'
import type { ZtcEventActionExecutorDeps } from './ztc-event-route-runner'
import type { PelagoDutyRouter } from '../pelago-duty/pelago-duty-router'
import type { ZtcEventsRemote } from './ztc-events-ops'
import type { ZtcEventRuleUpsertInput } from './ztc-events-store'

export type ZtcEventEmitInput = {
  type: string
  source: string
  subject?: string
  actorBotId?: string
  payload?: Record<string, unknown>
  result?: Record<string, unknown>
  correlationId?: string
  parentEventId?: string
  rootKey?: string
  depth?: number
  occurredAt?: number
  /** True when emitted by an employee via `events.emit`; blocks privileged routes even through chained events. */
  untrustedBotCustomEmit?: boolean
}

export type ZtcEventEngineDeps = Omit<ZtcEventActionExecutorDeps, 'emitChained'> & {
  /** Brings an event to whoever is responsible, beside the rules. */
  duty?: Pick<PelagoDutyRouter, 'finds' | 'afterRules'>
  store: () => ZtcEventsRemote
  notifyChanged: () => void
  /** Checks whether a target pipeline carries privileged actions (shell/write_file/IM/remote). */
  isPipelinePrivileged?: (pipelineId: string) => Promise<boolean>
  /** Fail-closed global emergency stop gate; matching rule routes are deferred instead of running. */
  isEmergencyStopped?: () => Promise<boolean>
  deferEmergencyStopRuleEvent?: (input: {
    rule: ZtcEventRule
    envelope: ZtcEventEnvelope
  }) => Promise<void>
}

export class ZtcEventEngine {
  private readonly guards = new ZtcEventGuardTracker()
  private readonly explicitReturns = new BoundedMap<
    string,
    { result: Record<string, unknown>; recordedAt: number; consumedBy: Set<string> }
  >({ maxEntries: 512 })
  private readonly eventListeners = new Set<(event: ZtcEventEnvelope) => void>()
  private readonly pendingEarlyAsyncOutcomes = new Map<string, PendingEarlyAsyncOutcome>()
  private emitCount = 0

  constructor(private readonly deps: ZtcEventEngineDeps) {}

  onEventEmitted(listener: (event: ZtcEventEnvelope) => void): () => void {
    this.eventListeners.add(listener)
    return () => this.eventListeners.delete(listener)
  }

  hasEventListeners(): boolean {
    return this.eventListeners.size > 0
  }

  dispose(): void {
    this.eventListeners.clear()
    this.guards.clear()
    this.explicitReturns.clear()
  }

  /** Records the settled outcome of an asynchronously launched event-triggered pipeline into the rule's circuit breaker & trace. */
  recordAsyncRuleOutcome(input: {
    ruleId: string
    dispatchId?: string | null
    ok: boolean
    status?: 'ok' | 'failed' | 'canceled'
    error?: string | null
    finishedAt?: number
  }): Promise<ZtcEventRule | null> {
    return recordAsyncZtcRuleOutcome({
      ...input,
      store: this.deps.store(),
      notifyChanged: () => this.deps.notifyChanged(),
      pendingEarlyAsyncOutcomes: this.pendingEarlyAsyncOutcomes
    })
  }

  private notifyEventListeners(envelope: ZtcEventEnvelope): void {
    for (const listener of Array.from(this.eventListeners)) {
      try {
        listener(envelope)
      } catch (err) {
        console.warn('[ztc-events] event listener threw', err)
      }
    }
  }

  /** Emits an event exclusively to in-process listeners (e.g. IM built-in pushes) without opening SQLite. */
  emitListenersOnly(input: ZtcEventEmitInput): ZtcEventEnvelope {
    const envelope = buildZtcEventEnvelope(input)
    this.notifyEventListeners(envelope)
    this.deps.duty?.afterRules(envelope, [])
    return envelope
  }

  setExplicitReturn(sessionId: string, result: Record<string, unknown>): void {
    this.explicitReturns.set(sessionId, {
      result,
      recordedAt: Date.now(),
      consumedBy: new Set()
    })
  }

  /**
   * Reads an explicit `orca bot return` payload once per consumer family (`turn` vs `automation`)
   * so `bot.turn.completed` never steals the payload from a concurrent `automation.completed`.
   */
  takeExplicitReturn(
    keys: string | null | undefined | readonly (string | null | undefined)[],
    consumer: 'turn' | 'automation' | 'default' = 'default'
  ): Record<string, unknown> | null {
    return takeExplicitReturnFromCache(this.explicitReturns, keys, consumer)
  }

  listRules(): Promise<ZtcEventRule[]> {
    return this.deps.store().listRules()
  }

  latestRuleRuns(): Promise<ZtcEventRuleLastRuns> {
    return this.deps.store().latestRuleRuns()
  }

  async upsertRule(input: ZtcEventRuleUpsertInput): Promise<ZtcEventRule> {
    const saved = await this.deps.store().upsertRule(input)
    this.deps.notifyChanged()
    return saved
  }

  async toggleRule(
    id: string,
    enabled: boolean,
    resetCircuitBreaker = true
  ): Promise<ZtcEventRule | null> {
    const saved = await this.deps.store().toggleRule(id, enabled, resetCircuitBreaker)
    if (saved) {
      this.deps.notifyChanged()
    }
    return saved
  }

  async deleteRule(id: string): Promise<boolean> {
    const removed = await this.deps.store().deleteRule(id)
    if (removed) {
      this.guards.deleteRuleGuards(id)
      this.deps.notifyChanged()
    }
    return removed
  }

  listEvents(filter?: {
    type?: string
    correlationId?: string
    limit?: number
  }): Promise<ZtcEventEnvelope[]> {
    return this.deps.store().listEvents(filter)
  }

  getTrace(correlationId: string): Promise<ZtcEventTrace> {
    return this.deps.store().getTrace(correlationId)
  }

  listEventPage(filter?: {
    type?: string
    correlationId?: string
    limit?: number
  }): Promise<{ events: ZtcEventEnvelope[]; total: number }> {
    return this.deps.store().listEventPage(filter)
  }

  replay(eventId: string): Promise<{ event: ZtcEventEnvelope; dispatches: ZtcEventDispatchRecord[] }> {
    return replayStoredZtcEventById(this.deps, eventId, (input) => this.emit(input))
  }

  replayDeferredRuleEvent(
    ruleId: string,
    envelope: ZtcEventEnvelope
  ): Promise<ZtcEventDispatchRecord[]> {
    return replayDeferredZtcRuleEvent({
      deps: this.deps,
      ruleId,
      envelope,
      emitChained: (chained) => this.emit(chained),
      pendingEarlyAsyncOutcomes: this.pendingEarlyAsyncOutcomes,
      recordAsyncRuleOutcome: (params) => this.recordAsyncRuleOutcome(params)
    })
  }

  async emit(
    input: ZtcEventEmitInput
  ): Promise<{ event: ZtcEventEnvelope; dispatches: ZtcEventDispatchRecord[] }> {
    const envelope = buildZtcEventEnvelope(input)
    const { occurredAt: now, depth } = envelope
    const store = this.deps.store()
    await this.guards.ensureHydrated(store, now)
    await store.appendEvent(envelope)
    this.notifyEventListeners(envelope)
    const dispatches: ZtcEventDispatchRecord[] = []

    if (depth >= ZTC_EVENT_HARD_MAX_DEPTH) {
      const skipped = buildZtcGuardDispatch(envelope, 'global', 'Hard Depth Cap', 'max_depth_exceeded')
      await store.appendDispatch(skipped)
      dispatches.push(skipped)
      this.deps.notifyChanged()
      return { event: envelope, dispatches }
    }

    const untrustedBotCustomEmit = input.untrustedBotCustomEmit === true
    const executorDeps = buildEventActionExecutorDeps(
      this.deps,
      (chained) => this.emit(chained),
      untrustedBotCustomEmit
    )

    const appendGuard = async (ruleId: string, ruleName: string, reason: string): Promise<void> => {
      const skipped = buildZtcGuardDispatch(envelope, ruleId, ruleName, reason)
      await store.appendDispatch(skipped)
      dispatches.push(skipped)
    }

    const emergencyStopped = this.deps.isEmergencyStopped
      ? await this.deps.isEmergencyStopped().catch(() => true)
      : false
    const rules = await store.listRules()
    for (const rule of rules) {
      if (
        !rule.enabled ||
        rule.circuitBroken ||
        !matchesZtcEventType(rule.eventTypes, envelope.type) ||
        // The ready-made rule names one employee for every failure; whoever is responsible comes first.
        (rule.id === FAILURE_TRIAGE_RULE_ID && this.deps.duty?.finds(envelope))
      ) {
        continue
      }
      const matchedRoutes = rule.routes.filter((route) =>
        evaluateZtcCondition(route.when, envelope)
      )
      if (matchedRoutes.length === 0) {
        continue
      }
      if (emergencyStopped) {
        await this.deps.deferEmergencyStopRuleEvent?.({ rule, envelope }).catch(() => {})
        await appendGuard(rule.id, rule.name, 'emergency_stop')
        continue
      }
      const rawToRun = rule.matchMode === 'first' ? matchedRoutes.slice(0, 1) : matchedRoutes
      const toRun = await filterBotCustomEmitRoutes({
        untrusted: untrustedBotCustomEmit,
        routes: rawToRun,
        envelope,
        rule,
        isPipelinePrivileged: this.deps.isPipelinePrivileged,
        appendSkipped: async (skipped) => {
          await store.appendDispatch(skipped)
          dispatches.push(skipped)
        }
      })
      if (toRun.length === 0) {
        continue
      }
      const guardReason = await this.guards.checkAndRecord(rule, envelope, now, store)
      if (guardReason) {
        await appendGuard(rule.id, rule.name, guardReason)
        continue
      }
      const { failedAny, hasPendingAsync, earlyOutcomesToReplay } = await executeMatchedRuleRoutes({
        executorDeps,
        rule,
        routes: toRun,
        envelope,
        appendDispatch: async (dispatch) => {
          await store.appendDispatch(dispatch)
          dispatches.push(dispatch)
        },
        pendingEarlyAsyncOutcomes: this.pendingEarlyAsyncOutcomes
      })
      if (!hasPendingAsync) {
        await store.recordRuleOutcome(rule.id, !failedAny, Date.now())
      } else {
        for (const early of earlyOutcomesToReplay) {
          await this.recordAsyncRuleOutcome({
            ruleId: early.ruleId,
            dispatchId: early.dispatchId,
            ok: early.status === 'ok',
            status: early.status,
            error: early.error,
            finishedAt: early.finishedAt
          })
        }
      }
    }

    this.emitCount += 1
    if (this.emitCount % 100 === 0) {
      void store.pruneOld(now).catch(() => {})
    }
    this.deps.notifyChanged()
    this.deps.duty?.afterRules(envelope, dispatches)
    return { event: envelope, dispatches }
  }
}
