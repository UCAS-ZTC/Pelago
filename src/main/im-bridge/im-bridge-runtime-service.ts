// Top-level runtime service wiring Feishu/Telegram transports, pairing, commands, chat, approvals & events.
import type {
  ImBridgeActivePairingInfo,
  ImBridgeChannelId,
  ImBridgeSnapshot
} from '../../shared/im-bridge/im-bridge-schemas'
import type { ZtcEventEnvelope } from '../../shared/ztc-events/ztc-event-types'
import { runtimeBotChats } from '../bots/bot-chat-session'
import { botOfSession } from '../bots/bot-session-tabs'
import { requireStructuredHost } from '../bots/bot-structured-host'
import { decideAndApplyPelagoProposal } from '../bots/pelago-org/pelago-proposal-decision'
import { subscribeSystemPowerLifecycle } from '../power/system-power-lifecycle'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { ImBridgeApprovalSync } from './im-bridge-approval-sync'
import {
  cancelImBotActiveTurn,
  isImBotSessionWorking,
  switchImBotModel
} from './im-bridge-bot-controls'
import { ImBridgeChannelTransports } from './im-bridge-channel-transports'
import { ImBridgeChatRouter } from './im-bridge-chat-router'
import { ImBridgeCommandRouter } from './im-bridge-command-router'
import {
  createImBridgeConfigStore,
  type FeishuConfigUpdateInput,
  type ImBridgeConfigStore,
  type TelegramConfigUpdateInput
} from './im-bridge-config-store'
import { ImBridgeEventPush } from './im-bridge-event-push'
import {
  assertImChannelReadyForPairing,
  buildImBridgeSnapshot,
  collectMergedImSecrets,
  deliverOwnerImEventNotice,
  deliverOwnerImTestMessage,
  dispatchInboundImMessage
} from './im-bridge-owner-dispatch'
import { ImBridgePairingStore } from './im-bridge-pairing-store'

export class ImBridgeRuntimeService {
  readonly configStore: ImBridgeConfigStore
  readonly pairing: ImBridgePairingStore
  readonly transports: ImBridgeChannelTransports
  readonly approvalSync: ImBridgeApprovalSync
  readonly chatRouter: ImBridgeChatRouter
  readonly commandRouter: ImBridgeCommandRouter
  readonly eventPush: ImBridgeEventPush

  private started = false
  private disposed = false
  private stopPowerWatch: (() => void) | null = null
  private reconcileQueue: Promise<void> = Promise.resolve()

