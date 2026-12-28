// Runtime supervisor dependencies & live turn cancellation for PelagoOrgHost.
import { structuredAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { DELEGATION_UPDATE_SOURCE } from '../../../shared/ztc-bots/pelago-work-notice'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { TurnRoutingHint } from '../../native-chat/agent-session-wire/journal-ingress/pelago-turn-routing-cache'
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import { canonicalOrcaSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotChats } from '../bot-chat-session'
import { botGroupRoomOfSession } from '../bot-group-runtime'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import {
  PelagoPolicyRouteBlockedError,
  resolveTaskRouteForBot
} from '../pelago-model-routing/pelago-auto-routing'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import {
  collectCodeDeliveriesForSession,
  collectCodeDeliveryForSession
} from './pelago-code-delivery-summary'
import {
  cancelExecutionApprovalsForDelegation,
  hasPendingExecutionApprovalForDelegation,
  hasPendingExecutionApprovalForSession
} from './pelago-exec-approval-registry'
import { syncOwnerDelegationBriefingCard } from './pelago-delegation-briefing-card'
import {
  resolvePelagoDelegationEscalation,
  resolvePelagoDelegationRoute,
  startRoutedSubordinateSession
} from './pelago-delegation-routing'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { enrichPelagoEventActor } from './pelago-event-hooks'
import {
  homeChatWakeMessageId,
  isDeliveredTurnAccepted,
  withdrawQueuedDelegationWakesForBot
} from './pelago-delegation-wake-guard'
import type { PelagoOrgRemote } from './pelago-org-ops'

function expandSessionLineageIds(sessionId: string): string[] {
  if (!sessionId.trim()) {
    return []
  }
  const canonical = isOrcaSessionId(sessionId) ? canonicalOrcaSessionId(sessionId) : sessionId
  return canonical !== sessionId ? [sessionId, canonical] : [sessionId]
}

async function cancelSingleStructuredSession(sessionId: string): Promise<void> {
  const host = getStructuredAgentSessionHost()
  const conv = host?.deps.store.getConversation(sessionId)
  if (!host || !conv) {
    return
  }
  await host
    .cancel(
      { callerKey: 'pelago-delegation:fail-fast' },
      {
        envelope: {
          sessionId,
          clientOperationId: mintAgentSessionOperationId(Date.now()),
          expectedRuntimeFence: conv.currentFence,
          payloadFingerprint: structuredAgentSessionPayloadFingerprint({
            method: 'agentSession.cancel',
            sessionId,
            fields: {}
          })
        }
      }
    )
    .catch(() => undefined)
}

export async function cancelPelagoDelegationSessionTurn(
  runtime: OrcaRuntimeService,
  sessionId: string,
  explicitDelegationId?: string
): Promise<void> {
  // Cancel execution approval waiters tied to this delegation even if SQLite already transitioned to `canceled`.
  if (explicitDelegationId) {
    cancelExecutionApprovalsForDelegation(explicitDelegationId)
  } else {
    const activeDel = await runtime.pelagoOrg
      .findActiveDelegationForSession(sessionId)
      .catch(() => null)
    if (activeDel) {
      cancelExecutionApprovalsForDelegation(activeDel.delegationId)
    }
  }
  runtime.pelagoPrCi?.untrackForSession(sessionId)
  // Never send an untargeted cancel to a shared Bot Home Chat or group room (could abort an unrelated Owner turn).
  if (
    botGroupRoomOfSession(runtime, sessionId) ||
    runtime.bots.list().some((bot) => bot.chatSessionId === sessionId)
  ) {
    return
  }
  const sessionIds = expandSessionLineageIds(sessionId)
  const db = runtime.getExistingOrchestrationDb?.()
  const activeWorkerSessionIds = new Set<string>()
  if (db && sessionIds.length > 0) {
    const links = db.listDispatchLinksCreatedByAny({ orcaSessionIds: sessionIds, paneKeys: [] })
    for (const link of links) {
      if (
        (link.status === 'pending' || link.status === 'dispatched') &&
        link.assigneeOrcaSessionId &&
        link.assigneeOrcaSessionId !== sessionId
      ) {
        activeWorkerSessionIds.add(link.assigneeOrcaSessionId)
      }
    }
  }
  for (const workerSid of activeWorkerSessionIds) {
    runtime.pelagoPrCi?.untrackForSession(workerSid)
  }
  await Promise.all([
    cancelSingleStructuredSession(sessionId),
    ...[...activeWorkerSessionIds].map((workerSid) => cancelSingleStructuredSession(workerSid))
  ])
}

export function buildPelagoSupervisorDeps(input: {
  store: () => PelagoOrgRemote
  listDepartments: () => Promise<PelagoDepartmentRecord[]>
  runtime: () => OrcaRuntimeService
  notify: () => void
  readUiLanguage?: () => string | undefined
}): PelagoSupervisorDeps {
  return {
    store: input.store,
    listBots: () => input.runtime().bots.list(),
    listDepartments: input.listDepartments,
    readPolicy: async () => {
      const defaults = await readZtcSharedDefaults()
      return {
        policy: defaults.governancePolicy,
        defaultTimeoutMinutes: defaults.defaultDelegationTimeoutMinutes
      }
    },
    startSubordinateSession: (bot, prompt, route) =>
      startRoutedSubordinateSession(input.runtime(), bot, prompt, route),
    resolveDelegationRoute: (target, req) =>
      resolvePelagoDelegationRoute(input.runtime(), target, req),
    resolveDelegationEscalation: (target, record, errorText, trigger) =>
      resolvePelagoDelegationEscalation(input.runtime(), target, record, errorText, trigger),
    withdrawQueuedDelegationWakes: (bot, sessionId, delegationId, options) =>
      withdrawQueuedDelegationWakesForBot(bot, sessionId, delegationId, options).then(() => undefined),
    sendToBotSession: async (
      bot: Bot,
      sessionId: string | null,
      prompt: string,
      routing?: {
        taskKind?: 'report_upward' | 'delegation_code' | 'delegation_general'
        tier?: 'economy' | 'balanced' | 'frontier'
        messageId?: string
        turnModelId?: string
        routingHint?: TurnRoutingHint
      }
    ) => {
      const runtime = input.runtime()
      const chats = runtimeBotChats(runtime)
      let turnRoute: { executionOptions?: Record<string, string>; routingHint?: TurnRoutingHint } | undefined
      if (routing?.turnModelId || routing?.routingHint) {
        turnRoute = {
          ...(routing.turnModelId ? { executionOptions: { model: routing.turnModelId } } : {}),
          ...(routing.routingHint ? { routingHint: routing.routingHint } : {})
        }
      } else {
        let reportRoute: Awaited<ReturnType<typeof resolveTaskRouteForBot>> = null
        try {
          // Never pass untrusted subordinate summary/rework text as `textHint` to prevent `/tier` injection.
          reportRoute = await resolveTaskRouteForBot(runtime, bot, {
            taskKind: routing?.taskKind ?? 'report_upward',
            ...(routing?.tier ? { tier: routing.tier } : {}),
            actsForOwner: true,
            requiresTools: true,
            sameAgentOnly: true
          })
        } catch (err) {
          if (err instanceof PelagoPolicyRouteBlockedError) {
            throw err
          }
          reportRoute = null
        }
        turnRoute = reportRoute?.applied
          ? {
              executionOptions: reportRoute.turnModelId
                ? { model: reportRoute.turnModelId }
                : undefined,
              routingHint: reportRoute.routingHint
            }
          : undefined
      }
      const delegationRunFields = {
        memorySource: DELEGATION_UPDATE_SOURCE,
        ...(routing?.messageId ? { messageId: routing.messageId } : {})
      }
      // Deliver directly to the bound session unless it is a group room (which rejects person-origin injects).
      if (sessionId && !botGroupRoomOfSession(runtime, sessionId)) {
        try {
          const delivered = await chats.sendToSession(
            bot.id,
            sessionId,
            prompt,
            delegationRunFields,
            undefined,
            turnRoute
          )
          if (isDeliveredTurnAccepted(delivered.outcome)) {
            return delivered.sessionId
          }
        } catch {
          // Fall back to Home Chat if original session was closed or unavailable.
        }
      }
      const fallback = await chats.sendToChat(
        bot.id,
        prompt,
        undefined,
        routing?.messageId
          ? { ...delegationRunFields, messageId: homeChatWakeMessageId(routing.messageId) }
          : delegationRunFields,
        turnRoute
      )
      if (!isDeliveredTurnAccepted(fallback.outcome)) {
        console.warn(
          `[pelago-org] message to ${bot.id} was not delivered: ${fallback.outcome.kind === 'refused' ? fallback.outcome.refusal.message : 'rejected'}`
        )
      }
      return fallback.sessionId
    },
    cancelSessionTurn: (sessionId: string, delegationId?: string) =>
      cancelPelagoDelegationSessionTurn(input.runtime(), sessionId, delegationId),
    hasActiveWorkersForSession: (sessionId: string) => {
      try {
        const sessionIds = expandSessionLineageIds(sessionId)
        if (
          hasPendingExecutionApprovalForSession(sessionIds.length > 0 ? sessionIds : sessionId) ||
          hasPendingExecutionApprovalForDelegation(sessionId)
        ) {
          return true
        }
        if (input.runtime().pelagoPipelines.hasActivePipelinesForSession(sessionId)) {
          return true
        }
        const db = input.runtime().getExistingOrchestrationDb?.()
        if (!db) {
          return false
        }
        return (
          sessionIds.length > 0 &&
          db.listDispatchesCreatedByAny({ orcaSessionIds: sessionIds, paneKeys: [] }, 0).length > 0
        )
      } catch {
        return false
      }
    },
    emitEvent: (ev) =>
      input.runtime().ztcEvents.engine.emit(enrichPelagoEventActor(input.runtime(), ev)),
    notifyChanged: input.notify,
    collectVaultSecrets: () => collectActiveModelFabricVaultSecrets().catch(() => []),
    collectCodeDelivery: (sessionId, vaultSecrets, options) =>
      collectCodeDeliveryForSession(input.runtime(), sessionId, vaultSecrets, options).catch(
        () => null
      ),
    collectCodeDeliveries: (sessionId, vaultSecrets, options) =>
      collectCodeDeliveriesForSession(input.runtime(), sessionId, vaultSecrets, options).catch(
        () => []
      ),
    trackDeliveryPullRequests: async ({ text, deliveries, botId, sessionId }) => {
      const prCi = input.runtime().pelagoPrCi
      if (!prCi) {
        return [...deliveries]
      }
      const tracked = await prCi
        .trackDeliveryPullRequests({ text, deliveries, botId, sessionId })
        .catch(() => null)
      return tracked ? tracked.deliveries : [...deliveries]
    },
    untrackSessionPullRequests: (sessionId) => {
      input.runtime().pelagoPrCi?.untrackForSession(sessionId)
    },
    getArtifactSummaries: (artifactIds) =>
      input.runtime().pelagoArtifacts.getManySummaries([...artifactIds]).catch(() => []),
    syncDelegationBriefingCard: (delegation) =>
      syncOwnerDelegationBriefingCard(
        {
          store: input.store(),
          listBots: () => input.runtime().bots.list(),
          upsertCard: (card) => input.runtime().botCards.upsert(card),
          removeCard: (ownerBotId, cardId) => input.runtime().botCards.remove(ownerBotId, cardId),
          readUiLanguage: input.readUiLanguage,
          getArtifactSummaries: (artifactIds) =>
            input.runtime().pelagoArtifacts.getManySummaries([...artifactIds]).catch(() => []),
          collectVaultSecrets: () => collectActiveModelFabricVaultSecrets().catch(() => [])
        },
        delegation
      )
  }
}
