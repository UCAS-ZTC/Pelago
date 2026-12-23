// Top-level runtime service wiring Feishu/Telegram transports, pairing, commands, chat, approvals & events.
import { dirname } from 'node:path'
import type {
  ImBridgeActivePairingInfo,
  ImBridgeChannelId,
  ImBridgeSnapshot,
  ImChannelDiagnosticReport
} from '../../shared/im-bridge/im-bridge-schemas'
import type { ZtcEventEnvelope } from '../../shared/ztc-events/ztc-event-types'
import type { BotsDbWorkerClient } from '../bots/db-worker/bots-db-worker-client'
import { subscribeSystemPowerLifecycle } from '../power/system-power-lifecycle'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { ImBridgeApprovalSync } from './im-bridge-approval-sync'
import type { ImBridgeBriefingScheduler } from './im-bridge-briefing-scheduler'
import type { ImBridgeChannelTransports } from './im-bridge-channel-transports'
import type { ImBridgeChatRouter } from './im-bridge-chat-router'
import type { ImBridgeCommandRouter } from './im-bridge-command-router'
import {
  createImBridgeConfigStore,
  defaultImBridgeConfigPath,
  type FeishuConfigUpdateInput,
  type ImBridgeConfigStore,
  type ImVoiceConfigUpdateInput,
  type TelegramConfigUpdateInput
} from './im-bridge-config-store'
import { runImBridgeChannelDiagnostic } from './im-bridge-diagnostics-runner'
import { registerImBridgeSpeechSettingsStore } from './im-bridge-local-stt'
import { imBridgeStoreFile, type ImBridgeDbRemote } from './im-bridge-sqlite-ops'
import { ImBridgeEventPush } from './im-bridge-event-push'
import {
  assertImChannelReadyForPairing,
  buildImBridgeSnapshot,
  collectMergedImSecrets,
  deliverOwnerImEventNotice,
  deliverOwnerImTestMessage
} from './im-bridge-owner-dispatch'
import { ImBridgePairingStore } from './im-bridge-pairing-store'
import {
  createRuntimeImBridgeApprovalSync,
  createRuntimeImBridgeBriefingScheduler,
  createRuntimeImBridgeChatRouter,
  createRuntimeImBridgeCommandRouter,
  createRuntimeImBridgeTransports,
  resolveRuntimeDigestLocale
} from './im-bridge-runtime-wiring'

export class ImBridgeRuntimeService {
  readonly configStore: ImBridgeConfigStore
  readonly pairing: ImBridgePairingStore
  readonly transports: ImBridgeChannelTransports
  readonly approvalSync: ImBridgeApprovalSync
  readonly chatRouter: ImBridgeChatRouter
  readonly commandRouter: ImBridgeCommandRouter
  readonly eventPush: ImBridgeEventPush
  readonly briefingScheduler: ImBridgeBriefingScheduler

  private started = false
  private disposed = false
  private readonly durableDb?: ImBridgeDbRemote
  private stopPowerWatch: (() => void) | null = null
  private reconcileQueue: Promise<void> = Promise.resolve()

