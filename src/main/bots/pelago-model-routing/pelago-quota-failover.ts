// Automatic cross-provider quota failover when a bot turn hits 429 / usage limits (max 2 per 15m window).
import { randomUUID } from 'node:crypto'
import { AGENT_JOURNAL_THREAD_SCOPE } from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { isBotGroupMemberSession } from '../../../shared/bots/bot-group'
import { formatModelRegistryKey } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { mainI18n } from '../../i18n/main-i18n'
import { resolveEffectiveRecordModelFabric } from '../../model-fabric/model-fabric-usage-costing'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { requireStructuredHost } from '../bot-structured-host'
import { switchBotSessionProviderInPlace } from '../pelago-bot-provider-switch'
import { modelRouteProviderScope, type ModelRouteResolution } from './pelago-model-router'
import { resolveBotModelRouteRuntime } from './pelago-model-router-runtime'
import { isTrackedModelSubrunSession } from './pelago-model-usage-recorder'

export const MAX_FAILOVER_PER_TURN = 2
const FAILOVER_WINDOW_MS = 15 * 60 * 1000
const MAX_TRACKED_SESSIONS = 1024
const MAX_HANDLED_REQUESTS = 2048

// Require HTTP/status/code context around 429 so line numbers, ports, or counts do not false-trigger.
const RATE_LIMIT_RE =
  /usage.?limit|rate.?limit|quota.?exceed|too many requests|\b(?:http|status|code|error)\s*[:=]?\s*429\b/i

type FailoverEntry = {
  ts: number
  agent?: BotAgent
  providerScope?: string
  modelKey?: string
}

const sessionFailovers = new Map<string, FailoverEntry[]>()
const inFlightFailovers = new Set<string>()
const handledFailoverRequests = new Set<string>()

export function isRateLimitFailureText(text: string | null | undefined): boolean {
  if (typeof text !== 'string' || text.length === 0) {
    return false
  }
  if (/Pelago budget hard cap reached/i.test(text)) {
    return false
  }
  return RATE_LIMIT_RE.test(text)
}

function recentEntries(sessionId: string, now: number): FailoverEntry[] {
  return (sessionFailovers.get(sessionId) ?? []).filter(
    (entry) => now - entry.ts < FAILOVER_WINDOW_MS
  )
}

