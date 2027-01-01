// Per-session failover attempt window state & failed Model Fabric target resolution helpers.
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { BoundedMap } from '../../../shared/collections/bounded-map'
import { formatModelRegistryKey } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import { resolveEffectiveRecordModelFabric } from '../../model-fabric/model-fabric-usage-costing'
import {
  parsePelagoDirectModelOptionId,
  readHostGlobalDefaultModelFabric
} from '../../pelago-direct/pelago-direct-model-catalog'
import { modelRouteProviderScope } from './pelago-model-router'

export const MAX_FAILOVER_PER_TURN = 2
const FAILOVER_WINDOW_MS = 15 * 60 * 1000
const MAX_TRACKED_SESSIONS = 1024
const MAX_FIXED_SESSIONS = 1024

export type FailoverEntry = {
  ts: number
  agent?: BotAgent
  providerScope?: string
  modelKey?: string
}

const sessionFailovers = new Map<string, FailoverEntry[]>()
export const inFlightFailovers = new Set<string>()
/** Chats of workflow steps whose model the owner named: nothing takes its place. */
const sessionsWithFixedModel = new BoundedMap<string, true>({ maxEntries: MAX_FIXED_SESSIONS })

export function keepModelOfSession(sessionId: string): void {
  sessionsWithFixedModel.set(sessionId, true)
}

export type NextModel = { agent: BotAgent; providerId?: string; model?: string }
const nextModels = new BoundedMap<string, NextModel>({ maxEntries: MAX_FIXED_SESSIONS })

/** The model that took over in the chat, for the record of what was done there. */
export function rememberNextModel(sessionId: string, model: NextModel): void {
  nextModels.set(sessionId, model)
}

/** As workflow steps write it: `service@model`, or the model of the program's own account. */
export function nextModelOfSession(sessionId: string): string | null {
  const next = nextModels.peek(sessionId)
  if (!next) {
    return null
  }
  return next.providerId && next.model ? `${next.providerId}@${next.model}` : (next.model ?? next.agent)
}

export const isModelOfSessionFixed = (sessionId: string): boolean =>
  sessionsWithFixedModel.peek(sessionId) === true

export function recentFailoverEntries(sessionId: string, now: number): FailoverEntry[] {
  return (sessionFailovers.get(sessionId) ?? []).filter(
    (entry) => now - entry.ts < FAILOVER_WINDOW_MS
  )
}

export function canTriggerQuotaFailover(
  sessionId: string,
  now = Date.now()
): { allowed: true; attempt: number } | { allowed: false; retryAfterMs: number } {
  const recent = recentFailoverEntries(sessionId, now)
  if (recent.length >= MAX_FAILOVER_PER_TURN) {
    sessionFailovers.set(sessionId, recent)
    return {
      allowed: false,
      retryAfterMs: Math.max(1000, FAILOVER_WINDOW_MS - (now - recent[0]!.ts))
    }
  }
  return { allowed: true, attempt: recent.length + 1 }
}

export function recordQuotaFailoverAttempt(
  sessionId: string,
  now = Date.now(),
  failedAgent?: BotAgent,
  failedModel?: string,
  failedProviderId?: string
): void {
  const recent = recentFailoverEntries(sessionId, now)
  const providerScope = failedAgent
    ? modelRouteProviderScope(failedAgent, failedProviderId)
    : undefined
  const modelKey =
    failedAgent && failedModel
      ? formatModelRegistryKey(failedAgent, failedModel, failedProviderId).toLowerCase()
      : undefined
  recent.push({
    ts: now,
    ...(failedAgent ? { agent: failedAgent } : {}),
    ...(providerScope ? { providerScope } : {}),
    ...(modelKey ? { modelKey } : {})
  })
  sessionFailovers.delete(sessionId)
  if (sessionFailovers.size >= MAX_TRACKED_SESSIONS) {
    const oldest = sessionFailovers.keys().next().value
    if (oldest !== undefined) {
      sessionFailovers.delete(oldest)
    }
  }
  sessionFailovers.set(sessionId, recent)
}

export function resetQuotaFailoverForTest(sessionId?: string): void {
  if (sessionId) {
    sessionFailovers.delete(sessionId)
    inFlightFailovers.delete(sessionId)
  } else {
    sessionFailovers.clear()
    inFlightFailovers.clear()
    sessionsWithFixedModel.clear()
    nextModels.clear()
  }
}

/** Resolves the effective Model Fabric `providerId` + bare `modelId` for a failed session (including global default). */
export function resolveFailedModelFabricTarget(input: {
  bot: Bot
  failedAgent: BotAgent
  record?: Parameters<typeof resolveEffectiveRecordModelFabric>[1] | null
  failedModel?: string
  explicitProviderId?: string
}): { providerId?: string; bareModel?: string } {
  const fromRecord = input.record
    ? resolveEffectiveRecordModelFabric(input.bot, input.record)?.selection
    : undefined
  const rawModel = input.failedModel?.trim() || input.record?.options?.model?.trim()
  const parsedModel =
    input.failedAgent === 'pelago-direct' ? parsePelagoDirectModelOptionId(rawModel) : null
  const globalDefault =
    input.failedAgent === 'pelago-direct' ? readHostGlobalDefaultModelFabric() : null
  const providerId =
    input.explicitProviderId ??
    fromRecord?.providerId ??
    parsedModel?.providerId ??
    (input.failedAgent === 'pelago-direct' || input.failedAgent === input.bot.agent
      ? input.bot.modelFabric?.providerId
      : undefined) ??
    globalDefault?.providerId
  let bareModel =
    parsedModel?.modelId ??
    (rawModel && providerId && rawModel.startsWith(`${providerId}/`)
      ? rawModel.slice(providerId.length + 1)
      : rawModel) ??
    fromRecord?.modelId ??
    globalDefault?.modelId
  if (bareModel && providerId && bareModel.startsWith(`${providerId}/`)) {
    bareModel = bareModel.slice(providerId.length + 1)
  }
  return {
    ...(providerId ? { providerId } : {}),
    ...(bareModel ? { bareModel } : {})
  }
}
