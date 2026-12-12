// Runtime supervisor dependencies & live turn cancellation for PelagoOrgHost.
import { randomUUID } from 'node:crypto'
import { structuredAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { Bot } from '../../../shared/bot-types'
import { OWNER_ACTS_FOR } from '../../../shared/bots/bot-acts-for'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { runtimeBotChats, startBotSession } from '../bot-chat-session'
import { botGroupRoomOfSession } from '../bot-group-runtime'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { enrichPelagoEventActor } from './pelago-event-hooks'
import type { PelagoOrgRemote } from './pelago-org-ops'

export async function cancelPelagoDelegationSessionTurn(
  runtime: OrcaRuntimeService,
  sessionId: string
): Promise<void> {
  // Never send an untargeted cancel to a shared Bot Home Chat or group room (could abort an unrelated Owner turn).
  if (
    botGroupRoomOfSession(runtime, sessionId) ||
    runtime.bots.list().some((bot) => bot.chatSessionId === sessionId)
  ) {
    return
  }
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

export function buildPelagoSupervisorDeps(input: {
  store: () => PelagoOrgRemote
  listDepartments: () => Promise<PelagoDepartmentRecord[]>
  runtime: () => OrcaRuntimeService
  notify: () => void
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
    startSubordinateSession: async (bot: Bot, prompt: string) =>
      startBotSession(input.runtime(), bot, {
        // Owner provenance was already verified at dispatch time; record it so scoped grants work cleanly.
        actsFor: { actsFor: [...OWNER_ACTS_FOR] },
        message: { text: prompt, clientMessageId: `pelago-del-${randomUUID()}` }
      }),
    sendToBotSession: async (bot: Bot, sessionId: string | null, prompt: string) => {
      const runtime = input.runtime()
      const chats = runtimeBotChats(runtime)
      // Deliver directly to the bound session unless it is a group room (which rejects person-origin injects).
      if (sessionId && !botGroupRoomOfSession(runtime, sessionId)) {
        try {
          const delivered = await chats.sendToSession(bot.id, sessionId, prompt)
          const accepted =
            delivered.outcome.kind === 'sent' &&
            delivered.outcome.submission?.dispatchState !== 'rejected'
          if (accepted) {
            return delivered.sessionId
          }
        } catch {
          // Fall back to Home Chat if original session was closed or unavailable.
        }
      }
      const fallback = await chats.sendToChat(bot.id, prompt, undefined)
      return fallback.sessionId
    },
    cancelSessionTurn: (sessionId: string) =>
      cancelPelagoDelegationSessionTurn(input.runtime(), sessionId),
    hasActiveWorkersForSession: (sessionId: string) => {
      try {
        if (input.runtime().pelagoPipelines.hasActivePipelinesForSession(sessionId)) {
          return true
        }
        const db = input.runtime().getExistingOrchestrationDb?.()
        if (!db) {
          return false
        }
        return (
          db.listDispatchesCreatedByAny({ orcaSessionIds: [sessionId], paneKeys: [] }, 0).length > 0
        )
      } catch {
        return false
      }
    },
    emitEvent: (ev) =>
      input.runtime().ztcEvents.engine.emit(enrichPelagoEventActor(input.runtime(), ev)),
    notifyChanged: input.notify
  }
}
