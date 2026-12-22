// Result-driven event engine: rule evaluation, loop/cooldown/circuit-breaker guards, and tracing.
import { randomUUID } from 'node:crypto'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import {
  evaluateZtcCondition,
  matchesZtcEventType
} from '../../../shared/ztc-events/ztc-event-matcher'
import {
  ZTC_EVENT_HARD_MAX_DEPTH,
  type ZtcEventDispatchRecord,
  type ZtcEventEnvelope,
  type ZtcEventRule,
  type ZtcEventTrace
} from '../../../shared/ztc-events/ztc-event-types'
import { executeZtcEventRoute, type ZtcEventActionExecutorDeps } from './ztc-event-route-runner'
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
}

export type ZtcEventEngineDeps = Omit<ZtcEventActionExecutorDeps, 'emitChained'> & {
  store: () => ZtcEventsRemote
  notifyChanged: () => void
}

export class ZtcEventEngine {
  private readonly cooldowns = new BoundedMap<string, number>({ maxEntries: 2_000 })
  private readonly seenCorrelationKeys = new BoundedMap<string, number>({ maxEntries: 4_000 })
  private readonly explicitReturns = new BoundedMap<
    string,
    { result: Record<string, unknown>; recordedAt: number; consumedBy: Set<string> }
  >({ maxEntries: 512 })
  private readonly eventListeners = new Set<(event: ZtcEventEnvelope) => void>()
  private readonly pendingEarlyAsyncOutcomes = new Map<
    string,
    {
      ruleId: string
      status: 'ok' | 'failed' | 'canceled'
      error: string | null
      finishedAt: number
    }
  >()
  private emitCount = 0
  private guardsHydratedForStore: ZtcEventsRemote | null = null
  private guardsHydrating: Promise<void> | null = null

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
    this.cooldowns.clear()
    this.seenCorrelationKeys.clear()
    this.explicitReturns.clear()
    this.guardsHydratedForStore = null
    this.guardsHydrating = null
  }

  private async ensureGuardsHydrated(store: ZtcEventsRemote, now: number): Promise<void> {
    if (this.guardsHydratedForStore === store) {
      return
    }
    if (this.guardsHydrating) {
      await this.guardsHydrating
      if (this.guardsHydratedForStore === store) {
        return
      }
    }
    if (typeof store.listActiveGuards !== 'function') {
      this.guardsHydratedForStore = store
      return
    }
    this.guardsHydrating = (async () => {
      try {
        const active = await store.listActiveGuards(now)
        // Hydrate oldest-first so newest entries stay hot in the BoundedMap LRU, and never overwrite a newer in-memory timestamp.
        for (let i = active.length - 1; i >= 0; i -= 1) {
          const item = active[i]!
          if (item.guardKind === 'cooldown') {
            const prev = this.cooldowns.get(item.guardKey)
            if (prev === undefined || item.updatedAt > prev) {
              this.cooldowns.set(item.guardKey, item.updatedAt)
            }
          } else {
            const prev = this.seenCorrelationKeys.get(item.guardKey)
            if (prev === undefined || item.updatedAt > prev) {
              this.seenCorrelationKeys.set(item.guardKey, item.updatedAt)
            }
          }
        }
        this.guardsHydratedForStore = store
      } catch {
        // Non-fatal; continue with in-memory guards.
      } finally {
        this.guardsHydrating = null
      }
    })()
    await this.guardsHydrating
  }

  /** Records the settled outcome of an asynchronously launched event-triggered pipeline into the rule's circuit breaker & trace. */
  async recordAsyncRuleOutcome(input: {
    ruleId: string
    dispatchId?: string | null
    ok: boolean
    status?: 'ok' | 'failed' | 'canceled'
    error?: string | null
    finishedAt?: number
  }): Promise<ZtcEventRule | null> {
    const store = this.deps.store()
    const ts = input.finishedAt ?? Date.now()
    const resolvedStatus: 'ok' | 'failed' | 'canceled' =
      input.status ?? (input.ok ? 'ok' : 'failed')
    if (input.dispatchId && typeof store.updateDispatchAsyncOutcome === 'function') {
      const res = await store
        .updateDispatchAsyncOutcome(input.dispatchId, resolvedStatus, input.error ?? null, ts)
        .catch(() => null)
      if (res) {
        if (!res.found) {
          // Fast-failure race: pipeline settled before emit() finished appendDispatch(). Buffer & apply immediately after appendDispatch().
          if (this.pendingEarlyAsyncOutcomes.size >= 500) {
            const oldest = this.pendingEarlyAsyncOutcomes.keys().next().value
            if (oldest !== undefined) {
              this.pendingEarlyAsyncOutcomes.delete(oldest)
            }
          }
          this.pendingEarlyAsyncOutcomes.set(input.dispatchId, {
            ruleId: input.ruleId,
            status: resolvedStatus,
            error: input.error ?? null,
            finishedAt: ts
          })
          return null
        }
        if (res.alreadySettled) {
          return null
        }
        if (resolvedStatus === 'canceled' && !res.anyFailed) {
          this.deps.notifyChanged()
          return null
        }
        if (res.allDispatchesSettled === false) {
          this.deps.notifyChanged()
          return null
        }
        const aggregateOk = res.anyFailed === true ? false : resolvedStatus === 'ok'
        const updated = await store.recordRuleOutcome(input.ruleId, aggregateOk, ts, {
          fromAsync: true,
          ...(typeof res.startedAt === 'number' ? { minStartedAt: res.startedAt } : {})
        })
        this.deps.notifyChanged()
        return updated
      }
    }
    if (resolvedStatus === 'canceled') {
      this.deps.notifyChanged()
      return null
    }
    const updated = await store.recordRuleOutcome(input.ruleId, resolvedStatus === 'ok', ts, {
      fromAsync: true
    })
    this.deps.notifyChanged()
    return updated
  }

  private buildEnvelope(input: ZtcEventEmitInput): ZtcEventEnvelope {
    const now = input.occurredAt ?? Date.now()
    const eventId = `evt-${randomUUID()}`
    return {
      eventId,
      type: input.type,
      source: input.source,
      occurredAt: now,
      correlationId: input.correlationId ?? eventId,
      ...(input.parentEventId ? { parentEventId: input.parentEventId } : {}),
      rootKey: input.rootKey ?? `${input.type}:${input.subject ?? eventId}`,
      depth: Math.max(0, input.depth ?? 0),
      ...(input.actorBotId ? { actorBotId: input.actorBotId } : {}),
      ...(input.subject ? { subject: input.subject } : {}),
      payload: input.payload ?? {},
      result: input.result ?? {}
    }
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
    const envelope = this.buildEnvelope(input)
    this.notifyEventListeners(envelope)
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
    const candidates = Array.isArray(keys) ? keys : [keys]
    const now = Date.now()
    for (const key of candidates) {
      if (!key) {
        continue
      }
      const entry = this.explicitReturns.get(key)
      if (!entry) {
        continue
      }
      if (now - entry.recordedAt > 10 * 60_000) {
        this.explicitReturns.delete(key)
        continue
      }
      if (entry.consumedBy.has(consumer)) {
        continue
      }
      entry.consumedBy.add(consumer)
      if (consumer === 'default' || entry.consumedBy.size >= 2) {
        this.explicitReturns.delete(key)
      }
      return entry.result
    }
    return null
  }

  listRules(): Promise<ZtcEventRule[]> {
    return this.deps.store().listRules()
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
      const prefix = `${id}\u001f`
      for (const key of Array.from(this.cooldowns.keys())) {
        if (key.startsWith(prefix)) {
          this.cooldowns.delete(key)
        }
      }
      for (const key of Array.from(this.seenCorrelationKeys.keys())) {
        if (key.startsWith(prefix)) {
          this.seenCorrelationKeys.delete(key)
        }
      }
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

  async replay(
    eventId: string
  ): Promise<{ event: ZtcEventEnvelope; dispatches: ZtcEventDispatchRecord[] }> {
    const original = await this.deps.store().getEvent(eventId)
    if (!original) {
      throw new Error(`Event not found: ${eventId}`)
    }
    return this.emit({
      type: original.type,
      source: 'replay',
      subject: original.subject,
      actorBotId: original.actorBotId,
      payload: original.payload,
      result: original.result,
      depth: 0
    })
  }

  async emit(
    input: ZtcEventEmitInput
  ): Promise<{ event: ZtcEventEnvelope; dispatches: ZtcEventDispatchRecord[] }> {
    const envelope = this.buildEnvelope(input)
    const { occurredAt: now, depth } = envelope
    const store = this.deps.store()
    await this.ensureGuardsHydrated(store, now)
    await store.appendEvent(envelope)
    this.notifyEventListeners(envelope)
    const dispatches: ZtcEventDispatchRecord[] = []

    if (depth >= ZTC_EVENT_HARD_MAX_DEPTH) {
      const skipped = this.guardDispatch(envelope, 'global', 'Hard Depth Cap', 'max_depth_exceeded')
      await store.appendDispatch(skipped)
      dispatches.push(skipped)
      this.deps.notifyChanged()
      return { event: envelope, dispatches }
    }

    const executorDeps: ZtcEventActionExecutorDeps = {
      botCards: this.deps.botCards,
      resolveBotId: this.deps.resolveBotId,
      wakeBot: this.deps.wakeBot,
      runAutomation: this.deps.runAutomation,
      runCommand: this.deps.runCommand,
      emitChained: (chained) => this.emit(chained),
      ...(this.deps.notifyIm ? { notifyIm: this.deps.notifyIm } : {}),
      ...(this.deps.runPipeline ? { runPipeline: this.deps.runPipeline } : {})
    }

    const rules = await store.listRules()
    for (const rule of rules) {
      if (
        !rule.enabled ||
        rule.circuitBroken ||
        !matchesZtcEventType(rule.eventTypes, envelope.type)
      ) {
        continue
      }
      const matchedRoutes = rule.routes.filter((route) =>
        evaluateZtcCondition(route.when, envelope)
      )
      if (matchedRoutes.length === 0) {
        continue
      }
      const guardReason = await this.checkRuleGuards(rule, envelope, now, store)
      if (guardReason) {
        const skipped = this.guardDispatch(envelope, rule.id, rule.name, guardReason)
        await store.appendDispatch(skipped)
        dispatches.push(skipped)
        continue
      }
      const toRun = rule.matchMode === 'first' ? matchedRoutes.slice(0, 1) : matchedRoutes
      let failedAny = false
      let hasPendingAsync = false
      const earlyOutcomesToReplay: {
        dispatchId: string
        ruleId: string
        status: 'ok' | 'failed' | 'canceled'
        error: string | null
        finishedAt: number
      }[] = []
      for (const route of toRun) {
        const dispatch = await executeZtcEventRoute(executorDeps, rule, route, envelope)
        await store.appendDispatch(dispatch)
        dispatches.push(dispatch)
        if (dispatch.status === 'failed') {
          failedAny = true
        } else if (dispatch.metadata?.asyncPending === true) {
          hasPendingAsync = true
          const early = this.pendingEarlyAsyncOutcomes.get(dispatch.dispatchId)
          if (early) {
            this.pendingEarlyAsyncOutcomes.delete(dispatch.dispatchId)
            earlyOutcomesToReplay.push({ dispatchId: dispatch.dispatchId, ...early })
          }
        }
      }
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
    return { event: envelope, dispatches }
  }

  private async checkRuleGuards(
    rule: ZtcEventRule,
    event: ZtcEventEnvelope,
    now: number,
    store: ZtcEventsRemote
  ): Promise<string | null> {
    const cap = Math.min(rule.maxDepth, ZTC_EVENT_HARD_MAX_DEPTH)
    if (event.depth >= cap) {
      return `max_depth_exceeded (${event.depth} >= ${cap})`
    }
    const subjectKey = event.subject ?? '*'
    const sep = '\u001f'
    const correlationTtlMs = 24 * 60 * 60 * 1000
    const cycleKey = `${rule.id}${sep}${event.correlationId}${sep}${event.type}${sep}${subjectKey}`
    const seenAt = this.seenCorrelationKeys.get(cycleKey)
    if (seenAt !== undefined) {
      if (now - seenAt < correlationTtlMs) {
        return 'cycle_detected'
      }
      this.seenCorrelationKeys.delete(cycleKey)
    }
    let cdKey: string | null = null
    if (rule.cooldownMs > 0) {
      cdKey = `${rule.id}${sep}${event.type}${sep}${subjectKey}`
      const last = this.cooldowns.get(cdKey)
      if (last !== undefined && now - last < rule.cooldownMs) {
        return `cooldown_active (${rule.cooldownMs}ms)`
      }
      // Record BOTH guards synchronously before awaiting SQLite so concurrent emits cannot slip through the await window.
      this.cooldowns.set(cdKey, now)
    }
    this.seenCorrelationKeys.set(cycleKey, now)
    if (typeof store.upsertGuard === 'function') {
      if (cdKey) {
        await store
          .upsertGuard('cooldown', cdKey, rule.id, now + rule.cooldownMs, now)
          .catch(() => undefined)
      }
      await store
        .upsertGuard('correlation', cycleKey, rule.id, now + correlationTtlMs, now)
        .catch(() => undefined)
    }
    return null
  }

  private guardDispatch(
    event: ZtcEventEnvelope,
    ruleId: string,
    ruleName: string,
    reason: string
  ): ZtcEventDispatchRecord {
    const now = Date.now()
    return {
      dispatchId: `dsp-${randomUUID()}`,
      eventId: event.eventId,
      correlationId: event.correlationId,
      ruleId,
      ruleName,
      routeId: 'guard',
      routeName: 'Safety Guard',
      actionKind: 'guard',
      status: 'skipped',
      summary: reason,
      startedAt: now,
      finishedAt: now
    }
  }
}