export function canTriggerQuotaFailover(
  sessionId: string,
  now = Date.now()
): { allowed: true; attempt: number } | { allowed: false; retryAfterMs: number } {
  const recent = recentEntries(sessionId, now)
  if (recent.length >= MAX_FAILOVER_PER_TURN) {
    sessionFailovers.set(sessionId, recent)
    return {
      allowed: false,
      retryAfterMs: Math.max(1000, FAILOVER_WINDOW_MS - (now - recent[0].ts))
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
  const recent = recentEntries(sessionId, now)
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
    handledFailoverRequests.clear()
  }
}

function rememberHandledRequest(dedupKey: string): void {
  if (handledFailoverRequests.size >= MAX_HANDLED_REQUESTS) {
    const oldest = handledFailoverRequests.values().next().value
    if (oldest !== undefined) {
      handledFailoverRequests.delete(oldest)
    }
  }
  handledFailoverRequests.add(dedupKey)
}

export type QuotaFailoverResult =
  | { switched: true; decision: ModelRouteResolution; applied: string; attempt: number }
  | { switched: false; reason: string }

/**
 * Selects the next healthy cross-provider model in the current tier chain when `failedAgent` hits
 * rate/usage limits, switches `sessionId` in place (`routingSource: 'failover'`), and appends a notice.
 */
export async function attemptBotQuotaFailover(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  failedAgent: BotAgent,
  options: {
    failedModel?: string
    failedProviderId?: string
    expectedFence?: number
    tier?: PelagoRoutableTier
    actsForOwner: boolean
    excludeAgents?: readonly BotAgent[]
    requestKey?: string
    reason?: string
  }
): Promise<QuotaFailoverResult> {
  if (
    isBotGroupMemberSession(sessionId) ||
    isTrackedModelSubrunSession(sessionId) ||
    runtime.lookAround?.botOfLook(sessionId) ||
    runtime.lookAround?.botOfTidyUp(sessionId)
  ) {
    return { switched: false, reason: 'background_or_group_session' }
  }
  const dedupKey = options.requestKey ? `${sessionId}:${options.requestKey}` : null
  if (dedupKey && handledFailoverRequests.has(dedupKey)) {
    return { switched: false, reason: 'already_handled_request' }
  }
  if (inFlightFailovers.has(sessionId)) {
    return { switched: false, reason: 'failover_in_progress' }
  }
  const guard = canTriggerQuotaFailover(sessionId)
  if (!guard.allowed) {
    return { switched: false, reason: 'failover_limit_reached' }
  }
  inFlightFailovers.add(sessionId)
  try {
    const res = await executeQuotaFailover(
      runtime,
      bot,
      sessionId,
      failedAgent,
      options,
      guard.attempt
    )
    if (res.switched && dedupKey) {
      rememberHandledRequest(dedupKey)
    }
    return res
  } finally {
    inFlightFailovers.delete(sessionId)
  }
}

async function executeQuotaFailover(
  runtime: OrcaRuntimeService,
  bot: Bot,
  sessionId: string,
  failedAgent: BotAgent,
  options: {
    failedModel?: string
    failedProviderId?: string
    expectedFence?: number
    tier?: PelagoRoutableTier
    actsForOwner: boolean
    excludeAgents?: readonly BotAgent[]
    reason?: string
  },
  attempt: number
): Promise<QuotaFailoverResult> {
  const host = await requireStructuredHost(runtime).catch(() => null)
  const liveRecord = host?.deps.store.getRecord(sessionId)
  const liveEffectiveProviderId = liveRecord
    ? resolveEffectiveRecordModelFabric(bot, liveRecord)?.selection.providerId
    : bot.modelFabric?.providerId
  if (
    liveRecord &&
    (liveRecord.provider !== failedAgent ||
      Boolean(liveRecord.pendingProviderSwitch) ||
      (options.expectedFence !== undefined &&
        liveRecord.lease.runtimeFence !== options.expectedFence) ||
      ('failedProviderId' in options && liveEffectiveProviderId !== options.failedProviderId))
  ) {
    return { switched: false, reason: 'stale_provider_state' }
  }

  // Chain all prior in-window failed provider scopes & model keys so attempt 2 never ping-pongs A -> B -> A,
  // while still allowing same-harness failover across distinct Model Fabric providers (e.g. native -> BYOK).
  const failedProviderId =
    'failedProviderId' in options ? options.failedProviderId : liveEffectiveProviderId
  const failedScope = modelRouteProviderScope(failedAgent, failedProviderId)
  const prior = recentEntries(sessionId, Date.now())
  const excludeAgents = new Set<BotAgent>(options.excludeAgents ?? [])
  const excludeProviders = new Set<string>([failedScope])
  const excludeKeys = new Set<string>()
  if (options.failedModel) {
    excludeKeys.add(
      formatModelRegistryKey(failedAgent, options.failedModel, failedProviderId).toLowerCase()
    )
  }
  for (const item of prior) {
    if (item.providerScope) {
      excludeProviders.add(item.providerScope)
    } else if (item.agent) {
      excludeAgents.add(item.agent)
    }
    if (item.modelKey) {
      excludeKeys.add(item.modelKey)
    }
  }

  let route: Awaited<ReturnType<typeof resolveBotModelRouteRuntime>>
  try {
    route = await resolveBotModelRouteRuntime(runtime, bot, {
      tier: options.tier ?? 'balanced',
      actsForOwner: options.actsForOwner,
      requiresTools: true,
      allowHttpDirect: false,
      ...(excludeAgents.size > 0 ? { excludeAgents } : {}),
      excludeProviders,
      ...(excludeKeys.size > 0 ? { excludeKeys } : {})
    })
  } catch (err) {
    return {
      switched: false,
      reason: err instanceof Error ? err.message : 'no_healthy_cross_provider_candidate'
    }
  }
  if (route.effective.routingMode === 'fixed' || route.effective.quotaFailover === false) {
    return { switched: false, reason: 'failover_disabled' }
  }
  const chosenScope = modelRouteProviderScope(route.decision.agent, route.decision.providerId)
  if (excludeAgents.has(route.decision.agent) || excludeProviders.has(chosenScope)) {
    return { switched: false, reason: 'no_alternate_provider' }
  }

  const launch =
    route.decision.model || route.decision.effort
      ? {
          ...(route.decision.model ? { model: route.decision.model } : {}),
          ...(route.decision.effort ? { options: { effort: route.decision.effort } } : {})
        }
      : undefined
  const nextModelFabric =
    route.decision.providerId && route.decision.model
      ? { providerId: route.decision.providerId, modelId: route.decision.model }
      : null

  const switched = await switchBotSessionProviderInPlace(runtime, bot, sessionId, {
    targetAgent: route.decision.agent,
    launch,
    routingSource: 'failover',
    routingReason: options.reason ?? `Auto-failover from ${failedAgent} after rate/usage limit`,
    tier: route.decision.tier,
    preservePermissionMode: !route.decision.permissionStepDownRequired,
    resumePooledHandle: true,
    replaceOptions: true,
    modelFabric: nextModelFabric
  })
  if (!switched.ok) {
    return { switched: false, reason: switched.error }
  }
  recordQuotaFailoverAttempt(
    sessionId,
    Date.now(),
    failedAgent,
    options.failedModel,
    failedProviderId
  )

  const fence = host?.deps.store.getRecord(sessionId)?.lease.runtimeFence
  const conv = host ? await host.conversation(sessionId).catch(() => null) : null
  if (conv && fence !== undefined) {
    const notice = mainI18n.t(
      'ztc.finops.failoverNotice',
      'Quota limit hit on {{from}}; auto-switched to {{to}} ({{tier}}).',
      {
        from: failedProviderId ? `${failedAgent}@${failedProviderId}` : failedAgent,
        to: `${route.decision.agent}${route.decision.providerId ? `@${route.decision.providerId}` : ''}${route.decision.model ? `/${route.decision.model}` : ''}`,
        tier: route.decision.tier
      }
    )
    await conv.journal
      .appendItem(
        { provider: 'orca', clientMessageId: `pelago-failover:${randomUUID()}` },
        { kind: 'status', tone: 'notice', text: notice },
        { fence, turnScope: AGENT_JOURNAL_THREAD_SCOPE }
      )
      .catch(() => undefined)
  }

  return {
    switched: true,
    decision: route.decision,
    applied: switched.result.applied,
    attempt
  }
}
