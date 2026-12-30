// Concurrency & nesting-depth slot tracking and types for parallel `orca bot model run` child sessions.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import type {
  PelagoModelSpecialty,
  PelagoRoutableTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { InvalidArgumentError } from '../../runtime/rpc/core'
import type { ModelRouteResolution } from './pelago-model-router'

export const PELAGO_MAX_MODEL_RUN_DEPTH = 2
export const PELAGO_MAX_CONCURRENT_MODEL_RUNS = 3
const MAX_DEPTH_TRACKED = 1024

const sessionRunDepth = new Map<string, number>()
const callerOfRun = new Map<string, string>()
const childCreatedAt = new Map<string, number>()
const botActiveRuns = new Map<string, Set<string>>()

export function getModelRunDepth(sessionId: string | undefined): number {
  return sessionId ? (sessionRunDepth.get(sessionId) ?? 0) : 0
}

export function getActiveModelRunCount(botId: string): number {
  return botActiveRuns.get(botId)?.size ?? 0
}

export function recordChildDepth(
  sessionId: string,
  depth: number,
  callerSessionId?: string,
  createdAt = Date.now()
): void {
  if (sessionRunDepth.size >= MAX_DEPTH_TRACKED) {
    const oldest = sessionRunDepth.keys().next().value
    if (oldest !== undefined) {
      sessionRunDepth.delete(oldest)
      callerOfRun.delete(oldest)
      childCreatedAt.delete(oldest)
    }
  }
  sessionRunDepth.set(sessionId, depth)
  childCreatedAt.set(sessionId, createdAt)
  if (callerSessionId) {
    callerOfRun.set(sessionId, callerSessionId)
  }
}

/** True when `sessionId` was recorded as a child model subrun spawned by another session. */
export function hasSubrunCaller(sessionId: string): boolean {
  return callerOfRun.has(sessionId)
}

/** The chat of the main agent a sub-agent works for; the session itself when it is nobody's sub-agent. */
export function mainSessionOf(sessionId: string): string {
  let current = sessionId
  for (let depth = 0; depth < PELAGO_MAX_MODEL_RUN_DEPTH; depth += 1) {
    const caller = callerOfRun.get(current)
    if (!caller) {
      break
    }
    current = caller
  }
  return current
}

/** Returns `rootSessionId` plus descendant child model subruns created within the optional time window. */
export function descendantSessionsOf(
  rootSessionId: string,
  options?: { sinceMs?: number; untilMs?: number }
): string[] {
  if (!rootSessionId) {
    return []
  }
  const hasWindow = options?.sinceMs !== undefined || options?.untilMs !== undefined
  const visited = new Set<string>([rootSessionId])
  let added = true
  while (added) {
    added = false
    for (const [child, caller] of callerOfRun) {
      if (!visited.has(caller) || visited.has(child)) {
        continue
      }
      if (hasWindow) {
        const at = childCreatedAt.get(child)
        if (at === undefined) {
          continue
        }
        if (options?.sinceMs !== undefined && at < options.sinceMs) {
          continue
        }
        if (options?.untilMs !== undefined && at > options.untilMs) {
          continue
        }
      }
      visited.add(child)
      added = true
    }
  }
  return [...visited]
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
      `Nested \`pelago bot model run\` limit reached (maxDepth=${PELAGO_MAX_MODEL_RUN_DEPTH}). Handle this subtask directly.`
    )
  }
  let active = botActiveRuns.get(botId)
  if (!active) {
    active = new Set()
    botActiveRuns.set(botId, active)
  }
  if (active.size >= PELAGO_MAX_CONCURRENT_MODEL_RUNS) {
    throw new InvalidArgumentError(
      `Concurrent \`pelago bot model run\` limit reached (${PELAGO_MAX_CONCURRENT_MODEL_RUNS} active for this bot). Wait for a running subtask to finish.`
    )
  }
  active.add(childSessionId)
  recordChildDepth(childSessionId, depth, callerSessionId)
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
  providerId?: string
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
  runId?: string
  sessionId: string
  agent: BotAgent
  providerId?: string
  model?: string
  effort?: string
  tier: PelagoRoutableTier
  specialty?: PelagoModelSpecialty
  depth: number
  status: 'started' | 'completed' | 'failed' | 'timeout' | 'canceled'
  summary?: string
  modifiedFiles?: string[]
  durationMs: number
  escalatedFrom?: PelagoRoutableTier
  fallbackUsed: boolean
  cappedByExternal: boolean
  permissionSteppedDown: boolean
  autoNotify?: boolean
  warning?: string
}

export function formatSubrunResult(args: {
  runId?: string
  sessionId: string
  decision: ModelRouteResolution
  depth: number
  status: BotModelSubrunResult['status']
  startedAt: number
  botPermissionMode?: Bot['permissionMode']
  summary?: string
  modifiedFiles?: string[]
  escalatedFrom?: PelagoRoutableTier
  fallbackUsed?: boolean
  autoNotify?: boolean
}): BotModelSubrunResult {
  const { decision } = args
  const summary =
    args.summary !== undefined
      ? args.summary
      : args.status === 'started' && args.autoNotify
        ? `Started async model subtask ${args.runId ?? args.sessionId}. Pelago will notify you automatically when it finishes.`
        : undefined
  return {
    ...(args.runId ? { runId: args.runId } : {}),
    sessionId: args.sessionId,
    agent: decision.agent,
    ...(decision.providerId ? { providerId: decision.providerId } : {}),
    ...(decision.model ? { model: decision.model } : {}),
    ...(decision.effort ? { effort: decision.effort } : {}),
    tier: decision.tier,
    ...(decision.specialty ? { specialty: decision.specialty } : {}),
    depth: args.depth,
    status: args.status,
    ...(summary !== undefined ? { summary } : {}),
    ...(args.modifiedFiles !== undefined ? { modifiedFiles: args.modifiedFiles } : {}),
    durationMs: Date.now() - args.startedAt,
    ...(args.escalatedFrom ? { escalatedFrom: args.escalatedFrom } : {}),
    fallbackUsed: args.fallbackUsed ?? decision.fallbackUsed,
    cappedByExternal: decision.cappedByExternal,
    permissionSteppedDown:
      decision.permissionStepDownRequired && args.botPermissionMode === 'full-access',
    ...(args.autoNotify ? { autoNotify: true } : {}),
    ...(decision.warning ? { warning: decision.warning } : {})
  }
}
