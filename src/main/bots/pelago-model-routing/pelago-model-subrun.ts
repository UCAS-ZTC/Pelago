// Parallel child-session runner for `orca bot model run`: preserves caller KV prompt cache, enforces
// maxDepth=2 and maxConcurrentModelRuns=3, steps down permissions outside allowlist, and supports 1-step escalation.
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import { botOnSetup } from '../../../shared/bots/bot-agent-setup'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import {
  clampTier,
  stepUpTier,
  type EffectivePelagoModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { rememberSessionTurnRouting } from '../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import type { BotConversationActsFor } from '../../runtime/orchestration/db/bot-requests/bot-conversation-acts-for-store'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { startBotSession } from '../bot-chat-session'
import { requireStructuredHost } from '../bot-structured-host'
import type { ModelRouteResolution } from './pelago-model-router'
import { resolveBotModelRouteRuntime } from './pelago-model-router-runtime'
import {
  appendCallerSubrunNotice,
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

const SYNC_WAIT_TIMEOUT_MS = 180_000
const ASYNC_WAIT_TIMEOUT_MS = 10 * 60 * 1_000

async function launchSingleSubrun(
  runtime: OrcaRuntimeService,
  input: BotModelSubrunInput,
  decision: ModelRouteResolution,
  contextBlock: string | null,
  childSessionId: string
): Promise<void> {
  const launchOpts = {
    ...(decision.model ? { model: decision.model } : {}),
    ...(decision.effort ? { options: { effort: decision.effort } } : {})
  }
  const baseBot = botOnSetup(
    input.bot,
    Object.keys(launchOpts).length > 0
      ? { agent: decision.agent, launch: launchOpts }
      : { agent: decision.agent }
  )
  const syntheticBot: Bot =
    decision.permissionStepDownRequired && baseBot.permissionMode === 'full-access'
      ? { ...baseBot, permissionMode: 'ask' }
      : baseBot
  const safeCwd = input.cwd?.trim()
  if (safeCwd && /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(safeCwd)) {
    throw new InvalidArgumentError('cwd cannot contain parent-directory traversal segments (..).')
  }
  const parts = [
    contextBlock,
    safeCwd ? `[Requested working directory: ${inlineUntrusted(safeCwd, 300)}]` : null,
    input.prompt
  ].filter(Boolean)
  const actsFor: BotConversationActsFor = input.actsForOwner
    ? { actsFor: [...OWNER_ACTS_FOR] }
    : { actsFor: [{ kind: 'unknown' }] }
  const routingMeta = {
    tier: decision.tier,
    routingSource: (input.isOwner ? 'user' : 'bot-self') as 'user' | 'bot-self',
    routingReason: input.reason ?? `model run (${decision.tier})`
  }
  // Pre-seed founding fences 1 & 2 (sticky across initial admission, without deleting sibling fence).
  rememberSessionTurnRouting(childSessionId, decision.agent, routingMeta, 1, {
    stickyForTurn: true,
    keepOtherFences: true
  })
  rememberSessionTurnRouting(childSessionId, decision.agent, routingMeta, 2, {
    stickyForTurn: true,
    keepOtherFences: true
  })
  await startBotSession(runtime, syntheticBot, {
    sessionId: childSessionId,
    background: true,
    actsFor,
    message: { text: parts.join('\n\n'), clientMessageId: `pelago-subrun-msg:${randomUUID()}` }
  })
  const liveFence = (await requireStructuredHost(runtime).catch(() => null))?.deps.store.getRecord(
    childSessionId
  )?.lease.runtimeFence
  if (liveFence !== undefined && liveFence !== 1 && liveFence !== 2) {
    rememberSessionTurnRouting(childSessionId, decision.agent, routingMeta, liveFence, {
      stickyForTurn: true,
      keepOtherFences: true
    })
  }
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
  const modelTag = `${decision.agent}${decision.model ? `/${decision.model}` : ''}`
  const done = await waitForSubrunCompletion(runtime, childSessionId, args.timeoutMs)
  await stopSubrunIfTimedOut(runtime, childSessionId, done.status)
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
  const shouldEscalate = done.status === 'failed' && escalationPermitted && !decision.cappedByBudget
  if (shouldEscalate) {
    const nextRaw = stepUpTier(decision.tier)
    const ceiling = input.actsForOwner
      ? effective.maxTier
      : clampTier(effective.externalMaxTier, effective.maxTier)
    if (nextRaw && clampTier(nextRaw, ceiling) === nextRaw && nextRaw !== decision.tier) {
      try {
        const excludeKeys = decision.model
          ? new Set([`${decision.agent}::${decision.model}`.toLowerCase()])
          : undefined
        const retryRoute = await resolveBotModelRouteRuntime(runtime, input.bot, {
          tier: nextRaw,
          specialty: input.specialty,
          requiresTools: input.requiresTools,
          actsForOwner: input.actsForOwner,
          ...(excludeKeys ? { excludeKeys } : {})
        })
        const retrySessionId = randomUUID()
        markTrackedModelSubrunSession(retrySessionId)
        recordChildDepth(retrySessionId, args.depth)
        await launchSingleSubrun(runtime, input, retryRoute.decision, contextBlock, retrySessionId)
        const retryDone = await waitForSubrunCompletion(runtime, retrySessionId, args.timeoutMs)
        await stopSubrunIfTimedOut(runtime, retrySessionId, retryDone.status)
        await recordSubrunModelUsageSafe({
          bot: input.bot,
          sessionId: retrySessionId,
          agent: retryRoute.decision.agent,
          model: retryRoute.decision.model,
          tier: retryRoute.decision.tier,
          inputChars,
          outputChars: retryDone.summary.length,
          routingSource: 'fallback'
        })
        const retryTag = `${retryRoute.decision.agent}${retryRoute.decision.model ? `/${retryRoute.decision.model}` : ''}`
        await appendCallerSubrunNotice(
          runtime,
          input.callerSessionId,
          `[Model subtask ${retryDone.status} · escalated ${decision.tier}→${retryRoute.decision.tier}] ${retryTag}`,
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
    `[Model subtask ${done.status}] ${modelTag} (${decision.tier})${filesHint}`,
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
  const { decision, effective } = await resolveBotModelRouteRuntime(runtime, input.bot, {
    tier: input.tier,
    specialty: input.specialty,
    agent: input.agent,
    model: input.model,
    effort: input.effort,
    requiresTools: input.requiresTools,
    actsForOwner: input.actsForOwner
  })
  if (!input.isOwner && effective.routingMode === 'fixed') {
    throw new InvalidArgumentError(
      'Autonomous model subtasks are disabled for this bot (routingMode is "fixed").'
    )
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
    await launchSingleSubrun(runtime, input, decision, contextBlock, childSessionId)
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
      const modelTag = `${decision.agent}${decision.model ? `/${decision.model}` : ''}`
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
            `[Model subtask failed] ${modelTag} (${decision.tier})`,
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
      timeoutMs: SYNC_WAIT_TIMEOUT_MS
    })
  } finally {
    if (!asyncSlotHandedOff) {
      slot.release()
    }
  }
}
