// Runtime wiring factory connecting IM Bridge transports, SQLite durability, approvals, chat & briefings.
import { dirname, join } from 'node:path'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import type { PelagoDigestLocale } from '../../shared/ztc-bots/pelago-operating-digest-rpc'
import { MAX_OWNER_PROPOSALS } from '../../shared/ztc-bots/pelago-owner-waiting-contract'
import { botOfSessionOrPersona } from '../bots/bot-session-tabs'
import { requireStructuredHost } from '../bots/bot-structured-host'
import { enrichDelegationsWithLiveProgress } from '../bots/pelago-org/pelago-delegation-live-progress'
import { listDelegationsForWindow } from '../bots/pelago-org/pelago-delegations-for-window'
import { resolveHostDigestLocale } from '../bots/pelago-org/pelago-operating-digest-labels'
import { DIGEST_SCHEDULED_REUSE_TTL_MS, generatePelagoOperatingDigestOnHost } from '../bots/pelago-org/pelago-operating-digest-service'
import { decideAndApplyPelagoProposal } from '../bots/pelago-org/pelago-proposal-decision'
import { agentHookServer } from '../agent-hooks/server/agent-hook-server'
import { resolveRuntimeImDirectTurnRoute } from './im-bridge-turn-route'
import { retryRuntimePipelineGateWithNote } from './im-bridge-gate-retry'
import { isRuntimeEmergencyStopped } from '../automations/emergency-stop/automation-emergency-stop-gate'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { ImBridgeApprovalSync } from './im-bridge-approval-sync'
import { ImBridgeBriefingScheduler } from './im-bridge-briefing-scheduler'
import { cancelImBotActiveTurn, isImBotSessionWorking, switchImBotModel } from './im-bridge-bot-controls'
import { ImBridgeChannelTransports } from './im-bridge-channel-transports'
import { ImBridgeChatRouter } from './im-bridge-chat-router'
import { ImBridgeCommandRouter } from './im-bridge-command-router'
import { defaultImBridgeConfigPath, type ImBridgeConfigStore } from './im-bridge-config-store'
import { createScopedBotChatEnsurer, verifyImOwnerTarget, type ApprovedDmChatRegistry } from './im-bridge-scoped-sessions'
import { createSqliteApprovalStateStore, createSqliteBriefingDateStore, createSqliteTelegramOffsetStore } from './im-bridge-durable-adapters'
import type { FeishuTopicSessionRouter } from './feishu-topic-isolation'
import { dispatchInboundImMessage } from './im-bridge-owner-dispatch'
import type { BlockedRingBuffer } from './im-bridge-blocked-ring-buffer'
import type { ImBridgePairingStore } from './im-bridge-pairing-store'
import type { ImBridgeDbRemote } from './im-bridge-sqlite-ops'
import { deliverRuntimeImTurnReply, type VoiceReplySynthesizer } from './im-bridge-turn-reply-voice'
import type { TelegramGroupContinueGuard } from './telegram-group-guard'
import { createImBridgeApprovalStateStore, createTelegramOffsetStore, defaultImBridgeApprovalsStatePath, defaultImBridgeTelegramOffsetPath } from './im-bridge-state-store'

export function resolveRuntimeDigestLocale(runtime: OrcaRuntimeService): PelagoDigestLocale {
  // Always delegate to the single shared host locale resolver so Desktop & IM Bridge digest cache keys never diverge.
  return resolveHostDigestLocale(runtime)
}

/** With what each waits for, so that a chat app counts as in progress what the window does. */
const listTasks = async (runtime: OrcaRuntimeService) =>
  enrichDelegationsWithLiveProgress(runtime, await listDelegationsForWindow(runtime.pelagoOrg, { limit: 100 }))

