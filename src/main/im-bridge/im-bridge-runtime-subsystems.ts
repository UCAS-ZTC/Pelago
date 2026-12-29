// Subsystem assembly helper for ImBridgeRuntimeService.
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { ImBridgeApprovalSync } from './im-bridge-approval-sync'
import type { ImBridgeBriefingScheduler } from './im-bridge-briefing-scheduler'
import type { ImBridgeChannelTransports } from './im-bridge-channel-transports'
import type { ImBridgeChatRouter } from './im-bridge-chat-router'
import type { ImBridgeCommandRouter } from './im-bridge-command-router'
import type { ImBridgeConfigStore } from './im-bridge-config-store'
import { FeishuTopicSessionRouter } from './feishu-topic-isolation'
import { ImBridgeEventPush } from './im-bridge-event-push'
import { ImBridgeExtendedChannels } from './im-bridge-extended-channels'
import { dispatchExtendedImEmployeeTurn } from './im-bridge-extended-turn'
import { collectMergedImSecrets } from './im-bridge-owner-dispatch'
import type { ImBridgePairingStore } from './im-bridge-pairing-store'
import { ApprovedDmChatRegistry } from './im-bridge-scoped-sessions'
import { TelegramGroupContinueGuard } from './telegram-group-guard'
import {
  createRuntimeImBridgeApprovalSync,
  createRuntimeImBridgeBriefingScheduler,
  createRuntimeImBridgeChatRouter,
  createRuntimeImBridgeCommandRouter,
  createRuntimeImBridgeTransports,
  resolveRuntimeDigestLocale
} from './im-bridge-runtime-wiring'
import type { ImBridgeDbRemote } from './im-bridge-sqlite-ops'

export type ImBridgeSubsystems = {
  transports: ImBridgeChannelTransports
  approvalSync: ImBridgeApprovalSync
  chatRouter: ImBridgeChatRouter
  commandRouter: ImBridgeCommandRouter
  eventPush: ImBridgeEventPush
  briefingScheduler: ImBridgeBriefingScheduler
  extended: ImBridgeExtendedChannels
}

export function createImBridgeSubsystems(args: {
  runtime: () => OrcaRuntimeService
  configStore: ImBridgeConfigStore
  pairing: ImBridgePairingStore
  isDisposed: () => boolean
  notifyChanged: () => void
  persistState: boolean
  db?: ImBridgeDbRemote
}): ImBridgeSubsystems {
  const collectSecrets = () => collectMergedImSecrets(args.configStore)
  let commandRouter: ImBridgeCommandRouter | undefined
  let chatRouter: ImBridgeChatRouter | undefined
  let approvalSync: ImBridgeApprovalSync | undefined
  let briefingScheduler: ImBridgeBriefingScheduler | undefined

  const topicRouter = new FeishuTopicSessionRouter()
  const telegramGroupGuard = new TelegramGroupContinueGuard()
  const approvedDmChats = new ApprovedDmChatRegistry()
  const extended = new ImBridgeExtendedChannels({
    collectSecrets,
    notifyChanged: args.notifyChanged,
    pairing: args.pairing,
    onApprovedDmChat: (ch, cid, uid) => approvedDmChats.record(ch, cid, uid),
    pipeline: {
      getCommandRouter: () => commandRouter,
      getChatRouter: () => chatRouter,
      getApprovalSync: () => approvalSync,
      dispatchEmployeeChat: (input) =>
        dispatchExtendedImEmployeeTurn({
          runtime: args.runtime,
          collectSecrets,
          ...input
        })
    }
  })

  const transports = createRuntimeImBridgeTransports({
    configStore: args.configStore,
    getCommandRouter: () => commandRouter!,
    getChatRouter: () => chatRouter!,
    getApprovalSync: () => approvalSync!,
    getBriefingScheduler: () => briefingScheduler!,
    getLocale: () => resolveRuntimeDigestLocale(args.runtime()),
    blockedSenders: extended.blockedSenders,
    topicRouter,
    telegramGroupGuard,
    approvedDmChats,
    isDisposed: args.isDisposed,
    notifyChanged: args.notifyChanged,
    persistState: args.persistState,
    db: args.db
  })

  approvalSync = createRuntimeImBridgeApprovalSync({
    runtime: args.runtime,
    configStore: args.configStore,
    transports,
    collectSecrets,
    persistState: args.persistState,
    db: args.db,
    onPendingChanged: args.notifyChanged
  })

  chatRouter = createRuntimeImBridgeChatRouter({
    runtime: args.runtime,
    transports,
    collectSecrets,
    topicRouter,
    telegramGroupGuard,
    approvedDmChats,
    db: args.db,
    isSessionAwaitingPrompt: (sid) => approvalSync!.isSessionAwaitingPrompt(sid),
    onPendingChanged: args.notifyChanged
  })

  commandRouter = createRuntimeImBridgeCommandRouter({
    runtime: args.runtime,
    configStore: args.configStore,
    pairing: args.pairing,
    approvalSync,
    transports,
    notifyChanged: args.notifyChanged,
    collectSecrets
  })

  const eventPush = new ImBridgeEventPush({
    onEventEmitted: (listener) => args.runtime().ztcEvents.engine.onEventEmitted(listener),
    readConfig: async () => (await args.configStore.readConfig()).config,
    deliverNotice: async (input) => {
      await transports.deliverNotice(input)
    },
    collectSecrets,
    getLocale: () => resolveRuntimeDigestLocale(args.runtime()),
    botName: (botId) => args.runtime().bots.list().find((bot) => bot.id === botId)?.name ?? null
  })

  briefingScheduler = createRuntimeImBridgeBriefingScheduler({
    runtime: args.runtime,
    configStore: args.configStore,
    transports,
    collectSecrets,
    persistState: args.persistState,
    db: args.db
  })

  return { transports, approvalSync, chatRouter, commandRouter, eventPush, briefingScheduler, extended }
}
