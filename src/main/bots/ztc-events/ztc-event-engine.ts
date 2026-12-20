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
    this.cooldowns.clear()
    this.seenCorrelationKeys.clear()
    this.explicitReturns.clear()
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
      const guardReason = this.checkRuleGuards(rule, envelope, now)
      if (guardReason) {
        const skipped = this.guardDispatch(envelope, rule.id, rule.name, guardReason)
        await store.appendDispatch(skipped)
        dispatches.push(skipped)
        continue
      }
      const toRun = rule.matchMode === 'first' ? matchedRoutes.slice(0, 1) : matchedRoutes
      let failedAny = false
      for (const route of toRun) {
        const dispatch = await executeZtcEventRoute(executorDeps, rule, route, envelope)
        await store.appendDispatch(dispatch)
        dispatches.push(dispatch)
        if (dispatch.status === 'failed') {
          failedAny = true
        }
      }
      await store.recordRuleOutcome(rule.id, !failedAny, Date.now())
    }

    this.emitCount += 1
    if (this.emitCount % 100 === 0) {
      void store.pruneOld(now).catch(() => {})
    }
    this.deps.notifyChanged()
    return { event: envelope, dispatches }
  }

  private checkRuleGuards(rule: ZtcEventRule, event: ZtcEventEnvelope, now: number): string | null {
    const cap = Math.min(rule.maxDepth, ZTC_EVENT_HARD_MAX_DEPTH)
    if (event.depth >= cap) {
      return `max_depth_exceeded (${event.depth} >= ${cap})`
    }
    const subjectKey = event.subject ?? '*'
    const cycleKey = `${rule.id}\0${event.correlationId}\0${event.type}\0${subjectKey}`
    if (this.seenCorrelationKeys.has(cycleKey)) {
      return 'cycle_detected'
    }
    if (rule.cooldownMs > 0) {
      const cdKey = `${rule.id}\0${event.type}\0${subjectKey}`
      const last = this.cooldowns.get(cdKey)
      if (last !== undefined && now - last < rule.cooldownMs) {
        return `cooldown_active (${rule.cooldownMs}ms)`
      }
      this.cooldowns.set(cdKey, now)
    }
    this.seenCorrelationKeys.set(cycleKey, now)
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
