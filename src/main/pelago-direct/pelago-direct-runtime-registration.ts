// Full structured-agent runtime registration pairing metadata with `PelagoDirectSessionAdapter`.
import { agentSessionAttachmentStoreRoot } from '../native-chat/agent-session-attachments/agent-session-attachment-references'
import { journalSqlReads } from '../native-chat/agent-session-journal/journal-sql-reads'
import type {
  StructuredAgentAdapterContext,
  StructuredAgentRuntimeAdapter,
  StructuredAgentRuntimeRegistration
} from '../runtime/agent-session/installation/structured-agent-runtime-registration-types'
import { structuredAgentLaunchSources } from '../runtime/agent-session/launch/structured-agent-launch-composition'
import { installChatRecordHost } from './chat-folding/chat-record-host'
import { PELAGO_DIRECT_RUNTIME_METADATA } from './pelago-direct-runtime-metadata'
import { createJournalAttachmentClaimChecker } from './pelago-direct-attachment-files'
import { PelagoDirectSessionAdapter } from './pelago-direct-session-adapter'

function createPelagoDirectAdapter(
  context: StructuredAgentAdapterContext
): StructuredAgentRuntimeAdapter {
  installChatRecordHost()
  const sources = structuredAgentLaunchSources(context)
  const isAttachmentUploadClaimed = createJournalAttachmentClaimChecker(
    context.journalDatabase.stateDirectory
  )
  return new PelagoDirectSessionAdapter({
    sources,
    reads: (sessionId) => journalSqlReads(context.journalDatabase.readers, sessionId),
    readRecord: (sessionId) => context.store.getRecord(sessionId),
    readBotForSession: (_sessionId, record) =>
      record ? (context.deps.resolveSessionBot?.(record) ?? null) : null,
    isBotHome: context.deps.isBotHome,
    isActiveStructuredWorkerSession: (sessionId: string) => {
      if (context.deps.pelagoDirectCollab?.isActiveIsolatedPipelineSession?.(sessionId) === true) {
        return true
      }
      if (!context.deps.hasOpenDispatch) {
        return false
      }
      const rec = context.store.getRecord(sessionId)
      return rec !== null && context.deps.hasOpenDispatch(rec) === true
    },
    isWorkspaceCliAuthEligible: (sessionId: string) => {
      const rec = context.store.getRecord(sessionId)
      return Boolean(rec && sources.isBotSession && !sources.isBotSession(rec))
    },
    readGlobalDefaultModelFabric: context.deps.readGlobalDefaultModelFabric,
    resolveBotBudget: (bot) =>
      context.deps.resolveEffectiveBotBudget
        ? context.deps.resolveEffectiveBotBudget(bot)
        : Promise.resolve(bot.modelPolicy?.budget),
    resolveBotAllowedTiers: context.deps.resolveEffectiveBotAllowedTiers,
    listDepartments: context.deps.listDepartments,
    listBots: context.deps.listBots,
    listRegisteredWorkspaces: context.deps.listRegisteredWorkspaces,
    resolveSessionExtraReadPlaces: context.deps.resolveSessionExtraReadPlaces,
    readUiLanguage: context.deps.readUiLanguage,
    readCloudCompat: context.deps.readCloudCompat,
    attachmentStoreRoot: agentSessionAttachmentStoreRoot(context.deps.stateDirectory),
    isAttachmentUploadClaimed,
    readSessionActsForOwner: context.deps.readSessionActsForOwner,
    saveVerifiedArtifact: context.deps.saveVerifiedArtifact,
    loadVerifiedArtifact: context.deps.loadVerifiedArtifact,
    pelagoDirectCollab: context.deps.pelagoDirectCollab,
    onLifecycle: context.deliverLifecycle
  })
}

export const PELAGO_DIRECT_RUNTIME_REGISTRATION: StructuredAgentRuntimeRegistration = Object.assign(
  PELAGO_DIRECT_RUNTIME_METADATA,
  { createAdapter: createPelagoDirectAdapter }
)
