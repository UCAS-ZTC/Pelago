// Top-level runtime service wiring Feishu/Telegram transports, pairing, commands, chat, approvals & events.
import { dirname } from 'node:path'
import {
  isSafeImChannelId,
  type ImBridgeActivePairingInfo,
  type ImBridgeChannelId,
  type ImBridgeSnapshot,
  type ImChannelDiagnosticReport
} from '../../shared/im-bridge/im-bridge-schemas'
import {
  defaultImChannelAdapterRegistry,
  type ImChannelAdapterRegistry
} from './im-bridge-adapter-registry'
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
import type { ImBridgeEventPush } from './im-bridge-event-push'
import type { ImBridgeExtendedChannels } from './im-bridge-extended-channels'
import {
  assertImChannelReadyForPairing,
  buildImBridgeSnapshot,
  deliverOwnerImEventNotice,
  deliverOwnerImTestMessage
} from './im-bridge-owner-dispatch'
import { ImBridgePairingStore } from './im-bridge-pairing-store'
import { createImBridgeSubsystems } from './im-bridge-runtime-subsystems'
import { resolveRuntimeDigestLocale } from './im-bridge-runtime-wiring'

export class ImBridgeRuntimeService {
  readonly registry: ImChannelAdapterRegistry
  readonly configStore: ImBridgeConfigStore
  readonly pairing: ImBridgePairingStore
  readonly transports: ImBridgeChannelTransports
  readonly approvalSync: ImBridgeApprovalSync
  readonly chatRouter: ImBridgeChatRouter
  readonly commandRouter: ImBridgeCommandRouter
  readonly eventPush: ImBridgeEventPush
  readonly briefingScheduler: ImBridgeBriefingScheduler
  readonly extended: ImBridgeExtendedChannels

  private started = false
  private disposed = false
  private readonly durableDb?: ImBridgeDbRemote
  private stopPowerWatch: (() => void) | null = null
  private reconcileQueue: Promise<void> = Promise.resolve()

  constructor(
    private readonly runtime: () => OrcaRuntimeService,
    private readonly notifyChanged: () => void,
    options?: {
      configStore?: ImBridgeConfigStore
      db?: ImBridgeDbRemote
      registry?: ImChannelAdapterRegistry
    }
  ) {
    this.registry = options?.registry ?? defaultImChannelAdapterRegistry
    this.configStore =
      options?.configStore ?? createImBridgeConfigStore({ registry: this.registry })
    this.durableDb = options?.db
    this.pairing = new ImBridgePairingStore(this.configStore)
    if (!options?.configStore) {
      registerImBridgeSpeechSettingsStore({
        getSettings: () => this.runtime().requireStore().getSettings()
      })
    }

    const subsystems = createImBridgeSubsystems({
      runtime: this.runtime,
      configStore: this.configStore,
      pairing: this.pairing,
      isDisposed: () => this.disposed,
      notifyChanged: this.notifyChanged,
      persistState: !options?.configStore,
      db: this.durableDb
    })
    this.transports = subsystems.transports
    if (options?.registry) {
      this.transports.setRegistry(options.registry)
    }
    this.approvalSync = subsystems.approvalSync
    this.chatRouter = subsystems.chatRouter
    this.commandRouter = subsystems.commandRouter
    this.eventPush = subsystems.eventPush
    this.briefingScheduler = subsystems.briefingScheduler
    this.extended = subsystems.extended
  }

