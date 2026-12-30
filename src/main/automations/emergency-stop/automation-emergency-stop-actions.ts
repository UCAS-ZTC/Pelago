// Actions for stopping active automatic work, advancing repeating schedules on resume, and sequential FIFO replay.
import type { AutomationRunEvent } from '../../../shared/automation-event-triggers'
import {
  EMERGENCY_STOP_ONCE_REASON,
  EMERGENCY_STOP_ZTC_EVENT_REASON
} from '../../../shared/automations/automation-emergency-stop'
export {
  advanceRepeatingSchedulesOnResume,
  deliverHeldAutomaticModelSubrunsOnResume,
  discardEmergencyStopHeldWork,
  persistOverdueOnceRemindersBeforeResume
} from './automation-emergency-stop-resume'
import { resumePersistedEmergencyStopReplayOnStartup } from './automation-emergency-stop-resume'
import { isFinalAutomationRunStatus } from '../../../shared/automations/history/automation-run'
import { automationRunFailure } from '../../../shared/automations/history/automation-run-failure-copy'
import { computeAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/agent-session-mutation-envelope'
import type { ZtcEventEnvelope } from '../../../shared/ztc-events/ztc-event-types'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { isHostShuttingDown } from '../../startup/quit/host-shutdown-state'
import { collectAutomationRunRelatedSessions } from '../run-history/automation-run-watchdog'
import { getActiveAutomationRunHandle } from '../run-history/automation-run-result-registry'
import { shouldCancelSessionForAutomationRun } from '../run-history/runtime-automation-limits-wiring'
import {
  cacheRuntimeEmergencyStopState,
  collectEmergencyStopHeldWork,
  isRuntimeEmergencyStopped,
  isRuntimeEmergencyStopReplaying,
  setRuntimeEmergencyStopReplaying,
  type CollectedHeldEmergencyWork
} from './automation-emergency-stop-gate'

const SEQUENTIAL_WAIT_TIMEOUT_MS = 10 * 60_000
const SEQUENTIAL_POLL_INTERVAL_MS = 250

export type StoppedRunningWorkCounts = {
  automations: number
  pipelines: number
  lookAround: number
  tidyUp: number
}

const AUTOMATIC_PIPELINE_TRIGGERS = new Set(['schedule', 'event', 'a2a'])

async function cancelStructuredSessionSafely(
  runtime: OrcaRuntimeService,
  sessionId: string,
  runId: string
): Promise<void> {
  const host = getStructuredAgentSessionHost()
  if (!host) {
    return
  }
  const record = host.deps.store.getRecord(sessionId)
  if (!record) {
    return
  }
  const isSharedHomeChat = runtime.bots
    .list()
    .some((entry) => entry.chatSessionId === sessionId)
  if (isSharedHomeChat) {
    const handle = getActiveAutomationRunHandle(runId)
    const safe = await shouldCancelSessionForAutomationRun(host, sessionId, true, handle)
    if (!safe) {
      return
    }
  }
  const envelope = {
    sessionId,
    clientOperationId: `emergency-stop-cancel:${sessionId}:${Date.now()}`,
    expectedRuntimeFence: record.lease.runtimeFence,
    payloadFingerprint: computeAgentSessionPayloadFingerprint({
      method: 'agentSession.cancel',
      sessionId,
      fields: {}
    })
  }
  await host
    .cancel({ callerKey: 'pelago-emergency-stop', clientKind: 'runtime' }, { envelope })
    .catch(() => {})
}

/** Stops currently running automatic runs while leaving owner chats and face-to-face delegations untouched. */
export async function stopRunningAutomaticWork(
  runtime: OrcaRuntimeService,
  reason = 'Stopped because all automatic runs were stopped.'
): Promise<StoppedRunningWorkCounts> {
  let automations = 0
  let pipelines = 0
  let lookAround = 0
  let tidyUp = 0

  // 1. Stop active automatic automation runs (scheduled / event; never cancel owner manual turns on Home Chat).
  const activeRuns = (runtime.listAutomationRuns?.() ?? []).filter(
    (run) => !isFinalAutomationRunStatus(run.status) && run.trigger !== 'manual'
  )
  const failure = automationRunFailure('stopped')
  for (const run of activeRuns) {
    if (run.sessionKind === 'chat' && run.chatSessionId) {
      const startedAt = run.startedAt ?? run.dispatchedAt ?? run.createdAt
      const related = await collectAutomationRunRelatedSessions(
        run.chatSessionId,
        runtime.pelagoOrg,
        startedAt > 0 ? { sinceMs: startedAt - 1_000 } : undefined
      ).catch(() => [run.chatSessionId!])
      for (const sid of related) {
        await cancelStructuredSessionSafely(runtime, sid, run.id)
      }
    }
    await runtime.markAutomationDispatchResult?.({
      runId: run.id,
      status: 'dispatch_failed',
      error: reason || failure.error,
      errorCode: failure.errorCode
    }).catch(() => {})
    automations += 1
  }

  // 2. Cancel active automatic workflow runs (schedule / event / a2a); leave owner-started runs untouched.
  const activePipeRuns = await runtime.pelagoPipelines
    ?.listRuns?.({ limit: 100 })
    .catch(() => [])
  for (const run of activePipeRuns ?? []) {
    if (
      (run.status === 'submitted' || run.status === 'working') &&
      AUTOMATIC_PIPELINE_TRIGGERS.has(run.triggerKind)
    ) {
      const canceled = await runtime.pelagoPipelines.engine
        .cancelRun(run.runId, reason)
        .catch(() => null)
      if (canceled) {
        pipelines += 1
      }
    }
  }

  // 3. Stop active background Look-around and Tidy-up sessions.
  try {
    const { stopActiveLookAroundRuns } = await import('../../bots/bot-look-around-runtime')
    lookAround = stopActiveLookAroundRuns(runtime)
  } catch {
    // Optional module in slim test harnesses.
  }
  try {
    const { stopActiveTidyUpRuns } = await import('../../bots/bot-memory-tidy-up-runtime')
    tidyUp = stopActiveTidyUpRuns(runtime)
  } catch {
    // Optional module in slim test harnesses.
  }

  return { automations, pipelines, lookAround, tidyUp }
}

async function waitForAutomationRunSettled(
  runtime: OrcaRuntimeService,
  automationId: string,
  runId: string,
  timeoutMs = SEQUENTIAL_WAIT_TIMEOUT_MS
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const found = (runtime.listAutomationRuns?.(automationId) ?? []).find((r) => r.id === runId)
    if (!found || isFinalAutomationRunStatus(found.status)) {
      return
    }
    if (await isRuntimeEmergencyStopped(runtime)) {
      return
    }
    await new Promise((resolve) => setTimeout(resolve, SEQUENTIAL_POLL_INTERVAL_MS))
  }
}