export function createRuntimeImBridgeTransports(args: {
  configStore: ImBridgeConfigStore
  getCommandRouter: () => ImBridgeCommandRouter
  getChatRouter: () => ImBridgeChatRouter
  getApprovalSync: () => ImBridgeApprovalSync
  getBriefingScheduler: () => ImBridgeBriefingScheduler
  getLocale: () => PelagoDigestLocale
  blockedSenders?: BlockedRingBuffer
  topicRouter?: FeishuTopicSessionRouter
  telegramGroupGuard?: TelegramGroupContinueGuard
  approvedDmChats?: ApprovedDmChatRegistry
  isDisposed: () => boolean
  notifyChanged: () => void
  persistState: boolean
  db?: ImBridgeDbRemote
}): ImBridgeChannelTransports {
  const legacyOffsetPath = defaultImBridgeTelegramOffsetPath(defaultImBridgeConfigPath())
  const transports = new ImBridgeChannelTransports({
    getLocale: args.getLocale,
    getPairedOwner: async (ch) =>
      (await args.configStore.readConfig().catch(() => null))?.config[ch].pairedOwner ?? null,
    onInboundMessage: (msg) =>
      args.isDisposed()
        ? Promise.resolve()
        : dispatchInboundImMessage(
            {
              configStore: args.configStore,
              commandRouter: args.getCommandRouter(),
              chatRouter: args.getChatRouter(),
              approvalSync: args.getApprovalSync(),
              transports,
              getLocale: args.getLocale,
              blockedSenders: args.blockedSenders,
              topicRouter: args.topicRouter,
              telegramGroupGuard: args.telegramGroupGuard,
              onApprovedDmChat: (ch, cid, uid) => args.approvedDmChats?.record(ch, cid, uid),
              notifyChanged: () => {
                args.notifyChanged()
                void args.configStore
                  .readConfig()
                  .then(({ config }) => {
                    if (!args.isDisposed()) {
                      args.getBriefingScheduler().sync(config)
                    }
                  })
                  .catch(() => undefined)
              }
            },
            msg
          ),
    onCallbackTap: (input) => args.getApprovalSync().handleCallbackTap(input),
    onTelegramUsernameLearned: (username) => {
      if (!args.isDisposed()) {
        void args.configStore.setTelegramBotUsername(username).catch(() => undefined)
      }
    },
    onStatusChanged: (_ch, state) => {
      args.notifyChanged()
      if (state === 'connected' && !args.isDisposed()) {
        void args.getChatRouter().reconcilePendingNow().catch(() => undefined)
      }
    },
    ...(args.persistState
      ? {
          telegramOffsetStore: args.db
            ? createSqliteTelegramOffsetStore(args.db, legacyOffsetPath)
            : createTelegramOffsetStore(legacyOffsetPath)
        }
      : {})
  })
  return transports
}

export function createRuntimeImBridgeApprovalSync(args: {
  runtime: () => OrcaRuntimeService
  configStore: ImBridgeConfigStore
  transports: ImBridgeChannelTransports
  collectSecrets: () => Promise<string[]>
  persistState: boolean
  db?: ImBridgeDbRemote
  onPendingChanged: () => void
}): ImBridgeApprovalSync {
  const legacyApprovalsPath = defaultImBridgeApprovalsStatePath(defaultImBridgeConfigPath())
  return new ImBridgeApprovalSync({
    readConfig: async () => (await args.configStore.readConfig()).config,
    onProposalEvent: (listener) => args.runtime().pelagoOrg.onProposalEvent(listener),
    decideProposal: (input) => decideAndApplyPelagoProposal(args.runtime(), { ...input, origin: 'im-bridge' }),
    listPendingProposals: () => args.runtime().pelagoOrg.listOwnerProposals(200),
    onExternalCliAskEvent: (listener) => agentHookServer.externalPreToolUseGate.subscribe(listener),
    listPendingExternalCliAsks: () => Promise.resolve(agentHookServer.externalPreToolUseGate.listPendingAsks()),
    resolveExternalCliAsk: (input) => agentHookServer.externalPreToolUseGate.resolveAsk(input),
    botNameForSession: (sid) => botOfSessionOrPersona(args.runtime().bots, sid)?.name,
    sendApprovalCard: (input) => args.transports.sendApprovalCard(input),
    updateApprovalCard: (input) => args.transports.updateApprovalCard(input),
    collectSecrets: args.collectSecrets,
    db: args.db,
    getLocale: () => resolveRuntimeDigestLocale(args.runtime()),
    onPendingChanged: args.onPendingChanged,
    retryPipelineGateWithNote: (input) => retryRuntimePipelineGateWithNote(args.runtime(), input),
    ...(args.persistState
      ? {
          stateStore: args.db
            ? createSqliteApprovalStateStore(args.db, legacyApprovalsPath)
            : createImBridgeApprovalStateStore(legacyApprovalsPath)
        }
      : {})
  })
}

