// Parallel child-session runner for `orca bot model run`: preserves caller KV prompt cache, enforces
// maxDepth=2 and maxConcurrentModelRuns=3, steps down permissions outside allowlist, and supports 1-step escalation.
import { randomUUID } from 'node:crypto'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { botOnSetup } from '../../../shared/bots/bot-agent-setup'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import { clampTier, stepUpTier } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type {
  PelagoModelSpecialty,
  PelagoRoutableTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { rememberSessionTurnRouting } from '../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import { stopChat } from '../../external-conversations/external-conversation-chat'
import type { BotConversationActsFor } from '../../runtime/orchestration/db/bot-requests/bot-conversation-acts-for-store'
import { startBotSession } from '../bot-chat-session'
import { requireStructuredHost } from '../bot-structured-host'
import type { ModelRouteResolution } from './pelago-model-router'
import { resolveBotModelRouteRuntime } from './pelago-model-router-runtime'
import {
  appendCallerSubrunNotice,
  readCallerSubrunContextBlock,
  waitForSubrunCompletion
} from './pelago-model-subrun-io'

export const PELAGO_MAX_MODEL_RUN_DEPTH = 2
export const PELAGO_MAX_CONCURRENT_MODEL_RUNS = 3
const SYNC_WAIT_TIMEOUT_MS = 180_000
const MAX_DEPTH_TRACKED = 1024

const sessionRunDepth = new Map<string, number>()
const botActiveRuns = new Map<string, Set<string>>()

export function getModelRunDepth(sessionId: string | undefined): number {
  return sessionId ? (sessionRunDepth.get(sessionId) ?? 0) : 0
}

export function getActiveModelRunCount(botId: string): number {
  return botActiveRuns.get(botId)?.size ?? 0
}

/** Acquires a concurrency + nesting-depth slot for a bot subrun; returns a release handle or throws. */
export function acquireModelRunSlot(
  botId: string,
  childSessionId: string,
  callerSessionId?: string
): { depth: number; release: () => void } {
  const depth = getModelRunDepth(callerSessionId) + 1
  if (depth > PELAGO_MAX_MODEL_RUN_DEPTH) {
    throw new InvalidArgumentError(
      `Nested \`orca bot model run\` limit reached (maxDepth=${PELAGO_MAX_MODEL_RUN_DEPTH}). Handle this subtask directly.`
    )
  }
  let active = botActiveRuns.get(botId)
  if (!active) {
    active = new Set()
    botActiveRuns.set(botId, active)
  }
  if (active.size >= PELAGO_MAX_CONCURRENT_MODEL_RUNS) {
    throw new InvalidArgumentError(
      `Concurrent \`orca bot model run\` limit reached (${PELAGO_MAX_CONCURRENT_MODEL_RUNS} active for this bot). Wait for a running subtask to finish.`
    )
  }
  active.add(childSessionId)
  if (sessionRunDepth.size >= MAX_DEPTH_TRACKED) {
    const oldest = sessionRunDepth.keys().next().value
    if (oldest !== undefined) {
      sessionRunDepth.delete(oldest)
    }
  }
  sessionRunDepth.set(childSessionId, depth)
  let released = false
  return {
    depth,
    release: () => {
      if (released) {
        return
      }
      released = true
      const set = botActiveRuns.get(botId)
      set?.delete(childSessionId)
      if (set && set.size === 0) {
        botActiveRuns.delete(botId)
      }
    }
  }
}

export type BotModelSubrunInput = {
  bot: Bot
  isOwner?: boolean
  callerSessionId?: string
  actsForOwner: boolean
  tier?: PelagoRoutableTier
  specialty?: PelagoModelSpecialty
  agent?: BotAgent
  model?: string
  effort?: string
  cwd?: string
  async?: boolean
  context?: 'none' | 'summary'
  requiresTools?: boolean
  escalateOnFailure?: boolean
  reason?: string
  prompt: string
}

export type BotModelSubrunResult = {
  sessionId: string
  agent: BotAgent
  model?: string
  effort?: string
  tier: PelagoRoutableTier
  specialty?: PelagoModelSpecialty
  depth: number
  status: 'started' | 'completed' | 'failed' | 'timeout'
  summary?: string
  modifiedFiles?: string[]
  durationMs: number
  escalatedFrom?: PelagoRoutableTier
  fallbackUsed: boolean
  cappedByExternal: boolean
  permissionSteppedDown: boolean
  warning?: string
}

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
  // Pre-seed founding fence 1 and first spawn fence 2 before launch so attribution catches the first turn.
  rememberSessionTurnRouting(childSessionId, decision.agent, routingMeta, 1)
  rememberSessionTurnRouting(childSessionId, decision.agent, routingMeta, 2)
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
    rememberSessionTurnRouting(childSessionId, decision.agent, routingMeta, liveFence)
  }
}

