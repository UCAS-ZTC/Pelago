// Persistent cooldown/cycle guard tracker & envelope builders for ZtcEventEngine.
import { randomUUID } from 'node:crypto'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import {
  failureCause,
  FAILURE_TRIAGE_RULE_ID,
  isTriageOwnFailure
} from '../../../shared/ztc-events/pelago-failure-triage'
import {
  ZTC_EVENT_HARD_MAX_DEPTH,
  type ZtcEventDispatchRecord,
  type ZtcEventEnvelope,
  type ZtcEventRule
} from '../../../shared/ztc-events/ztc-event-types'
import type { ZtcEventEmitInput } from './ztc-event-engine'
import { redactEventRecord } from './ztc-event-redaction'
import type { ZtcEventsRemote } from './ztc-events-ops'

export function buildZtcEventEnvelope(input: ZtcEventEmitInput): ZtcEventEnvelope {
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
    payload: redactEventRecord(input.payload),
    result: redactEventRecord(input.result)
  }
}

export function buildZtcGuardDispatch(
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

/** The code comes first for `ztc-event-dispatch-words.ts`; the rest is what a reader of the record needs. */
function cooldownReason(event: ZtcEventEnvelope, cooldownMs: number, cause: string | null): string {
  const about = cause ? 'the same problem' : event.subject ? 'the same subject' : 'this kind of event'
  const reason = `cooldown_active (${cooldownMs}ms): this rule already ran for ${about} less than ${cooldownMs / 1000} s ago, so it did nothing this time.`
  return cause || event.subject
    ? reason
    : `${reason} The event names no subject; events with different subjects do not hold each other back.`
}

export class ZtcEventGuardTracker {
  private readonly cooldowns = new BoundedMap<string, number>({ maxEntries: 2_000 })
  private readonly seenCorrelationKeys = new BoundedMap<string, number>({ maxEntries: 4_000 })
  private hydratedForStore: ZtcEventsRemote | null = null
  private hydrating: Promise<void> | null = null

  clear(): void {
    this.cooldowns.clear()
    this.seenCorrelationKeys.clear()
    this.hydratedForStore = null
    this.hydrating = null
  }

  deleteRuleGuards(ruleId: string): void {
    const prefix = `${ruleId}\u001f`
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
  }

  async ensureHydrated(store: ZtcEventsRemote, now: number): Promise<void> {
    if (this.hydratedForStore === store) {
      return
    }
    if (this.hydrating) {
      await this.hydrating
      if (this.hydratedForStore === store) {
        return
      }
    }
    if (typeof store.listActiveGuards !== 'function') {
      this.hydratedForStore = store
      return
    }
    this.hydrating = (async () => {
      try {
        const active = await store.listActiveGuards(now)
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
        this.hydratedForStore = store
      } catch {
        // Non-fatal; continue with in-memory guards.
      } finally {
        this.hydrating = null
      }
    })()
    await this.hydrating
  }

  async checkAndRecord(
    rule: ZtcEventRule,
    event: ZtcEventEnvelope,
    now: number,
    store: ZtcEventsRemote
  ): Promise<string | null> {
    const cap = Math.min(rule.maxDepth, ZTC_EVENT_HARD_MAX_DEPTH)
    if (event.depth >= cap) {
      return `max_depth_exceeded (${event.depth} >= ${cap})`
    }
    if (isTriageOwnFailure(rule, event)) {
      return 'own_failure'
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
      // The triage rule waits per cause, so many chats failing alike wake one employee once.
      const cause = rule.id === FAILURE_TRIAGE_RULE_ID ? failureCause(event) : null
      cdKey = cause
        ? `${rule.id}${sep}cause${sep}${cause}`
        : `${rule.id}${sep}${event.type}${sep}${subjectKey}`
      const last = this.cooldowns.get(cdKey)
      // Someone who runs a recorded event again wants it now.
      if (event.source !== 'replay' && last !== undefined && now - last < rule.cooldownMs) {
        return cooldownReason(event, rule.cooldownMs, cause)
      }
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
}

export type PendingEarlyAsyncOutcome = {
  ruleId: string
  status: 'ok' | 'failed' | 'canceled'
  error: string | null
  finishedAt: number
}

export async function recordAsyncZtcRuleOutcome(input: {
  store: ZtcEventsRemote
  notifyChanged: () => void
  pendingEarlyAsyncOutcomes: Map<string, PendingEarlyAsyncOutcome>
  ruleId: string
  dispatchId?: string | null
  ok: boolean
  status?: 'ok' | 'failed' | 'canceled'
  error?: string | null
  finishedAt?: number
}): Promise<ZtcEventRule | null> {
  const { store, notifyChanged, pendingEarlyAsyncOutcomes } = input
  const ts = input.finishedAt ?? Date.now()
  const resolvedStatus: 'ok' | 'failed' | 'canceled' = input.status ?? (input.ok ? 'ok' : 'failed')
  if (input.dispatchId && typeof store.updateDispatchAsyncOutcome === 'function') {
    const res = await store
      .updateDispatchAsyncOutcome(input.dispatchId, resolvedStatus, input.error ?? null, ts)
      .catch(() => null)
    if (res) {
      if (!res.found) {
        if (pendingEarlyAsyncOutcomes.size >= 500) {
          const oldest = pendingEarlyAsyncOutcomes.keys().next().value
          if (oldest !== undefined) {
            pendingEarlyAsyncOutcomes.delete(oldest)
          }
        }
        pendingEarlyAsyncOutcomes.set(input.dispatchId, {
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
      if ((resolvedStatus === 'canceled' && !res.anyFailed) || res.allDispatchesSettled === false) {
        notifyChanged()
        return null
      }
      const aggregateOk = res.anyFailed === true ? false : resolvedStatus === 'ok'
      const updated = await store.recordRuleOutcome(input.ruleId, aggregateOk, ts, {
        fromAsync: true,
        ...(typeof res.startedAt === 'number' ? { minStartedAt: res.startedAt } : {})
      })
      notifyChanged()
      return updated
    }
  }
  if (resolvedStatus === 'canceled') {
    notifyChanged()
    return null
  }
  const updated = await store.recordRuleOutcome(input.ruleId, resolvedStatus === 'ok', ts, {
    fromAsync: true
  })
  notifyChanged()
  return updated
}