export function createRuntimeImBridgeChatRouter(args: {
  runtime: () => OrcaRuntimeService
  transports: ImBridgeChannelTransports
  collectSecrets: () => Promise<string[]>
  topicRouter?: FeishuTopicSessionRouter
  telegramGroupGuard?: TelegramGroupContinueGuard
  approvedDmChats?: ApprovedDmChatRegistry
  synthesizeVoiceReply?: VoiceReplySynthesizer
  db?: ImBridgeDbRemote
  isSessionAwaitingPrompt: (sessionId: string) => boolean
  onPendingChanged: () => void
}): ImBridgeChatRouter {
  return new ImBridgeChatRouter({
    listBots: () => args.runtime().bots.list(),
    listDepartments: () => args.runtime().pelagoOrg.listDepartments(),
    ensureBotChatSession: createScopedBotChatEnsurer({ runtime: args.runtime }),
    topicRouter: args.topicRouter,
    requireHost: () => requireStructuredHost(args.runtime()),
    downloadAttachment: (input) => args.transports.downloadAttachment(input),
    deliverReply: (input) => deliverRuntimeImTurnReply(args, input),
    verifyOwnerTarget: async (channel, dmChatId) => {
      const ch = (await args.runtime().imBridge.configStore.readConfig()).config[channel]
      return verifyImOwnerTarget({ channel, dmChatId, channelConfig: ch, approvedDmChats: args.approvedDmChats })
    },
    getLocale: () => resolveRuntimeDigestLocale(args.runtime()),
    collectSecrets: args.collectSecrets,
    db: args.db,
    isSessionAwaitingPrompt: args.isSessionAwaitingPrompt,
    resolveTurnRoute: (input) => resolveRuntimeImDirectTurnRoute(args.runtime(), input),
    onPendingChanged: args.onPendingChanged
  })
}

export function createRuntimeImBridgeCommandRouter(args: {
  runtime: () => OrcaRuntimeService
  configStore: ImBridgeConfigStore
  pairing: ImBridgePairingStore
  approvalSync: ImBridgeApprovalSync
  transports: ImBridgeChannelTransports
  notifyChanged: () => void
  collectSecrets: () => Promise<string[]>
}): ImBridgeCommandRouter {
  return new ImBridgeCommandRouter({
    pairing: args.pairing,
    listBots: () => args.runtime().bots.list(),
    listDepartments: () => args.runtime().pelagoOrg.listDepartments(),
    listDelegations: () => listTasks(args.runtime()),
    listPendingProposals: () => args.runtime().pelagoOrg.listOwnerProposals(MAX_OWNER_PROPOSALS),
    listPendingExternalCliAsks: () => Promise.resolve(agentHookServer.externalPreToolUseGate.listPendingAsks()),
    decideProposal: (input) => decideAndApplyPelagoProposal(args.runtime(), { ...input, origin: 'im-bridge' }),
    resolveExternalCliAsk: (input) => agentHookServer.externalPreToolUseGate.resolveAsk(input),
    listRecentEvents: async (sinceMs, limit) =>
      (await args.runtime().ztcEvents.engine.listEvents({ limit })).filter(
        (ev) => ev.occurredAt >= sinceMs
      ),
    listEventRules: () => args.runtime().ztcEvents.engine.listRules(),
    listPendingInlineApprovals: () => args.approvalSync.listPendingInlineApprovals(),
    isBotSessionWorking: (sid) => isImBotSessionWorking(args.runtime(), sid),
    setActiveBotId: async (channel: ImBridgeChannelId, botId: string) => {
      await args.configStore.setActiveBotId(channel, botId)
      args.notifyChanged()
    },
    stopBotSession: (bot, words) => cancelImBotActiveTurn(bot, words),
    switchBotModel: (bot, spec, words) => switchImBotModel(args.runtime(), bot, spec, words),
    repushPendingApprovals: (ch) => args.approvalSync.repushPendingForChannel(ch),
    generateBriefing: async ({ period, mode }) => {
      const rt = args.runtime()
      const res = await generatePelagoOperatingDigestOnHost(rt, {
        period,
        ...(mode ? { mode } : {}),
        locale: resolveRuntimeDigestLocale(rt),
        preserveSpan: true,
        upsertCard: period === 'daily'
      })
      return res.imMarkdown
    },
    pipelines: {
      listPipelines: () => args.runtime().pelagoPipelines.listDefinitions(false),
      listRuns: (limit) => args.runtime().pelagoPipelines.listRuns({ limit: limit ?? 5 }),
      getRun: (runId) => args.runtime().pelagoPipelines.getRun(runId),
      startRun: (pipelineId, input) =>
        args.runtime().pelagoPipelines.engine.startRun({
          pipelineId,
          ...(input && Object.keys(input).length > 0 ? { input } : {}),
          triggerKind: 'im',
          provenance: 'owner',
          actsForOwner: true
        }),
      pauseRun: (runId) => args.runtime().pelagoPipelines.engine.pauseRun(runId, false),
      resumeRun: (runId, note) => args.runtime().pelagoPipelines.engine.resumeRun(runId, note),
      decideGate: (runId, decision, note) =>
        args.runtime().pelagoPipelines.engine.decideGate(runId, decision, note),
      cancelRun: (runId) =>
        args.runtime().pelagoPipelines.engine.cancelRun(runId, 'Canceled via IM')
    },
    getLocale: () => resolveRuntimeDigestLocale(args.runtime()),
    getTelegramBotUsername: () =>
      args.transports.getMetrics('telegram').botIdentity?.replace(/^@/, ''),
    collectSecrets: args.collectSecrets
  })
}

