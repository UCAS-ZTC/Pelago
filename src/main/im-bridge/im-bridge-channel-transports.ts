// Registry-driven live IM transport coordinator (Feishu, Telegram & registered extension channels).
import type { TelegramCommandSyncStatus } from '../../shared/im-bridge/im-bridge-diagnostics-schemas'
import {
  isSafeImChannelId,
  type ImBridgeChannelId,
  type ImBridgeConfigFile,
  type ImBridgeConnectionState,
  type ImBridgeOwnerBinding
} from '../../shared/im-bridge/im-bridge-schemas'
import {
  defaultImChannelAdapterRegistry,
  type ImChannelAdapterRegistry,
  type ImChannelTransportHandle
} from './im-bridge-adapter-registry'
import type { ImCallbackTapOutcome } from './im-bridge-approval-sync'
import {
  deliverImApprovalCard,
  deliverImTextOrMarkdown,
  feishuTemplateForSeverity,
  patchImApprovalCard,
  scrubImTransportError,
  type ActiveImClients
} from './im-bridge-channel-delivery'
import type { ImBridgeLocale } from './im-bridge-i18n'
import type { ImInboundMessage } from './im-bridge-inbound-types'
import {
  deliverImMediaAttachment,
  downloadImInboundAttachment
} from './im-bridge-media-delivery'
import type { TelegramOffsetStore } from './im-bridge-state-store'

export type ImChannelLiveMetrics = {
  state: ImBridgeConnectionState
  connectedAt?: number
  lastError?: string
  lastInboundAt?: number
  lastOutboundAt?: number
  botIdentity?: string
  commandSync?: TelegramCommandSyncStatus
}

export type ImChannelTransportsDeps = {
  onInboundMessage: (msg: ImInboundMessage) => Promise<void>
  onCallbackTap: (input: {
    channel: ImBridgeChannelId
    senderUserId: string
    chatId?: string
    messageId?: string
    token: string
  }) => Promise<ImCallbackTapOutcome>
  onTelegramUsernameLearned: (username: string) => void
  onStatusChanged: (channel?: ImBridgeChannelId, state?: ImBridgeConnectionState) => void
  getPairedOwner?: (channel: ImBridgeChannelId) => Promise<ImBridgeOwnerBinding | null>
  getLocale?: () => ImBridgeLocale
  telegramOffsetStore?: TelegramOffsetStore
  registry?: ImChannelAdapterRegistry
}

export class ImBridgeChannelTransports {
  private registry: ImChannelAdapterRegistry
  private readonly handles = new Map<string, ImChannelTransportHandle>()
  private readonly metrics = new Map<string, ImChannelLiveMetrics>()

  constructor(private readonly deps: ImChannelTransportsDeps) {
    this.registry = deps.registry ?? defaultImChannelAdapterRegistry
    for (const id of this.registry.listIds()) {
      this.metrics.set(id, { state: 'disabled' })
    }
  }

  setRegistry(registry: ImChannelAdapterRegistry): void {
    this.registry = registry
    for (const id of registry.listIds()) {
      this.ensureMetrics(id)
    }
  }

  private ensureMetrics(channel: string): ImChannelLiveMetrics {
    let m = this.metrics.get(channel)
    if (!m) {
      m = { state: 'disabled' }
      this.metrics.set(channel, m)
    }
    return m
  }

  getMetrics(channel: string): ImChannelLiveMetrics {
    return { ...this.ensureMetrics(channel) }
  }

  recordTelegramCommandSync(sync: { ok: boolean; count: number; error?: string }): void {
    const m = this.ensureMetrics('telegram')
    m.commandSync = sync.ok
      ? { syncedCount: sync.count, syncedAt: Date.now() }
      : { lastError: scrubImTransportError(sync.error ?? 'setMyCommands failed') }
    this.deps.onStatusChanged('telegram', m.state)
  }

  private activeClients(): ActiveImClients {
    return {
      feishuRest: this.handles.get('feishu')?.feishuRest ?? null,
      telegram: this.handles.get('telegram')?.telegramClient ?? null,
      markOutbound: (ch) => {
        this.ensureMetrics(ch).lastOutboundAt = Date.now()
      }
    }
  }

