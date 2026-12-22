// Runtime wiring factory building ImBridgeCommandRouter bound to live OrcaRuntimeService.
import { dirname, join } from 'node:path'
import type { PelagoDigestLocale } from '../../shared/ztc-bots/pelago-operating-digest-rpc'
import { generatePelagoOperatingDigestOnHost } from '../bots/pelago-org/pelago-operating-digest-service'
import { normalizeHostDigestLocale } from '../bots/pelago-org/pelago-operating-digest-labels'
import type { ImBridgeChannelId } from '../../shared/im-bridge/im-bridge-schemas'
import { runtimeBotChats } from '../bots/bot-chat-session'
import { botOfSessionOrPersona } from '../bots/bot-session-tabs'
import { requireStructuredHost } from '../bots/bot-structured-host'
import { decideAndApplyPelagoProposal } from '../bots/pelago-org/pelago-proposal-decision'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { ImBridgeApprovalSync } from './im-bridge-approval-sync'
import { ImBridgeBriefingScheduler } from './im-bridge-briefing-scheduler'
import {
  cancelImBotActiveTurn,
  isImBotSessionWorking,
  switchImBotModel
} from './im-bridge-bot-controls'
import { ImBridgeChannelTransports } from './im-bridge-channel-transports'
import { ImBridgeChatRouter } from './im-bridge-chat-router'
import { ImBridgeCommandRouter } from './im-bridge-command-router'
import { defaultImBridgeConfigPath, type ImBridgeConfigStore } from './im-bridge-config-store'
import { dispatchInboundImMessage } from './im-bridge-owner-dispatch'
import type { ImBridgePairingStore } from './im-bridge-pairing-store'
import {
  createImBridgeApprovalStateStore,
  createTelegramOffsetStore,
  defaultImBridgeApprovalsStatePath,
  defaultImBridgeTelegramOffsetPath
} from './im-bridge-state-store'

export function createRuntimeImBridgeTransports(args: {
  configStore: ImBridgeConfigStore
  getCommandRouter: () => ImBridgeCommandRouter
  getChatRouter: () => ImBridgeChatRouter
  getApprovalSync: () => ImBridgeApprovalSync
  getBriefingScheduler: () => ImBridgeBriefingScheduler
  isDisposed: () => boolean
  notifyChanged: () => void
  persistState: boolean
}): ImBridgeChannelTransports {
  const transports = new ImBridgeChannelTransports({
    onInboundMessage: (msg) =>
      args.isDisposed()
        ? Promise.resolve()
        : dispatchInboundImMessage(
            {
              configStore: args.configStore,
              commandRouter: args.getCommandRouter(),
              chatRouter: args.getChatRouter(),
              transports,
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
    onStatusChanged: () => args.notifyChanged(),
    ...(args.persistState
      ? {
          telegramOffsetStore: createTelegramOffsetStore(
            defaultImBridgeTelegramOffsetPath(defaultImBridgeConfigPath())
          )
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
}): ImBridgeApprovalSync {
  return new ImBridgeApprovalSync({
    readConfig: async () => (await args.configStore.readConfig()).config,
    onProposalEvent: (listener) => args.runtime().pelagoOrg.onProposalEvent(listener),
    decideProposal: (input) =>
      decideAndApplyPelagoProposal(args.runtime(), { ...input, origin: 'im-bridge' }),
    listPendingProposals: () => args.runtime().pelagoOrg.listProposals('pending', 20),
    botNameForSession: (sid) => botOfSessionOrPersona(args.runtime().bots, sid)?.name,
    sendApprovalCard: (input) => args.transports.sendApprovalCard(input),
    updateApprovalCard: (input) => args.transports.updateApprovalCard(input),
    collectSecrets: args.collectSecrets,
    ...(args.persistState
      ? {
          stateStore: createImBridgeApprovalStateStore(
            defaultImBridgeApprovalsStatePath(defaultImBridgeConfigPath())
          )
        }
      : {})
  })
}

export function createRuntimeImBridgeChatRouter(args: {
  runtime: () => OrcaRuntimeService
  transports: ImBridgeChannelTransports
  collectSecrets: () => Promise<string[]>
}): ImBridgeChatRouter {
  return new ImBridgeChatRouter({
    listBots: () => args.runtime().bots.list(),
    listDepartments: () => args.runtime().pelagoOrg.listDepartments(),
    ensureBotChatSession: (botId) => runtimeBotChats(args.runtime()).ensure(botId),
    requireHost: () => requireStructuredHost(args.runtime()),
    deliverReply: async ({
      channel,
      dmChatId,
      replyToMessageId,
      botName,
      text,
      failed,
      plainTextFallback
    }) => {
      await args.transports.sendTextOrMarkdown({
        channel,
        dmChatId,
        replyToMessageId,
        ...(plainTextFallback ? {} : { title: failed ? `${botName} · Error` : botName }),
        text,
        markdown: !plainTextFallback,
        template: failed ? 'red' : 'blue'
      })
    },
    collectSecrets: args.collectSecrets
  })
}

function resolveRuntimeDigestLocale(runtime: OrcaRuntimeService): PelagoDigestLocale {
  try {
    const settings = (
      runtime as unknown as { store?: { getSettings?: () => { uiLanguage?: string } } }
    ).store?.getSettings?.()
    return normalizeHostDigestLocale(settings?.uiLanguage)
  } catch {
    return 'en'
  }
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
    listDelegations: () => args.runtime().pelagoOrg.listDelegations({ limit: 100 }),
    listPendingProposals: () => args.runtime().pelagoOrg.listProposals('pending', 20),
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
    stopBotSession: (bot) => cancelImBotActiveTurn(bot),
    switchBotModel: (bot, spec) => switchImBotModel(args.runtime(), bot, spec),
    repushPendingApprovals: (ch) => args.approvalSync.repushPendingForChannel(ch),
    generateBriefing: async ({ period, mode }) => {
      const rt = args.runtime()
      const res = await generatePelagoOperatingDigestOnHost(rt, {
        period,
        ...(mode ? { mode } : {}),
        locale: resolveRuntimeDigestLocale(rt),
        upsertCard: false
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
}): ImBridgeBriefingScheduler {
  return new ImBridgeBriefingScheduler({
    readConfig: async () => (await args.configStore.readConfig()).config,
    listBots: () => args.runtime().bots.list(),
    listDelegations: () => args.runtime().pelagoOrg.listDelegations({ limit: 100 }),
    listPendingProposals: () => args.runtime().pelagoOrg.listProposals('pending', 20),
    listRecentEvents: async (sinceMs, limit) =>
      (await args.runtime().ztcEvents.engine.listEvents({ limit })).filter(
        (ev) => ev.occurredAt >= sinceMs
      ),
    listEventRules: () => args.runtime().ztcEvents.engine.listRules(),
    buildExecutiveBriefing: async ({ period, now }) => {
      const rt = args.runtime()
      const [res, secrets] = await Promise.all([
        generatePelagoOperatingDigestOnHost(rt, {
          period,
          locale: resolveRuntimeDigestLocale(rt),
          upsertCard: false,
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
      ? {
          stateFilePath: join(
            dirname(defaultImBridgeConfigPath()),
            'pelago-im-bridge-briefing-state.json'
          )
        }
      : {})
  })
}