export function createRuntimeImBridgeBriefingScheduler(args: {
  runtime: () => OrcaRuntimeService
  configStore: ImBridgeConfigStore
  transports: ImBridgeChannelTransports
  collectSecrets: () => Promise<string[]>
  persistState: boolean
  db?: ImBridgeDbRemote
}): ImBridgeBriefingScheduler {
  const legacyBriefingPath = join(
    dirname(defaultImBridgeConfigPath()),
    'pelago-im-bridge-briefing-state.json'
  )
  return new ImBridgeBriefingScheduler({
    readConfig: async () => (await args.configStore.readConfig()).config,
    listBots: () => args.runtime().bots.list(),
    listDelegations: () => listTasks(args.runtime()),
    listPendingProposals: () => args.runtime().pelagoOrg.listOwnerProposals(MAX_OWNER_PROPOSALS),
    listRecentEvents: async (sinceMs, limit) =>
      (await args.runtime().ztcEvents.engine.listEvents({ limit })).filter(
        (ev) => ev.occurredAt >= sinceMs
      ),
    listEventRules: () => args.runtime().ztcEvents.engine.listRules(),
    getLocale: () => resolveRuntimeDigestLocale(args.runtime()),
    isEmergencyStopped: () => isRuntimeEmergencyStopped(args.runtime()),
    buildExecutiveBriefing: async ({ period, now }) => {
      const rt = args.runtime()
      const [res, secrets] = await Promise.all([
        generatePelagoOperatingDigestOnHost(rt, {
          period,
          locale: resolveRuntimeDigestLocale(rt),
          preserveSpan: true,
          upsertCard: true,
          reuseRecentMs: DIGEST_SCHEDULED_REUSE_TTL_MS,
          now
        }),
        args.collectSecrets().catch(() => [])
      ])
      return { text: res.imMarkdown, secrets }
    },
    deliverBriefing: (input) =>
      args.transports.sendTextOrMarkdown({ ...input, markdown: true, template: 'blue' }),
    collectSecrets: args.collectSecrets,
    ...(args.persistState
      ? args.db
        ? { dateStore: createSqliteBriefingDateStore(args.db, legacyBriefingPath) }
        : { stateFilePath: legacyBriefingPath }
      : {})
  })
}
