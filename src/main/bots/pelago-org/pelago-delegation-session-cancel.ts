// Runtime supervisor dependencies & live turn cancellation for PelagoOrgHost.
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../shared/agent-session/journal/agent-session-turn-notice'
import { structuredAgentSessionPayloadFingerprint } from '../../../shared/agent-session/lifecycle/operations/structured-agent-session-mutation'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import { getStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { writeStructuredAgentSessionOrcaNote } from '../../native-chat/agent-session-wire/structured-agent-session-orca-note'
import { isOrcaSessionId } from '../../../shared/agent-session/identity/orca-session-address'
import { ORCA_SESSION_ADDRESS_PREFIX } from '../../../shared/agent-session/identity/orca-session-address-prefix'
import { canonicalOrcaSessionId } from '../../runtime/orchestration/addressing/session-lineage/canonical-orca-session-id'
import { mintAgentSessionOperationId } from '../../runtime/orchestration/mailbox/structured-pointer/structured-pointer-operation-id'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { botGroupRoomOfSession } from '../bot-group-runtime'
import { stopToolRequestsOfSession, toolEntrance } from '../../pelago-tools/entrance/tool-entrance-runtime'
import { CLAIMS_PORTS } from '../pelago-claims/claims-compare'
import { hasActiveAsyncSubrunsForSession } from '../pelago-model-routing/pelago-model-subrun-registry'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { readZtcSharedDefaults } from '../ztc-shared/ztc-shared-defaults-and-skills'
import {
  collectCodeDeliveriesForSession,
  collectCodeDeliveryForSession
} from './pelago-code-delivery-summary'
import { collectDelegationSessionWrittenFiles } from './pelago-delegation-turn-failure'
import {
  cancelExecutionApprovalsForDelegation,
  hasPendingExecutionApprovalForDelegation,
  hasPendingExecutionApprovalForSession
} from './pelago-exec-approval-registry'
import { syncOwnerDelegationBriefingCard } from './pelago-delegation-briefing-card'
import { appendColleagueAskRow } from './pelago-colleague-ask-chat-row'
import {
  resolvePelagoDelegationRetry,
  resolvePelagoDelegationRoute,
  startRoutedSubordinateSession
} from './pelago-delegation-routing'
import type { PelagoSupervisorDeps } from './pelago-delegation-supervisor'
import { enrichPelagoEventActor, nameDelegationEventTask } from './pelago-event-hooks'
import { withdrawQueuedBatchInterimWakesForBot } from './pelago-delegation-batch-interim-prompt'
import { resolveRuntimeIssuerSharedFileReadScope } from './pelago-delegation-shared-files-scope'
import { withdrawQueuedDelegationWakesForBot } from './pelago-delegation-wake-guard'
import { sweepExpiredPeerHandoffSharedFiles } from './pelago-peer-handoff-shared-files'
import { sendWorkMessageToBot } from './pelago-work-message'
import { buildQuestionRuntimeDeps } from './pelago-delegation-question-runtime-deps'
import type { PelagoOrgRemote } from './pelago-org-ops'

/** A colleague who has not answered after this long no longer keeps a hand-over open; it then counts as stuck. */
const COLLEAGUE_ANSWER_HOURS = 12

function expandSessionLineageIds(sessionId: string): string[] {
  if (!sessionId.trim()) {
    return []
  }
  const canonical = isOrcaSessionId(sessionId) ? canonicalOrcaSessionId(sessionId) : sessionId
  return canonical !== sessionId ? [sessionId, canonical] : [sessionId]
}

async function cancelSingleStructuredSession(sessionId: string): Promise<void> {
  stopToolRequestsOfSession(sessionId)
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
  armWatchdog?: () => void
}): PelagoSupervisorDeps {
  const hasActiveWorkersForSession = (sessionId: string): boolean => {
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
      if (hasActiveAsyncSubrunsForSession(sessionId)) {
        return true
      }
      if (toolEntrance()?.tickets.hasOpen(sessionId)) {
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
  }
  // Open colleague mail delays turn-end auto-capture without disabling the delegation's own stall timeout.
  const hasOpenPeerRequestsForSession = (sessionId: string): boolean => {
    try {
      const sessionIds = expandSessionLineageIds(sessionId)
      const db = input.runtime().getExistingOrchestrationDb?.()
      return Boolean(
        db &&
          sessionIds.length > 0 &&
          db.hasOpenBotRequestFrom(
            sessionIds.map((id) => `${ORCA_SESSION_ADDRESS_PREFIX}${id}`),
            COLLEAGUE_ANSWER_HOURS
          )
      )
    } catch {
      return false
    }
  }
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
    resolveDelegationRetry: (target, record, errorText) =>
      resolvePelagoDelegationRetry(input.runtime(), target, record, errorText),
    withdrawQueuedDelegationWakes: (bot, sessionId, delegationId, options) =>
      withdrawQueuedDelegationWakesForBot(bot, sessionId, delegationId, options).then(() => undefined),
    withdrawQueuedBatchInterimWakes: (bot, sessionId, batchId) =>
      withdrawQueuedBatchInterimWakesForBot(bot, sessionId, batchId).then(() => undefined),
    resolveIssuerReadScope: (issuerBot, issuerSessionId, readonlyAllowedFiles) =>
      resolveRuntimeIssuerSharedFileReadScope(
        input.runtime(),
        issuerBot,
        issuerSessionId,
        readonlyAllowedFiles
      ),
    sendToBotSession: async (bot, sessionId, prompt, routing) =>
      (await sendWorkMessageToBot(input.runtime(), bot, sessionId, prompt, routing)).sessionId,
    ...buildQuestionRuntimeDeps(input.runtime),
    cancelSessionTurn: (sessionId: string, delegationId?: string) =>
      cancelPelagoDelegationSessionTurn(input.runtime(), sessionId, delegationId),
    hasActiveWorkersForSession,
    hasOpenPeerRequestsForSession,
    armWatchdog: input.armWatchdog,
    isSuperiorBusyWithDelegation: async (superiorBot, sessionId) => {
      const targetSid = sessionId ?? superiorBot.chatSessionId ?? null
      if (!targetSid) {
        return false
      }
      const host = getStructuredAgentSessionHost()
      const work = await host?.currentWork(targetSid).catch(() => null)
      if (work?.working()) {
        return true
      }
      return hasActiveWorkersForSession(targetSid)
    },
    notifyOwnerChat: async ({ sessionId, delegation, text }) => {
      if (!sessionId) {
        return
      }
      const host = getStructuredAgentSessionHost()
      if (!host || !host.hasSession(sessionId)) {
        return
      }
      await writeStructuredAgentSessionOrcaNote(
        host,
        sessionId,
        `delegation-review-owner:${delegation.delegationId}:r${delegation.revisionCount}`,
        {
          kind: 'status',
          tone: 'notice',
          presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION,
          text
        }
      ).catch((error: unknown) =>
        console.warn('[pelago-org] could not write overdue review notice to owner chat', error)
      )
    },
    emitEvent: async (ev) =>
      input
        .runtime()
        .ztcEvents.engine.emit(
          enrichPelagoEventActor(input.runtime(), await nameDelegationEventTask(input.store(), ev))
        ),
    notifyChanged: input.notify,
    sweepExpiredPeerHandoffSharedFiles: (now) =>
      sweepExpiredPeerHandoffSharedFiles(
        input.runtime().getExistingOrchestrationDb?.(),
        undefined,
        now
      ),
    collectVaultSecrets: () => collectActiveModelFabricVaultSecrets().catch(() => []),
    collectCodeDelivery: (sessionId, vaultSecrets, options) =>
      collectCodeDeliveryForSession(input.runtime(), sessionId, vaultSecrets, options).catch(
        () => null
      ),
    collectCodeDeliveries: (sessionId, vaultSecrets, options) =>
      collectCodeDeliveriesForSession(input.runtime(), sessionId, vaultSecrets, options).catch(
        () => []
      ),
    collectSessionWrittenFiles: (sessionId) => collectDelegationSessionWrittenFiles(sessionId),
    ...CLAIMS_PORTS,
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
      ),
    recordColleagueAsk: (sessionId, notice) => appendColleagueAskRow(sessionId, notice)
  }
}
