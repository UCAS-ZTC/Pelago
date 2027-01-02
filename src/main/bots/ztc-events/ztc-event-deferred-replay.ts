// Deferred emergency-stop rule-event replay and host-side deferral helpers for ZtcEventEngine.
import type { PelagoDutyRouter } from '../pelago-duty/pelago-duty-router'
import { access } from 'node:fs/promises'
import { EMERGENCY_STOP_ZTC_EVENT_REASON } from '../../../shared/automations/automation-emergency-stop'
import {
  evaluateZtcCondition,
  extractZtcStructuredResult
} from '../../../shared/ztc-events/ztc-event-matcher'
import type {
  ZtcEventDispatchRecord,
  ZtcEventEnvelope,
  ZtcEventRule
} from '../../../shared/ztc-events/ztc-event-types'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { resumeEmergencyStopReplayOnStartup } from '../../automations/emergency-stop/automation-emergency-stop-actions'
import { reconcileToolEntranceOnStartup } from '../../pelago-tools/entrance/tool-entrance-runtime'
import { reconcileModelSubrunsOnStartup } from '../pelago-model-routing/pelago-model-subrun-wake'
import { refreshShippedRulesOnStartup } from './ztc-event-default-triage'
import type { ZtcLocalWebhookServer } from './ztc-local-webhook'
import {
  buildEventActionExecutorDeps,
  executeMatchedRuleRoutes
} from './ztc-event-bot-emit-guard'
import type { PendingEarlyAsyncOutcome } from './ztc-event-engine-guards'
import type { ZtcEventEmitInput, ZtcEventEngine, ZtcEventEngineDeps } from './ztc-event-engine'

export async function replayStoredZtcEventById(
  deps: ZtcEventEngineDeps,
  eventId: string,
  emit: (input: ZtcEventEmitInput) => Promise<{ event: ZtcEventEnvelope; dispatches: ZtcEventDispatchRecord[] }>
): Promise<{ event: ZtcEventEnvelope; dispatches: ZtcEventDispatchRecord[] }> {
  const original = await deps.store().getEvent(eventId)
  if (!original) {
    throw new Error(`Event not found: ${eventId}`)
  }
  return emit({
    type: original.type,
    source: 'replay',
    subject: original.subject,
    actorBotId: original.actorBotId,
    payload: original.payload,
    result: original.result,
    depth: 0
  })
}

export async function replayDeferredZtcRuleEvent(input: {
  deps: ZtcEventEngineDeps
  ruleId: string
  envelope: ZtcEventEnvelope
  emitChained: (chained: ZtcEventEmitInput) => Promise<{ event: ZtcEventEnvelope; dispatches: ZtcEventDispatchRecord[] }>
  pendingEarlyAsyncOutcomes: Map<string, PendingEarlyAsyncOutcome>
  recordAsyncRuleOutcome: (params: {
    ruleId: string
    dispatchId?: string | null
    ok: boolean
    status?: 'ok' | 'failed' | 'canceled'
    error?: string | null
    finishedAt?: number
  }) => Promise<ZtcEventRule | null>
}): Promise<ZtcEventDispatchRecord[]> {
  const store = input.deps.store()
  const rule = await store.getRule(input.ruleId)
  if (!rule || !rule.enabled || rule.circuitBroken) {
    return []
  }
  const matched = rule.routes.filter((route) => evaluateZtcCondition(route.when, input.envelope))
  const toRun = rule.matchMode === 'first' ? matched.slice(0, 1) : matched
  if (toRun.length === 0) {
    return []
  }
  const dispatches: ZtcEventDispatchRecord[] = []
  const executorDeps = buildEventActionExecutorDeps(input.deps, input.emitChained, false)
  const { failedAny, hasPendingAsync, earlyOutcomesToReplay } = await executeMatchedRuleRoutes({
    executorDeps,
    rule,
    routes: toRun,
    envelope: input.envelope,
    appendDispatch: async (dispatch) => {
      await store.appendDispatch(dispatch)
      dispatches.push(dispatch)
    },
    pendingEarlyAsyncOutcomes: input.pendingEarlyAsyncOutcomes
  })
  if (!hasPendingAsync) {
    await store.recordRuleOutcome(rule.id, !failedAny, Date.now())
  } else {
    for (const early of earlyOutcomesToReplay) {
      await input.recordAsyncRuleOutcome({
        ruleId: early.ruleId,
        dispatchId: early.dispatchId,
        ok: early.status === 'ok',
        status: early.status,
        error: early.error,
        finishedAt: early.finishedAt
      })
    }
  }
  input.deps.notifyChanged()
  return dispatches
}

