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
import { inferLocalTaskHint } from '../../../shared/ztc-bots/pelago-model-policy-hints'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { isNonEscalatableErrorText } from './pelago-auto-escalation'
import type { ModelRouteResolution } from './pelago-model-router'
import { resolveBotModelRouteRuntime } from './pelago-model-router-runtime'
import {
  formatSubrunModelTag,
  isDirectHttpSubrunEligible,
  settleSubrunAttempt
} from './pelago-model-subrun-http'
import {
  appendCallerSubrunNotice,
  launchSingleSubrun,
  readCallerSubrunContextBlock,
  stopSubrunIfTimedOut,
  waitForSubrunCompletion
} from './pelago-model-subrun-io'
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

function inferSubAgentTaskKind(prompt: string): 'delegation_code' | 'delegation_general' {
  const specialty = inferLocalTaskHint({ text: prompt })?.specialty
  return specialty === 'coding' || specialty === 'debugging'
    ? 'delegation_code'
    : 'delegation_general'
}

const SYNC_WAIT_TIMEOUT_MS = 180_000
/** Work with tools takes longer than an answer; a wait for the owner's yes is not counted. */
const TOOL_WAIT_TIMEOUT_MS = 10 * 60 * 1_000
const ASYNC_WAIT_TIMEOUT_MS = 10 * 60 * 1_000

async function waitAndStopChild(runtime: OrcaRuntimeService, sessionId: string, timeoutMs: number) {
  const done = await waitForSubrunCompletion(runtime, sessionId, timeoutMs)
  await stopSubrunIfTimedOut(runtime, sessionId, done.status)
  return done
}

async function settleSubrunWithOptionalEscalation(args: {
  runtime: OrcaRuntimeService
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
  const { runtime, input, decision, effective, contextBlock, childSessionId, inputChars } = args
  const modelTag = formatSubrunModelTag(decision)
  const done = await settleSubrunAttempt({
    runtime,
    input,
    decision,
    contextBlock,
    sessionId: childSessionId,
    timeoutMs: args.timeoutMs,
    waitAndStop: () => waitAndStopChild(runtime, childSessionId, args.timeoutMs)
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
        const retryDone = await settleSubrunAttempt({
          runtime,
          input,
          decision: retryRoute.decision,
          contextBlock,
          sessionId: retrySessionId,
          timeoutMs: args.timeoutMs,
          routingSource: 'escalation',
          launchSession: () =>
            launchSingleSubrun(runtime, input, retryRoute.decision, contextBlock, retrySessionId),
          waitAndStop: () => waitAndStopChild(runtime, retrySessionId, args.timeoutMs)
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
        await appendCallerSubrunNotice(
          runtime,
          input.callerSessionId,
          `[Model subtask ${retryDone.status} · escalated] ${formatSubrunModelTag(retryRoute.decision)}`,
          retryDone.summary
        )
        return formatSubrunResult({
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
      } catch {
        // Fall back to reporting attempt 1's failure result instead of rejecting with an unhandled error.
      }
    }
  }

  const filesHint = done.modifiedFiles.length > 0 ? ` · ${done.modifiedFiles.length} files` : ''
  await appendCallerSubrunNotice(
    runtime,
    input.callerSessionId,
    `[Model subtask ${done.status}] ${modelTag}${filesHint}`,
    done.summary
  )
  return formatSubrunResult({
    sessionId: childSessionId,
    decision,
    depth: args.depth,
    status: done.status,
    startedAt: args.startedAt,
    botPermissionMode: input.bot.permissionMode,
    summary: done.summary,
    modifiedFiles: done.modifiedFiles
  })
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

  try {
    if (!isDirectHttpSubrunEligible(input, decision)) {
      await launchSingleSubrun(runtime, input, decision, contextBlock, childSessionId)
    }
    const settleBase = {
      runtime,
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
      const modelTag = formatSubrunModelTag(decision)
      void settleSubrunWithOptionalEscalation({ ...settleBase, timeoutMs: ASYNC_WAIT_TIMEOUT_MS })
        .catch(async (err: unknown) => {
          const msg = err instanceof Error ? err.message : 'Unexpected subrun monitor error.'
          await recordSubrunModelUsageSafe({
            bot: input.bot,
            sessionId: childSessionId,
            agent: decision.agent,
            model: decision.model,
            tier: decision.tier,
            inputChars,
            outputChars: 0,
            isOwner: input.isOwner
          })
          await appendCallerSubrunNotice(
            runtime,
            input.callerSessionId,
            `[Model subtask failed] ${modelTag}`,
            msg
          ).catch(() => undefined)
        })
        .finally(() => slot.release())
      return formatSubrunResult({
        sessionId: childSessionId,
        decision,
        depth: slot.depth,
        status: 'started',
        startedAt,
        botPermissionMode: input.bot.permissionMode
      })
    }
    return await settleSubrunWithOptionalEscalation({
      ...settleBase,
      timeoutMs: input.requiresTools === false ? SYNC_WAIT_TIMEOUT_MS : TOOL_WAIT_TIMEOUT_MS
    })
  } finally {
    if (!asyncSlotHandedOff) {
      slot.release()
    }
  }
}