  constructor(
    private readonly runtime: () => OrcaRuntimeService,
    private readonly notifyChanged: () => void,
    options?: { configStore?: ImBridgeConfigStore; db?: ImBridgeDbRemote }
  ) {
    this.configStore = options?.configStore ?? createImBridgeConfigStore()
    this.durableDb = options?.db
    this.pairing = new ImBridgePairingStore(this.configStore)
    if (!options?.configStore) {
      registerImBridgeSpeechSettingsStore({
        getSettings: () => this.runtime().requireStore().getSettings()
      })
    }

    const collectSecrets = () => collectMergedImSecrets(this.configStore)
    const persistState = !options?.configStore

    this.transports = createRuntimeImBridgeTransports({
      configStore: this.configStore,
      getCommandRouter: () => this.commandRouter,
      getChatRouter: () => this.chatRouter,
      getApprovalSync: () => this.approvalSync,
      getBriefingScheduler: () => this.briefingScheduler,
      getLocale: () => resolveRuntimeDigestLocale(this.runtime()),
      isDisposed: () => this.disposed,
      notifyChanged: this.notifyChanged,
      persistState,
      db: this.durableDb
    })

    this.approvalSync = createRuntimeImBridgeApprovalSync({
      runtime: this.runtime,
      configStore: this.configStore,
      transports: this.transports,
      collectSecrets,
      persistState,
      db: this.durableDb,
      onPendingChanged: this.notifyChanged
    })

    this.chatRouter = createRuntimeImBridgeChatRouter({
      runtime: this.runtime,
      transports: this.transports,
      collectSecrets,
      db: this.durableDb,
      isSessionAwaitingPrompt: (sid) => this.approvalSync.isSessionAwaitingPrompt(sid),
      onPendingChanged: this.notifyChanged
    })

    this.commandRouter = createRuntimeImBridgeCommandRouter({
      runtime: this.runtime,
      configStore: this.configStore,
      pairing: this.pairing,
      approvalSync: this.approvalSync,
      transports: this.transports,
      notifyChanged: this.notifyChanged,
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

    this.briefingScheduler = createRuntimeImBridgeBriefingScheduler({
      runtime: this.runtime,
      configStore: this.configStore,
      transports: this.transports,
      collectSecrets,
      persistState,
      db: this.durableDb
    })
  }

  startIfEnabled(): void {
    if (!this.disposed) {
      void this.reconcileTransports().catch((err: unknown) => { console.warn('[im-bridge] startup reconcile failed', err) })
    }
  }
  notifyHostWake(): void {
    if (!this.disposed) {
      this.transports.notifyHostWake()
      this.briefingScheduler.notifyHostWake()
      void this.chatRouter.reconcilePendingNow().catch(() => undefined)
    }
  }

  async deliverSharedScheduledBriefing(event: {
    period: 'daily' | 'weekly'; dateKey: string; weekKey?: string; locale: 'en' | 'zh' | 'zh-Hant'; imMarkdown: string
  }): Promise<void> {
    await this.reconcileQueue.catch(() => undefined)
    if (!this.disposed && this.started) {
      return this.briefingScheduler.deliverSharedScheduledBriefing(event)
    }
  }

  flushPersistence = (): Promise<void> => this.approvalSync.flushPersistence()

  dispose(): void {
    if (this.disposed) { return }
    this.disposed = true
    this.stopPowerWatch?.(); this.stopPowerWatch = null
    this.briefingScheduler.dispose(); this.eventPush.dispose(); this.approvalSync.dispose(); this.chatRouter.dispose()
    this.transports.stopAll()
  }

  private ensureSubsystemsStarted(): void {
    if (this.started || this.disposed) { return }
    this.started = true
    this.approvalSync.start(); this.chatRouter.start(); this.eventPush.start()
    let armed = false
    this.stopPowerWatch = subscribeSystemPowerLifecycle({
      onSuspend: () => undefined,
      onResume: () => { if (armed) { this.notifyHostWake() } }
    })
    armed = true
  }

  private runSerialized<T>(task: () => Promise<T>): Promise<T> {
    const run = this.reconcileQueue.then(task, task)
    this.reconcileQueue = run.then(() => undefined, () => undefined)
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
      const [feishuSecret, telegramSecret] = await Promise.all([
        this.configStore.vault.getSecret('feishu').catch(() => null),
        this.configStore.vault.getSecret('telegram').catch(() => null)
      ])
      if (!this.disposed) {
        // Reconcile transports BEFORE starting subsystems so recovered pending replies/cards find live clients.
        this.transports.reconcile(
          config,
          { feishu: feishuSecret, telegram: telegramSecret },
          forceChannel
        )
        if (anyEnabled) {
          this.ensureSubsystemsStarted()
          void this.chatRouter.reconcilePendingNow().catch(() => undefined)
        }
        this.briefingScheduler.sync(config)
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
      pairing: this.pairing,
      getPendingReplyCounts: () => this.chatRouter.getPendingReplyCounts(),
      getPendingPromptCounts: () => this.approvalSync.getPendingPromptCounts(),
      durableStoreReady: Boolean(this.durableDb)
    })

  async updateFeishu(patch: FeishuConfigUpdateInput): Promise<ImBridgeSnapshot> {
    this.assertAlive()
    await this.configStore.updateFeishu(patch)
    return this.finishMutated()
  }

  async updateTelegram(patch: TelegramConfigUpdateInput): Promise<ImBridgeSnapshot> {
    this.assertAlive()
    await this.configStore.updateTelegram(patch)
    return this.finishMutated()
  }

  async updateVoice(patch: ImVoiceConfigUpdateInput): Promise<ImBridgeSnapshot> {
    this.assertAlive()
    await this.configStore.updateVoice(patch)
    this.notifyChanged()
    return this.getSnapshot()
  }

  diagnose = (channel: ImBridgeChannelId): Promise<ImChannelDiagnosticReport> => {
    this.assertAlive()
    return runImBridgeChannelDiagnostic(
      {
        configStore: this.configStore,
        getLocale: () => resolveRuntimeDigestLocale(this.runtime()),
        onTelegramCommandSync: (sync) => this.transports.recordTelegramCommandSync(sync)
      },
      channel
    )
  }

  private assertAlive(): void { if (this.disposed) { throw new Error('IM Bridge service is stopped.') } }

  startPairing(channel: ImBridgeChannelId): Promise<{ pairing: ImBridgeActivePairingInfo; snapshot: ImBridgeSnapshot }> {
    return this.runSerialized(async () => {
      this.assertAlive()
      await assertImChannelReadyForPairing(this.configStore, channel)
      this.assertAlive()
      this.ensureSubsystemsStarted()
      this.approvalSync.invalidateChannel(channel)
      this.chatRouter.invalidateChannel(channel)
      const pairing = this.pairing.startPairing(channel)
      this.notifyChanged()
      return { pairing, snapshot: await this.getSnapshot() }
    })
  }

  revokePairing(channel: ImBridgeChannelId): Promise<ImBridgeSnapshot> {
    return this.runSerialized(async () => {
      this.assertAlive()
      this.approvalSync.invalidateChannel(channel)
      this.chatRouter.invalidateChannel(channel)
      await this.pairing.revokePairing(channel)
      const { config } = await this.configStore.readConfig()
      this.briefingScheduler.sync(config)
      this.notifyChanged()
      return this.getSnapshot()
    })
  }

  testSend = (channel: ImBridgeChannelId, message?: string): Promise<{ ok: true; messageId: string }> =>
    deliverOwnerImTestMessage(
      { configStore: this.configStore, transports: this.transports, reconcile: () => this.reconcileTransports(), notifyChanged: this.notifyChanged },
      channel, message
    )

  sendBriefing = async (channel: ImBridgeChannelId): Promise<{ ok: true }> => {
    this.assertAlive(); await this.reconcileTransports()
    const res = await this.briefingScheduler.sendBriefingNow(channel)
    this.notifyChanged()
    return res
  }

  reconnect = (channel?: ImBridgeChannelId): Promise<ImBridgeSnapshot> => this.finishMutated(channel ?? 'all')
}

export const createRuntimeImBridge = (
  runtime: OrcaRuntimeService, notifyChanged: () => void, botsDb?: BotsDbWorkerClient
): ImBridgeRuntimeService =>
  new ImBridgeRuntimeService(
    () => runtime, notifyChanged,
    botsDb ? { db: botsDb.imBridge(imBridgeStoreFile(dirname(defaultImBridgeConfigPath()))) } : undefined
  )