export async function deferEmergencyStopZtcRuleEvent(
  runtime: OrcaRuntimeService,
  rule: ZtcEventRule,
  envelope: ZtcEventEnvelope
): Promise<void> {
  await runtime.pelagoOrg.automationGuards.enqueueDeferredEvent({
    automationId: `__ztc_event_rule__:${rule.id}`,
    eventKey: `ztc-event:${rule.id}:${envelope.eventId}`,
    eventJson: JSON.stringify({
      kind: 'ztc_event',
      ruleId: rule.id,
      ruleName: rule.name,
      envelope
    }),
    reason: EMERGENCY_STOP_ZTC_EVENT_REASON
  })
}

export async function checkZtcEventsStoreExistsStrict(
  disposed: boolean,
  hasCached: boolean,
  storePath: string
): Promise<boolean> {
  if (disposed) {
    throw new Error('ZTC events host is disposed.')
  }
  if (hasCached) {
    return true
  }
  try {
    await access(storePath)
    return true
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return false
    }
    throw error
  }
}

export type ExplicitReturnCacheEntry = {
  result: Record<string, unknown>
  recordedAt: number
  consumedBy: Set<string>
}

export function takeExplicitReturnFromCache(
  cache: {
    get(key: string): ExplicitReturnCacheEntry | undefined
    delete(key: string): boolean
  },
  keys: string | null | undefined | readonly (string | null | undefined)[],
  consumer: 'turn' | 'automation' | 'default' = 'default'
): Record<string, unknown> | null {
  const candidates = Array.isArray(keys) ? keys : [keys]
  const now = Date.now()
  for (const key of candidates) {
    if (!key) {
      continue
    }
    const entry = cache.get(key)
    if (!entry) {
      continue
    }
    if (now - entry.recordedAt > 10 * 60_000) {
      cache.delete(key)
      continue
    }
    if (entry.consumedBy.has(consumer)) {
      continue
    }
    entry.consumedBy.add(consumer)
    if (consumer === 'default' || entry.consumedBy.size >= 2) {
      cache.delete(key)
    }
    return entry.result
  }
  return null
}

export function buildWorkerFinishedEventInput(
  input: {
    dispatchId?: string | null
    status: 'completed' | 'failed'
    reason?: string
    fromHandle: string
    subject?: string | null
    body?: string | null
  },
  actorBotId: string | undefined
): ZtcEventEmitInput {
  const fenced = extractZtcStructuredResult(input.body)
  return {
    type: input.status === 'failed' ? 'worker.failed' : 'worker.done',
    source: `worker:${input.fromHandle}`,
    subject: input.dispatchId ?? input.fromHandle,
    actorBotId,
    payload: {
      dispatchId: input.dispatchId ?? null,
      fromHandle: input.fromHandle,
      subject: input.subject ?? null,
      ...(input.reason ? { reason: input.reason } : {})
    },
    result: {
      status: input.status,
      ok: input.status === 'completed',
      ...(input.reason ? { reason: input.reason } : {}),
      summary: (input.body ?? '').slice(0, 500),
      ...fenced
    }
  }
}

/** Boots startup reconciliation routines for org, pipelines, emergency-stop sequential replay, subruns, and webhook. */
export function startZtcEventsBackgroundServices(input: {
  runtime: OrcaRuntimeService
  duty: Pick<PelagoDutyRouter, 'resume'>
  engine: ZtcEventEngine
  hasActiveStore: () => Promise<boolean>
  webhook: ZtcLocalWebhookServer
  isDisposed: () => boolean
}): void {
  if (input.isDisposed()) {
    return
  }
  void refreshShippedRulesOnStartup(
    input.engine,
    input.hasActiveStore,
    () => input.runtime.bots.list()
  )
  const orgReady = input.runtime.pelagoOrg.reconcileOnStartup()
  const pipeReady = input.runtime.pelagoPipelines.start()
  void Promise.allSettled([orgReady]).then(() => input.duty.resume()).catch((error: unknown) => {
    console.warn('[pelago-duty] could not take up what was waiting', error)
  })
  void Promise.allSettled([orgReady, pipeReady])
    .then(() =>
      input.isDisposed() ? undefined : resumeEmergencyStopReplayOnStartup(input.runtime)
    )
    .catch((error: unknown) => {
      console.warn('[automations] startup emergency-stop replay resume failed', error)
    })
  void reconcileModelSubrunsOnStartup(input.runtime).catch((error: unknown) => {
    console.warn('[pelago-models] startup subrun recovery failed', error)
  })
  void reconcileToolEntranceOnStartup(input.runtime).catch((error: unknown) => {
    console.warn('[tool-entrance] startup recovery failed', error)
  })
  void input.webhook.startIfEnabled().catch((error: unknown) => {
    console.warn('[ztc-events] failed to auto-start local webhook listener', error)
  })
}