  private setStatus(
    channel: string,
    state: ImBridgeConnectionState,
    error?: string,
    botIdentity?: string
  ): void {
    const m = this.ensureMetrics(channel)
    m.state = state
    if (state === 'connected') {
      m.connectedAt = Date.now()
      delete m.lastError
    } else {
      delete m.connectedAt
      if (error) {
        m.lastError = scrubImTransportError(error)
      } else if (state === 'disabled' || state === 'disconnected') {
        delete m.lastError
      }
    }
    if (botIdentity) {
      m.botIdentity = botIdentity
    } else if (state === 'disabled' || state === 'disconnected') {
      delete m.botIdentity
    }
    if (channel === 'telegram' && (state === 'disabled' || state === 'disconnected')) {
      delete m.commandSync
    }
    this.deps.onStatusChanged(isSafeImChannelId(channel) ? channel : undefined, state)
  }

  reconcile(
    config: ImBridgeConfigFile,
    secrets: Record<string, string | null>,
    forceChannel?: string,
    extraChannelConfigs?: Record<string, Record<string, unknown>>
  ): void {
    for (const adapter of this.registry.list()) {
      const chCfg = isSafeImChannelId(adapter.id)
        ? (config[adapter.id] as unknown as Record<string, unknown>)
        : (extraChannelConfigs?.[adapter.id] ?? adapter.defaultConfig())
      const next = adapter.reconcileTransport({
        config: chCfg,
        secret: secrets[adapter.id] ?? null,
        force: forceChannel === adapter.id || forceChannel === 'all',
        currentHandle: this.handles.get(adapter.id) ?? null,
        callbacks: {
          setStatus: (st, err, id) => this.setStatus(adapter.id, st, err, id),
          markInbound: () => {
            this.ensureMetrics(adapter.id).lastInboundAt = Date.now()
          },
          onInboundMessage: this.deps.onInboundMessage,
          onCallbackTap: this.deps.onCallbackTap,
          onTelegramUsernameLearned: this.deps.onTelegramUsernameLearned,
          onTelegramCommandSync: (sync) => this.recordTelegramCommandSync(sync),
          getPairedOwner:
            isSafeImChannelId(adapter.id) && this.deps.getPairedOwner
              ? () => this.deps.getPairedOwner!(adapter.id as ImBridgeChannelId)
              : undefined,
          getLocale: this.deps.getLocale,
          telegramOffsetStore: this.deps.telegramOffsetStore
        }
      })
      if (next) {
        this.handles.set(adapter.id, next)
      } else {
        this.handles.delete(adapter.id)
      }
    }
  }

  stopAll(): void {
    for (const id of new Set([...this.registry.listIds(), ...this.handles.keys()])) {
      this.handles.get(id)?.stop()
      this.handles.delete(id)
      this.setStatus(id, 'disconnected')
    }
  }

  notifyHostWake(): void {
    for (const handle of this.handles.values()) {
      handle.notifyHostWake()
    }
  }

  sendTextOrMarkdown = (
    input: Parameters<typeof deliverImTextOrMarkdown>[1]
  ): Promise<string | null> => {
    const custom = this.handles.get(input.channel)?.sendText
    if (custom) {
      return custom(input).then((id) => {
        if (id) {
          this.ensureMetrics(input.channel).lastOutboundAt = Date.now()
        }
        return id
      })
    }
    return deliverImTextOrMarkdown(this.activeClients(), input)
  }

  sendApprovalCard = (input: Parameters<typeof deliverImApprovalCard>[1]): Promise<string | null> =>
    deliverImApprovalCard(this.activeClients(), input)
  updateApprovalCard = (input: Parameters<typeof patchImApprovalCard>[1]): Promise<void> =>
    patchImApprovalCard(this.activeClients(), input)

  deliverNotice(input: {
    channel: ImBridgeChannelId
    dmChatId: string
    title: string
    body: string
    severity: 'info' | 'warning' | 'critical'
  }): Promise<string | null> {
    return this.sendTextOrMarkdown({
      channel: input.channel,
      dmChatId: input.dmChatId,
      title: input.title,
      text: input.body,
      markdown: true,
      template: feishuTemplateForSeverity(input.severity)
    })
  }

  downloadAttachment = (input: Parameters<typeof downloadImInboundAttachment>[1]) =>
    downloadImInboundAttachment(this.activeClients(), input)
  sendMedia = (input: Parameters<typeof deliverImMediaAttachment>[1]): Promise<string | null> => {
    const custom = this.handles.get(input.channel)?.sendMedia
    if (custom) {
      return custom(input as unknown as Record<string, unknown>).then((id) => {
        if (id) {
          this.ensureMetrics(input.channel).lastOutboundAt = Date.now()
        }
        return id
      })
    }
    return deliverImMediaAttachment(this.activeClients(), input)
  }
}