  constructor(
    private readonly runtime: () => OrcaRuntimeService,
    private readonly notifyChanged: () => void,
    options?: { configStore?: ImBridgeConfigStore }
  ) {
    this.configStore = options?.configStore ?? createImBridgeConfigStore()
    this.pairing = new ImBridgePairingStore(this.configStore)

    const collectSecrets = () => collectMergedImSecrets(this.configStore)

    this.transports = new ImBridgeChannelTransports({
      onInboundMessage: (msg) =>
        this.disposed
          ? Promise.resolve()
          : dispatchInboundImMessage(
              {
                configStore: this.configStore,
                commandRouter: this.commandRouter,
                chatRouter: this.chatRouter,
                transports: this.transports,
                notifyChanged: this.notifyChanged
              },
              msg
            ),
      onCallbackTap: (input) => this.approvalSync.handleCallbackTap(input),
      onTelegramUsernameLearned: (username) => {
        if (!this.disposed) {
          void this.configStore.setTelegramBotUsername(username).catch(() => undefined)
        }
      },
      onStatusChanged: () => this.notifyChanged()
    })

    this.approvalSync = new ImBridgeApprovalSync({
      readConfig: async () => (await this.configStore.readConfig()).config,
      onProposalEvent: (listener) => this.runtime().pelagoOrg.onProposalEvent(listener),
      decideProposal: (input) => decideAndApplyPelagoProposal(this.runtime(), input),
      listPendingProposals: () => this.runtime().pelagoOrg.listProposals('pending', 20),
      botNameForSession: (sid) => botOfSession(this.runtime().bots, sid)?.name,
      sendApprovalCard: (input) => this.transports.sendApprovalCard(input),
      updateApprovalCard: (input) => this.transports.updateApprovalCard(input),
      collectSecrets
    })

    this.chatRouter = new ImBridgeChatRouter({
      listBots: () => this.runtime().bots.list(),
      listDepartments: () => this.runtime().pelagoOrg.listDepartments(),
      ensureBotChatSession: (botId) => runtimeBotChats(this.runtime()).ensure(botId),
      requireHost: () => requireStructuredHost(this.runtime()),
      deliverReply: async ({ channel, dmChatId, replyToMessageId, botName, text, failed }) => {
        await this.transports.sendTextOrMarkdown({
          channel,
          dmChatId,
          replyToMessageId,
          title: failed ? `${botName} · Error` : botName,
          text,
          markdown: true,
          template: failed ? 'red' : 'blue'
        })
      },
      collectSecrets
    })

    this.commandRouter = new ImBridgeCommandRouter({
      pairing: this.pairing,
      listBots: () => this.runtime().bots.list(),
      listDepartments: () => this.runtime().pelagoOrg.listDepartments(),
      listDelegations: () => this.runtime().pelagoOrg.listDelegations({ limit: 100 }),
      listPendingProposals: () => this.runtime().pelagoOrg.listProposals('pending', 20),
      listRecentEvents: async (sinceMs, limit) =>
        (await this.runtime().ztcEvents.engine.listEvents({ limit })).filter(
          (ev) => ev.occurredAt >= sinceMs
        ),
      listEventRules: () => this.runtime().ztcEvents.engine.listRules(),
      listPendingInlineApprovals: () => this.approvalSync.listPendingInlineApprovals(),
      isBotSessionWorking: (sid) => isImBotSessionWorking(this.runtime(), sid),
      setActiveBotId: async (channel, botId) => {
        await this.configStore.setActiveBotId(channel, botId)
        this.notifyChanged()
      },
      stopBotSession: (bot) => cancelImBotActiveTurn(bot),
      switchBotModel: (bot, spec) => switchImBotModel(this.runtime(), bot, spec),
      repushPendingApprovals: (ch) => this.approvalSync.repushPendingForChannel(ch),
      pipelines: {
        listPipelines: () => this.runtime().pelagoPipelines.listDefinitions(false),
        listRuns: (limit) => this.runtime().pelagoPipelines.listRuns({ limit: limit ?? 5 }),
        getRun: (runId) => this.runtime().pelagoPipelines.getRun(runId),
        startRun: (pipelineId) =>
          this.runtime().pelagoPipelines.engine.startRun({
            pipelineId,
            triggerKind: 'im',
            provenance: 'owner',
            actsForOwner: true
          }),
        pauseRun: (runId) => this.runtime().pelagoPipelines.engine.pauseRun(runId, false),
        resumeRun: (runId, note) => this.runtime().pelagoPipelines.engine.resumeRun(runId, note),
        cancelRun: (runId) => this.runtime().pelagoPipelines.engine.cancelRun(runId, 'Canceled via IM')
      },
      getTelegramBotUsername: () =>
        this.transports.getMetrics('telegram').botIdentity?.replace(/^@/, ''),
      collectSecrets
    })

    this.eventPush = new ImBridgeEventPush({
      onEventEmitted: (listener) => this.runtime().ztcEvents.engine.onEventEmitted(listener),
      readConfig: async () => (await this.configStore.readConfig()).config,
      deliverNotice: async (input) => {
        await this.transports.deliverNotice(input)
      },
      collectSecrets
    })
  }

  startIfEnabled(): void {
    if (!this.disposed) {
      void this.reconcileTransports().catch((err: unknown) => {
        console.warn('[im-bridge] startup reconcile failed', err)
      })
    }
  }
  notifyHostWake(): void {
    if (!this.disposed) {
      this.transports.notifyHostWake()
    }
  }

  dispose(): void {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this.stopPowerWatch?.()
    this.stopPowerWatch = null
    this.eventPush.dispose()
    this.approvalSync.dispose()
    this.chatRouter.dispose()
    this.transports.stopAll()
  }