  startIfEnabled(): void {
    if (!this.disposed) {
      void this.reconcileTransports().catch((err: unknown) => { console.warn('[im-bridge] startup reconcile failed', err) })
      void this.extended.reconcileAll().catch((err: unknown) => { console.warn('[im-bridge] extended channels startup reconcile failed', err) })
    }
  }
  notifyHostWake(): void {
    if (!this.disposed) {
      this.transports.notifyHostWake()
      this.extended.notifyHostWake()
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

  skipMissedBriefingsOnResume = (now = Date.now()): Promise<void> =>
    this.disposed ? Promise.resolve() : this.briefingScheduler.skipMissedBriefingsOnResume(now)

  flushPersistence = (): Promise<void> => this.approvalSync.flushPersistence()

  dispose(): void {
    if (this.disposed) { return }
    this.disposed = true
    this.stopPowerWatch?.(); this.stopPowerWatch = null
    this.briefingScheduler.dispose(); this.eventPush.dispose(); this.approvalSync.dispose(); this.chatRouter.dispose()
    this.extended.dispose()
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

  private reconcileTransports(forceChannel?: string): Promise<void> {
    return this.runSerialized(async () => {
      if (this.disposed) {
        return
      }
      const { config } = await this.configStore.readConfig()
      if (this.disposed) {
        return
      }
      const adapters = this.registry.list()
      const extraConfigs: Record<string, Record<string, unknown>> = {}
      let anyEnabled = false
      for (const adapter of adapters) {
        const chCfg = isSafeImChannelId(adapter.id)
          ? (config[adapter.id] as unknown as Record<string, unknown>)
          : await this.configStore.readChannelConfig(adapter.id)
        if (!isSafeImChannelId(adapter.id)) {
          extraConfigs[adapter.id] = chCfg
        }
        if (adapter.isEnabled(chCfg)) {
          anyEnabled = true
        }
      }
      if (!anyEnabled && !this.started) {
        return
      }
      const secretEntries = await Promise.all(
        adapters.map(async (a) => [a.id, await this.configStore.readChannelSecret(a.id).catch(() => null)] as const)
      )
      const secrets = Object.fromEntries(secretEntries)
      if (!this.disposed) {
        this.transports.reconcile(config, secrets, forceChannel, extraConfigs)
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

  private async finishMutated(forceChannel?: string): Promise<ImBridgeSnapshot> {
    await this.reconcileTransports(forceChannel)
    this.notifyChanged()
    return this.getSnapshot()
  }

  getSnapshot = (): Promise<ImBridgeSnapshot> =>
    buildImBridgeSnapshot({
      configStore: this.configStore,
      transports: this.transports,
      pairing: this.pairing,
      extended: this.extended,
      getPendingReplyCounts: () => this.chatRouter.getPendingReplyCounts(),
      getPendingPromptCounts: () => this.approvalSync.getPendingPromptCounts(),
      durableStoreReady: Boolean(this.durableDb)
    })

  async approveBlockedSender(input: { channel: ImBridgeChannelId; kind: 'user' | 'group'; id: string }): Promise<ImBridgeSnapshot> {
    this.assertAlive(); await this.extended.approveBlockedSender(this.configStore, input); return this.getSnapshot()
  }
  async dismissBlockedSender(input: { channel: ImBridgeChannelId; kind: 'user' | 'group'; id: string }): Promise<ImBridgeSnapshot> {
    this.assertAlive(); this.extended.dismissBlockedSender(input); return this.getSnapshot()
  }
  async updateDingTalk(patch: Record<string, unknown>): Promise<ImBridgeSnapshot> {
    this.assertAlive(); await this.extended.updateDingTalk(patch); return this.getSnapshot()
  }
  async updateEmailDraft(patch: Record<string, unknown>): Promise<ImBridgeSnapshot> {
    this.assertAlive(); await this.extended.updateEmailDraft(patch); return this.getSnapshot()
  }
  async updateWeixin(patch: Record<string, unknown>): Promise<ImBridgeSnapshot> {
    this.assertAlive(); await this.extended.updateWeixin(patch); return this.getSnapshot()
  }

  async updateChannel(channel: string, patch: Record<string, unknown>): Promise<ImBridgeSnapshot> {
    this.assertAlive(); await this.configStore.updateChannel(channel, patch); return this.finishMutated()
  }
  updateFeishu = (patch: FeishuConfigUpdateInput): Promise<ImBridgeSnapshot> => this.updateChannel('feishu', patch as Record<string, unknown>)
  updateTelegram = (patch: TelegramConfigUpdateInput): Promise<ImBridgeSnapshot> => this.updateChannel('telegram', patch as Record<string, unknown>)
  async updateVoice(patch: ImVoiceConfigUpdateInput): Promise<ImBridgeSnapshot> {
    this.assertAlive(); await this.configStore.updateVoice(patch); this.notifyChanged(); return this.getSnapshot()
  }

  diagnose = (channel: string): Promise<ImChannelDiagnosticReport> => {
    this.assertAlive()
    return runImBridgeChannelDiagnostic(
      {
        configStore: this.configStore,
        getLocale: () => resolveRuntimeDigestLocale(this.runtime()),
        onTelegramCommandSync: (sync) => this.transports.recordTelegramCommandSync(sync),
        registry: this.registry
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

  reconnect = async (channel?: ImBridgeChannelId): Promise<ImBridgeSnapshot> => {
    if (!channel) { await this.extended.reconcileAll().catch(() => undefined) }
    return this.finishMutated(channel ?? 'all')
  }
}

export const createRuntimeImBridge = (
  runtime: OrcaRuntimeService, notifyChanged: () => void, botsDb?: BotsDbWorkerClient
): ImBridgeRuntimeService =>
  new ImBridgeRuntimeService(
    () => runtime, notifyChanged,
    botsDb ? { db: botsDb.imBridge(imBridgeStoreFile(dirname(defaultImBridgeConfigPath()))) } : undefined
  )