function recordChildDepth(sessionId: string, depth: number): void {
  if (sessionRunDepth.size >= MAX_DEPTH_TRACKED) {
    const oldest = sessionRunDepth.keys().next().value
    if (oldest !== undefined) {
      sessionRunDepth.delete(oldest)
    }
  }
  sessionRunDepth.set(sessionId, depth)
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
  const slot = acquireModelRunSlot(input.bot.id, childSessionId, input.callerSessionId)
  const permissionSteppedDown =
    decision.permissionStepDownRequired && input.bot.permissionMode === 'full-access'
  let asyncSlotHandedOff = false

  try {
    await launchSingleSubrun(runtime, input, decision, contextBlock, childSessionId)
    const modelTag = `${decision.agent}${decision.model ? `/${decision.model}` : ''}`
    if (input.async) {
      asyncSlotHandedOff = true
      void waitForSubrunCompletion(runtime, childSessionId, SYNC_WAIT_TIMEOUT_MS)
        .then(async (done) => {
          if (done.status === 'timeout') {
            const host = await requireStructuredHost(runtime).catch(() => null)
            await stopChat(host, { sessionId: childSessionId }).catch(() => undefined)
          }
          const filesHint =
            done.modifiedFiles.length > 0 ? ` · ${done.modifiedFiles.length} files` : ''
          await appendCallerSubrunNotice(
            runtime,
            input.callerSessionId,
            `[Model subtask ${done.status}] ${modelTag} (${decision.tier})${filesHint}`,
            done.summary
          )
        })
        .catch(() => undefined)
        .finally(() => slot.release())
      return {
        sessionId: childSessionId,
        agent: decision.agent,
        ...(decision.model ? { model: decision.model } : {}),
        ...(decision.effort ? { effort: decision.effort } : {}),
        tier: decision.tier,
        ...(decision.specialty ? { specialty: decision.specialty } : {}),
        depth: slot.depth,
        status: 'started',
        durationMs: Date.now() - startedAt,
        fallbackUsed: decision.fallbackUsed,
        cappedByExternal: decision.cappedByExternal,
        permissionSteppedDown,
        ...(decision.warning ? { warning: decision.warning } : {})
      }
    }

    const done = await waitForSubrunCompletion(runtime, childSessionId, SYNC_WAIT_TIMEOUT_MS)
    if (done.status === 'timeout') {
      const host = await requireStructuredHost(runtime).catch(() => null)
      await stopChat(host, { sessionId: childSessionId }).catch(() => undefined)
    }
    const shouldEscalate =
      done.status === 'failed' &&
      (input.escalateOnFailure ?? effective.escalateOnFailure) === true
    if (shouldEscalate) {
      const nextRaw = stepUpTier(decision.tier)
      const ceiling = input.actsForOwner
        ? effective.maxTier
        : clampTier(effective.externalMaxTier, effective.maxTier)
      if (nextRaw && clampTier(nextRaw, ceiling) === nextRaw && nextRaw !== decision.tier) {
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
        // Track nesting depth on the escalated retry session so it cannot bypass `maxDepth=2`.
        recordChildDepth(retrySessionId, slot.depth)
        await launchSingleSubrun(runtime, input, retryRoute.decision, contextBlock, retrySessionId)
        const retryDone = await waitForSubrunCompletion(
          runtime,
          retrySessionId,
          SYNC_WAIT_TIMEOUT_MS
        )
        const retryTag = `${retryRoute.decision.agent}${retryRoute.decision.model ? `/${retryRoute.decision.model}` : ''}`
        await appendCallerSubrunNotice(
          runtime,
          input.callerSessionId,
          `[Model subtask ${retryDone.status} · escalated ${decision.tier}→${retryRoute.decision.tier}] ${retryTag}`,
          retryDone.summary
        )
        return {
          sessionId: retrySessionId,
          agent: retryRoute.decision.agent,
          ...(retryRoute.decision.model ? { model: retryRoute.decision.model } : {}),
          ...(retryRoute.decision.effort ? { effort: retryRoute.decision.effort } : {}),
          tier: retryRoute.decision.tier,
          ...(retryRoute.decision.specialty ? { specialty: retryRoute.decision.specialty } : {}),
          depth: slot.depth,
          status: retryDone.status,
          summary: retryDone.summary,
          modifiedFiles: retryDone.modifiedFiles,
          durationMs: Date.now() - startedAt,
          escalatedFrom: decision.tier,
          fallbackUsed: true,
          cappedByExternal: retryRoute.decision.cappedByExternal,
          permissionSteppedDown:
            retryRoute.decision.permissionStepDownRequired &&
            input.bot.permissionMode === 'full-access',
          ...(retryRoute.decision.warning ? { warning: retryRoute.decision.warning } : {})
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
    return {
      sessionId: childSessionId,
      agent: decision.agent,
      ...(decision.model ? { model: decision.model } : {}),
      ...(decision.effort ? { effort: decision.effort } : {}),
      tier: decision.tier,
      ...(decision.specialty ? { specialty: decision.specialty } : {}),
      depth: slot.depth,
      status: done.status,
      summary: done.summary,
      modifiedFiles: done.modifiedFiles,
      durationMs: Date.now() - startedAt,
      fallbackUsed: decision.fallbackUsed,
      cappedByExternal: decision.cappedByExternal,
      permissionSteppedDown,
      ...(decision.warning ? { warning: decision.warning } : {})
    }
  } finally {
    if (!asyncSlotHandedOff) {
      slot.release()
    }
  }
}