  private ensureSubsystemsStarted(): void {
    if (this.started || this.disposed) {
      return
    }
    this.started = true
    this.approvalSync.start()
    this.chatRouter.start()
    this.eventPush.start()
    let armed = false
    this.stopPowerWatch = subscribeSystemPowerLifecycle({
      onSuspend: () => undefined,
      onResume: () => {
        if (armed) {
          this.notifyHostWake()
        }
      }
    })
    armed = true
  }

  private runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const run = this.reconcileQueue.then(task, task)
    this.reconcileQueue = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  private reconcileTransports(forceChannel?: ImBridgeChannelId | 'all'): Promise<void> {
    return this.runSerialized(async () => {
      if (this.disposed) {
        return
      }
      const { config } = await this.configStore.readConfig()
      if (this.disposed) {
        return
      }
      const anyEnabled = config.feishu.enabled || config.telegram.enabled
      if (!anyEnabled && !this.started) {
        return
      }
      if (anyEnabled) {
        this.ensureSubsystemsStarted()
      }
      const [feishuSecret, telegramSecret] = await Promise.all([
        this.configStore.vault.getSecret('feishu').catch(() => null),
        this.configStore.vault.getSecret('telegram').catch(() => null)
      ])
      if (!this.disposed) {
        this.transports.reconcile(
          config,
          { feishu: feishuSecret, telegram: telegramSecret },
          forceChannel
        )
      }
    })
  }

  notifyOwnerIm(input: {
    channels?: readonly ImBridgeChannelId[]
    title?: string
    message: string
    severity?: 'info' | 'warning' | 'critical'
    event: ZtcEventEnvelope
  }): Promise<string> {
    return deliverOwnerImEventNotice(
      { configStore: this.configStore, transports: this.transports },
      input
    )
  }

  private async finishMutated(forceChannel?: ImBridgeChannelId | 'all'): Promise<ImBridgeSnapshot> {
    await this.reconcileTransports(forceChannel)
    this.notifyChanged()
    return this.getSnapshot()
  }

  getSnapshot = (): Promise<ImBridgeSnapshot> =>
    buildImBridgeSnapshot({
      configStore: this.configStore,
      transports: this.transports,
      pairing: this.pairing
    })

  async updateFeishu(patch: FeishuConfigUpdateInput): Promise<ImBridgeSnapshot> {
    await this.configStore.updateFeishu(patch)
    return this.finishMutated()
  }

  async updateTelegram(patch: TelegramConfigUpdateInput): Promise<ImBridgeSnapshot> {
    await this.configStore.updateTelegram(patch)
    return this.finishMutated()
  }

  private assertAlive(): void {
    if (this.disposed) {
      throw new Error('IM Bridge service is stopped.')
    }
  }

  startPairing(
    channel: ImBridgeChannelId
  ): Promise<{ pairing: ImBridgeActivePairingInfo; snapshot: ImBridgeSnapshot }> {
    return this.runSerialized(async () => {
      this.assertAlive()
      await assertImChannelReadyForPairing(this.configStore, channel)
      this.assertAlive()
      this.ensureSubsystemsStarted()
      this.approvalSync.invalidateChannel(channel)
      const pairing = this.pairing.startPairing(channel)
      this.notifyChanged()
      return { pairing, snapshot: await this.getSnapshot() }
    })
  }

  revokePairing(channel: ImBridgeChannelId): Promise<ImBridgeSnapshot> {
    return this.runSerialized(async () => {
      this.assertAlive()
      this.approvalSync.invalidateChannel(channel)
      await this.pairing.revokePairing(channel)
      this.notifyChanged()
      return this.getSnapshot()
    })
  }

  testSend = (
    channel: ImBridgeChannelId,
    message?: string
  ): Promise<{ ok: true; messageId: string }> =>
    deliverOwnerImTestMessage(
      {
        configStore: this.configStore,
        transports: this.transports,
        reconcile: () => this.reconcileTransports(),
        notifyChanged: this.notifyChanged
      },
      channel,
      message
    )

  reconnect = (channel?: ImBridgeChannelId): Promise<ImBridgeSnapshot> =>
    this.finishMutated(channel ?? 'all')
}

export const createRuntimeImBridge = (
  runtime: OrcaRuntimeService,
  notifyChanged: () => void
): ImBridgeRuntimeService => new ImBridgeRuntimeService(() => runtime, notifyChanged)