/**
 * Replays every held event, deferred ZTC event rule match, and overdue one-shot reminder strictly
 * ONE BY ONE in arrival order, waiting for each to settle before launching the next.
 * Halts immediately if Emergency Stop is re-activated mid-replay.
 */
export async function replayEmergencyStopHeldWorkSequentially(
  runtime: OrcaRuntimeService,
  options: {
    held?: CollectedHeldEmergencyWork
    now?: number
    waitTimeoutMs?: number
    onItemSettled?: (kind: 'event' | 'ztc_event' | 'once', id: string) => void
  } = {}
): Promise<number> {
  if (isRuntimeEmergencyStopReplaying(runtime)) {
    return 0
  }
  const now = options.now ?? Date.now()
  const work = options.held ?? (await collectEmergencyStopHeldWork(runtime, now))
  const guards = runtime.pelagoOrg?.automationGuards
  if (work.heldCount === 0) {
    const cleared = await guards?.setEmergencyStopReplaying?.(false).catch(() => null)
    if (cleared) {
      cacheRuntimeEmergencyStopState(runtime, cleared)
    }
    return 0
  }
  setRuntimeEmergencyStopReplaying(runtime, true)
  const marked = await guards?.setEmergencyStopReplaying?.(true).catch(() => null)
  if (marked) {
    cacheRuntimeEmergencyStopState(runtime, marked)
  }
  let replayed = 0
  let interruptedByShutdown = false
  try {
    // 1. Replay persisted deferred rows in strict (enqueuedAt, id) FIFO order.
    for (const row of work.deferredRows) {
      if (isHostShuttingDown()) {
        interruptedByShutdown = true
        break
      }
      if (await isRuntimeEmergencyStopped(runtime)) {
        break
      }
      if (row.reason === EMERGENCY_STOP_ZTC_EVENT_REASON) {
        let parsed: { ruleId?: string; envelope?: ZtcEventEnvelope } | null = null
        try {
          parsed = JSON.parse(row.eventJson) as { ruleId?: string; envelope?: ZtcEventEnvelope }
        } catch {
          parsed = null
        }
        const claimed = await guards?.markDeferredEventReplayed?.(row.id).catch(() => false)
        if (!claimed || !parsed?.ruleId || !parsed.envelope) {
          continue
        }
        const dispatches = await runtime.ztcEvents?.engine
          ?.replayDeferredRuleEvent?.(parsed.ruleId, parsed.envelope)
          .catch(() => [])
        for (const dsp of dispatches ?? []) {
          const pipeRunId =
            dsp.metadata && typeof dsp.metadata.runId === 'string' ? dsp.metadata.runId : null
          if (pipeRunId && runtime.pelagoPipelines?.engine?.waitForRun) {
            await runtime.pelagoPipelines.engine.waitForRun(pipeRunId).catch(() => null)
          }
        }
        replayed += 1
        options.onItemSettled?.('ztc_event', `deferred:${row.id}`)
        continue
      }
      if (row.reason === EMERGENCY_STOP_ONCE_REASON) {
        const run = await runtime.runOnceAutomationNow?.(row.automationId).catch(() => null)
        await guards?.markDeferredEventReplayed?.(row.id).catch(() => false)
        if (run) {
          await waitForAutomationRunSettled(runtime, row.automationId, run.id, options.waitTimeoutMs)
          replayed += 1
          options.onItemSettled?.('once', row.automationId)
        }
        continue
      }
      // Automation event trigger (`reason === 'emergencyStop'`)
      let parsedEvent: AutomationRunEvent | null = null
      try {
        parsedEvent = JSON.parse(row.eventJson) as AutomationRunEvent
      } catch {
        await guards?.markDeferredEventReplayed?.(row.id).catch(() => false)
        continue
      }
      let claimed = false
      const run = await runtime.runAutomationForEvent?.(row.automationId, parsedEvent, {
        replayDeferred: true,
        claimReplay: async () => {
          const ok = await guards?.markDeferredEventReplayed?.(row.id).catch(() => false)
          if (ok) {
            claimed = true
          }
          return Boolean(ok)
        }
      }).catch(() => null)
      if (claimed && run) {
        await waitForAutomationRunSettled(runtime, row.automationId, run.id, options.waitTimeoutMs)
        replayed += 1
        options.onItemSettled?.('event', `deferred:${row.id}`)
      }
    }

    // 2. Replay any overdue one-shot reminders that were not already in deferredRows, one by one.
    for (const auto of work.overdueOnceAutomations) {
      if (isHostShuttingDown()) {
        interruptedByShutdown = true
        break
      }
      if (await isRuntimeEmergencyStopped(runtime)) {
        break
      }
      const run = await runtime.runOnceAutomationNow?.(auto.id).catch(() => null)
      if (run) {
        await waitForAutomationRunSettled(runtime, auto.id, run.id, options.waitTimeoutMs)
        replayed += 1
        options.onItemSettled?.('once', auto.id)
      }
    }
  } finally {
    setRuntimeEmergencyStopReplaying(runtime, false)
    if (!interruptedByShutdown && !isHostShuttingDown()) {
      const cleared = await guards?.setEmergencyStopReplaying?.(false).catch(() => null)
      if (cleared) {
        cacheRuntimeEmergencyStopState(runtime, cleared)
      }
    }
    runtime.notifyAutomationsChanged?.({ reason: 'run' })
    runtime.notifyBotsChanged?.({ kinds: ['org', 'automations'] })
  }
  return replayed
}

export function resumeEmergencyStopReplayOnStartup(runtime: OrcaRuntimeService): Promise<number> {
  return resumePersistedEmergencyStopReplayOnStartup(runtime, (rt) =>
    replayEmergencyStopHeldWorkSequentially(rt)
  )
}
