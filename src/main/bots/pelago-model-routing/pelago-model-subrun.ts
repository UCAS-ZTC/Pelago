// Parallel child-session runner for `orca bot model run`: preserves caller KV prompt cache, enforces
// maxDepth=2 and maxConcurrentModelRuns=3, steps down permissions outside allowlist, and supports 1-step escalation.
import { randomUUID } from 'node:crypto'
import { formatModelRegistryKey } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import {
  clampTier,
  compareRoutableTiers,
  stepUpTier,
  type EffectivePelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { isNonEscalatableErrorText } from './pelago-auto-escalation'
import type { ModelRouteResolution } from './pelago-model-router'
import { resolveBotModelRouteRuntime } from './pelago-model-router-runtime'
import {
  isDirectHttpSubrunEligible,
  settleSubrunAttempt
} from './pelago-model-subrun-http'
import {
  launchSingleSubrun,
  readCallerSubrunContextBlock
} from './pelago-model-subrun-io'
import {
  failTrackedAsyncSubrun,
  finishTrackedSubrun,
  inferSubAgentTaskKind,
  launchDetachedAsyncSubrun,
  startTrackedSubrun,
  waitAndStopSubrunChild
} from './pelago-model-subrun-lifecycle'
import { isSubrunCanceled, updateSubrunChildSession } from './pelago-model-subrun-registry'
import {
  acquireModelRunSlot,
  formatSubrunResult,
  recordChildDepth,
  type BotModelSubrunInput,
  type BotModelSubrunResult
} from './pelago-model-subrun-slots'
import {
  markTrackedModelSubrunSession,
  recordSubrunModelUsageSafe
} from './pelago-model-usage-recorder'

export {
  acquireModelRunSlot,
  getActiveModelRunCount,
  getModelRunDepth,
  PELAGO_MAX_CONCURRENT_MODEL_RUNS,
  PELAGO_MAX_MODEL_RUN_DEPTH,
  type BotModelSubrunInput,
  type BotModelSubrunResult
} from './pelago-model-subrun-slots'

const SYNC_WAIT_TIMEOUT_MS = 180_000
/** Work with tools takes longer than an answer; a wait for the owner's yes is not counted. */
const TOOL_WAIT_TIMEOUT_MS = 10 * 60 * 1_000
const ASYNC_WAIT_TIMEOUT_MS = 10 * 60 * 1_000

async function settleSubrunWithOptionalEscalation(args: {
  runtime: OrcaRuntimeService
  runId: string
  batchKey: string | null
  signal: AbortSignal
  input: BotModelSubrunInput
  decision: ModelRouteResolution
  effective: EffectivePelagoModelPolicy
  contextBlock: string | null
  childSessionId: string
  inputChars: number
  depth: number
  startedAt: number
  timeoutMs: number
}): Promise<BotModelSubrunResult> {
  const { runtime, runId, batchKey, signal, input, decision, effective, contextBlock, childSessionId, inputChars } = args
  const done = await settleSubrunAttempt({
    runtime,
    input,
    decision,
    contextBlock,
    sessionId: childSessionId,
    timeoutMs: args.timeoutMs,
    signal,
    waitAndStop: () => waitAndStopSubrunChild(runtime, childSessionId, args.timeoutMs, signal)
  })
  await recordSubrunModelUsageSafe({
    bot: input.bot,
    sessionId: childSessionId,
    agent: decision.agent,
    model: decision.model,
    tier: decision.tier,
    inputChars,
    outputChars: done.summary.length,
    isOwner: input.isOwner
  })
  const escalationPermitted = input.isOwner
    ? (input.escalateOnFailure ?? effective.escalateOnFailure) === true
    : effective.escalateOnFailure === true && input.escalateOnFailure !== false
  if (
    done.status === 'failed' &&
    !signal.aborted &&
    !isSubrunCanceled(runId) &&
    escalationPermitted &&
    effective.routingMode !== 'fixed' &&
    !decision.cappedByBudget &&
    !isNonEscalatableErrorText(done.summary)
  ) {
    const nextRaw = stepUpTier(decision.tier)
    const ceiling = input.actsForOwner
      ? effective.maxTier
      : clampTier(effective.externalMaxTier, effective.maxTier)
    if (nextRaw && clampTier(nextRaw, ceiling) === nextRaw && nextRaw !== decision.tier) {
      try {
        const excludeKeys = decision.model
          ? new Set([
              formatModelRegistryKey(
                decision.agent,
                decision.model,
                decision.providerId
              ).toLowerCase()
            ])
          : undefined
        const retryRoute = await resolveBotModelRouteRuntime(runtime, input.bot, {
          tier: nextRaw,
          specialty: input.specialty,
          requiresTools: input.requiresTools,
          allowHttpDirect: input.requiresTools === false,
          actsForOwner: input.actsForOwner,
          ...(excludeKeys ? { excludeKeys } : {})
        })
        if (compareRoutableTiers(retryRoute.decision.tier, decision.tier) <= 0) {
          throw new Error('Escalation could not step up above initial tier.')
        }
        const retrySessionId = randomUUID()
        markTrackedModelSubrunSession(retrySessionId)
        recordChildDepth(retrySessionId, args.depth, input.callerSessionId)
        await updateSubrunChildSession(runId, retrySessionId, {
          agent: retryRoute.decision.agent,
          providerId: retryRoute.decision.providerId ?? null,
          model: retryRoute.decision.model ?? null,
          tier: retryRoute.decision.tier
        })
        const retryDone = await settleSubrunAttempt({
          runtime,
          input,
          decision: retryRoute.decision,
          contextBlock,
          sessionId: retrySessionId,
          timeoutMs: args.timeoutMs,
          signal,
          routingSource: 'escalation',
          launchSession: () =>
            launchSingleSubrun(runtime, input, retryRoute.decision, contextBlock, retrySessionId),
          waitAndStop: () => waitAndStopSubrunChild(runtime, retrySessionId, args.timeoutMs, signal)
        })
        await recordSubrunModelUsageSafe({
          bot: input.bot,
          sessionId: retrySessionId,
          agent: retryRoute.decision.agent,
          model: retryRoute.decision.model,
          tier: retryRoute.decision.tier,
          inputChars,
          outputChars: retryDone.summary.length,
          isOwner: input.isOwner,
          routingSource: 'escalation'
        })
        const escalatedResult = formatSubrunResult({
          runId,
          sessionId: retrySessionId,
          decision: retryRoute.decision,
          depth: args.depth,
          status: retryDone.status,
          startedAt: args.startedAt,
          botPermissionMode: input.bot.permissionMode,
          summary: retryDone.summary,
          modifiedFiles: retryDone.modifiedFiles,
          escalatedFrom: decision.tier,
          fallbackUsed: true
        })
        await finishTrackedSubrun({ runtime, runId, batchKey, input, result: escalatedResult })
        return escalatedResult
      } catch {
        // Fall back to reporting attempt 1's failure result instead of rejecting with an unhandled error.
      }
    }
  }

  const finalResult = formatSubrunResult({
    runId,
    sessionId: childSessionId,
    decision,
    depth: args.depth,
    status: done.status,
    startedAt: args.startedAt,
    botPermissionMode: input.bot.permissionMode,
    summary: done.summary,
    modifiedFiles: done.modifiedFiles
  })
  await finishTrackedSubrun({ runtime, runId, batchKey, input, result: finalResult })
  return finalResult
}

/** Runs an isolated parallel child session for a bot using the routed tier/specialty/model. */
export async function executeBotModelSubrun(
  runtime: OrcaRuntimeService,
  input: BotModelSubrunInput
): Promise<BotModelSubrunResult> {
  const startedAt = Date.now()
  // An employee that names no model leaves it to the rules of its department and company for this kind of work.
  const named =
    input.tier ?? input.specialty ?? input.agent ?? input.providerId ?? input.model ?? undefined
  const { decision, effective } = await resolveBotModelRouteRuntime(runtime, input.bot, {
    ...(named === undefined ? { taskKind: inferSubAgentTaskKind(input.prompt) } : {}),
    tier: input.tier,
    specialty: input.specialty,
    agent: input.agent,
    providerId: input.providerId,
    model: input.model,
    effort: input.effort,
    requiresTools: input.requiresTools,
    allowHttpDirect: input.requiresTools === false,
    actsForOwner: input.actsForOwner
  })
  if (!input.isOwner && effective.routingMode === 'fixed') {
    throw new InvalidArgumentError(
      'Autonomous model subtasks are disabled for this bot (routingMode is "fixed").'
    )
  }
  const safeCwd = input.cwd?.trim()
  if (safeCwd && /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(safeCwd)) {
    throw new InvalidArgumentError('cwd cannot contain parent-directory traversal segments (..).')
  }
  const contextBlock =
    input.context === 'summary'
      ? await readCallerSubrunContextBlock(runtime, input.callerSessionId).catch(() => null)
      : null

  const childSessionId = randomUUID()
  markTrackedModelSubrunSession(childSessionId)
  const slot = acquireModelRunSlot(input.bot.id, childSessionId, input.callerSessionId)
  const inputChars = input.prompt.length + (contextBlock?.length ?? 0)
  let asyncSlotHandedOff = false
  const tracked = await startTrackedSubrun({ runtime, input, decision, childSessionId, startedAt })

  try {
    if (!isDirectHttpSubrunEligible(input, decision)) {
      await launchSingleSubrun(runtime, input, decision, contextBlock, childSessionId)
    }
    const settleBase = {
      runtime,
      runId: tracked.runId,
      batchKey: tracked.batchKey,
      signal: tracked.controller.signal,
      input,
      decision,
      effective,
      contextBlock,
      childSessionId,
      inputChars,
      depth: slot.depth,
      startedAt
    }
    if (input.async) {
      asyncSlotHandedOff = true
      launchDetachedAsyncSubrun({
        run: () => settleSubrunWithOptionalEscalation({ ...settleBase, timeoutMs: ASYNC_WAIT_TIMEOUT_MS }),
        releaseSlot: () => slot.release(),
        runtime,
        runId: tracked.runId,
        batchKey: tracked.batchKey,
        input,
        decision,
        childSessionId,
        inputChars
      })
      return formatSubrunResult({
        runId: tracked.runId,
        sessionId: childSessionId,
        decision,
        depth: slot.depth,
        status: 'started',
        startedAt,
        botPermissionMode: input.bot.permissionMode,
        autoNotify: true
      })
    }
    return await settleSubrunWithOptionalEscalation({
      ...settleBase,
      timeoutMs: input.requiresTools === false ? SYNC_WAIT_TIMEOUT_MS : TOOL_WAIT_TIMEOUT_MS
    })
  } catch (err) {
    if (!asyncSlotHandedOff) {
      const msg = err instanceof Error ? err.message : 'Failed to start subrun.'
      await failTrackedAsyncSubrun({
        runtime,
        runId: tracked.runId,
        batchKey: tracked.batchKey,
        input,
        decision,
        errorMessage: msg
      }).catch(() => undefined)
    }
    throw err
  } finally {
    if (!asyncSlotHandedOff) {
      slot.release()
    }
  }
}
