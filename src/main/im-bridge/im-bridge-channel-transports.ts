// Live Feishu (WS + REST) and Telegram (long-poll + Bot API) transport coordinator.
import { createHash } from 'node:crypto'
import type { TelegramCommandSyncStatus } from '../../shared/im-bridge/im-bridge-diagnostics-schemas'
import {
  IM_BRIDGE_CHANNELS,
  type ImBridgeChannelId,
  type ImBridgeConfigFile,
  type ImBridgeConnectionState,
  type ImBridgeOwnerBinding
} from '../../shared/im-bridge/im-bridge-schemas'
import { FeishuRestClient } from './feishu-rest-client'
import { FeishuWsClient } from './feishu-ws-client'
import type { ImCallbackTapOutcome } from './im-bridge-approval-sync'
import type { ImBridgeLocale } from './im-bridge-i18n'
import {
  deliverImApprovalCard,
  deliverImTextOrMarkdown,
  dispatchFeishuCardCallback,
  dispatchTelegramCallbackQuery,
  feishuTemplateForSeverity,
  patchImApprovalCard,
  scrubImTransportError,
  TELEGRAM_IM_BOT_COMMANDS,
  type ActiveImClients
} from './im-bridge-channel-delivery'
import {
  parseFeishuInboundMessage,
  parseTelegramInboundMessage,
  type ImInboundMessage
} from './im-bridge-inbound-types'
import {
  deliverImMediaAttachment,
  downloadImInboundAttachment
} from './im-bridge-media-delivery'
import { createImUpstreamFetch } from './im-bridge-proxy-fetch'
import type { TelegramOffsetStore } from './im-bridge-state-store'
import { TelegramBotClient } from './telegram-bot-client'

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
}

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')

export class ImBridgeChannelTransports {
  private feishuWs: FeishuWsClient | null = null
  private feishuRest: FeishuRestClient | null = null
  private feishuFingerprint: string | null = null
  private telegram: TelegramBotClient | null = null
  private telegramFingerprint: string | null = null
  private readonly metrics: Record<ImBridgeChannelId, ImChannelLiveMetrics> = {
    feishu: { state: 'disabled' },
    telegram: { state: 'disabled' }
  }

  constructor(private readonly deps: ImChannelTransportsDeps) {}

  getMetrics(channel: ImBridgeChannelId): ImChannelLiveMetrics {
    return { ...this.metrics[channel] }
  }

  recordTelegramCommandSync(sync: { ok: boolean; count: number; error?: string }): void {
    this.metrics.telegram.commandSync = sync.ok
      ? { syncedCount: sync.count, syncedAt: Date.now() }
      : { lastError: scrubImTransportError(sync.error ?? 'setMyCommands failed') }
    this.deps.onStatusChanged('telegram', this.metrics.telegram.state)
  }

  private activeClients(): ActiveImClients {
    return {
      feishuRest: this.feishuRest,
      telegram: this.telegram,
      markOutbound: (ch) => {
        this.metrics[ch].lastOutboundAt = Date.now()
      }
    }
  }

  private setStatus(
    channel: ImBridgeChannelId,
    state: ImBridgeConnectionState,
    error?: string,
    botIdentity?: string
  ): void {
    const m = this.metrics[channel]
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
    this.deps.onStatusChanged(channel, state)
  }

  reconcile(
    config: ImBridgeConfigFile,
    secrets: Record<ImBridgeChannelId, string | null>,
    forceChannel?: ImBridgeChannelId | 'all'
  ): void {
    this.reconcileFeishu(config.feishu, secrets.feishu, forceChannel === 'feishu' || forceChannel === 'all')
    this.reconcileTelegram(config.telegram, secrets.telegram, forceChannel === 'telegram' || forceChannel === 'all')
  }

  private reconcileFeishu(
    cfg: ImBridgeConfigFile['feishu'],
    appSecret: string | null,
    force: boolean
  ): void {
    if (!cfg.enabled) {
      this.stopFeishu('disabled')
      return
    }
    if (!cfg.appId || !appSecret) {
      this.stopFeishu('error', 'Feishu App ID and App Secret are required.')
      return
    }
    const useSystemProxy = cfg.useSystemProxy !== false
    const fp = JSON.stringify([cfg.domain, cfg.appId, sha256(appSecret), cfg.customBaseUrl ?? '', cfg.allowPrivateNetwork, useSystemProxy])
    if (!force && this.feishuFingerprint === fp && this.feishuWs && this.feishuRest) {
      return
    }
    this.stopFeishu('disconnected')
    this.feishuFingerprint = fp
    const fetchUpstream = createImUpstreamFetch({ useSystemProxy })
    this.feishuRest = new FeishuRestClient({
      appId: cfg.appId,
      appSecret,
      domain: cfg.domain,
      customBaseUrl: cfg.customBaseUrl,
      allowPrivateNetwork: cfg.allowPrivateNetwork,
      fetchUpstream
    })
    this.feishuWs = new FeishuWsClient({
      appId: cfg.appId,
      appSecret,
      domain: cfg.domain,
      customBaseUrl: cfg.customBaseUrl,
      allowPrivateNetwork: cfg.allowPrivateNetwork,
      useSystemProxy,
      locale: this.deps.getLocale?.() === 'en' ? 'en' : 'zh',
      fetchUpstream,
      callbacks: {
        onStatus: (st, err) => this.setStatus('feishu', st, err, cfg.appId),
        onEvent: async (eventType, payload) => {
          const msg = parseFeishuInboundMessage(eventType, payload)
          if (msg) {
            this.metrics.feishu.lastInboundAt = Date.now()
            await this.deps.onInboundMessage(msg)
          }
        },
        onCardAction: (payload) =>
          dispatchFeishuCardCallback(payload, this.deps.onCallbackTap, () => {
            this.metrics.feishu.lastInboundAt = Date.now()
          }),
        onLateCardUpdate: async (openMessageId, card, ctx) => {
          const paired = await this.deps.getPairedOwner?.('feishu').catch(() => null)
          if (!paired || !ctx?.operatorOpenId || paired.ownerUserId !== ctx.operatorOpenId || (ctx.openChatId && ctx.openChatId !== paired.dmChatId)) {
            return
          }
          void this.feishuRest?.patchInteractiveCard(openMessageId, card).catch(() => undefined)
        },
        onLateCardError: async ({ operatorOpenId, openMessageId, openChatId, errorMessage }) => {
          const rest = this.feishuRest
          const paired = await this.deps.getPairedOwner?.('feishu').catch(() => null)
          if (!rest || !paired) { return }
          const operatorMatches = operatorOpenId ? paired.ownerUserId === operatorOpenId : Boolean(openChatId && openChatId === paired.dmChatId)
          if (!operatorMatches || (openChatId && openChatId !== paired.dmChatId)) { return }
          const text = `⚠️ ${scrubImTransportError(errorMessage)}`
          void (openMessageId
            ? rest.replyMessage(openMessageId, 'text', { text }).catch(() => rest.sendTextMessage(paired.dmChatId, text))
            : rest.sendTextMessage(paired.dmChatId, text)
          ).catch(() => undefined)
        }
      }
    })
    this.feishuWs.start()
  }

  private reconcileTelegram(
    cfg: ImBridgeConfigFile['telegram'],
    botToken: string | null,
    force: boolean
  ): void {
    if (!cfg.enabled) {
      this.stopTelegram('disabled')
      return
    }
    if (!botToken) {
      this.stopTelegram('error', 'Telegram Bot Token is required.')
      return
    }
    const fp = JSON.stringify([
      sha256(botToken),
      cfg.customBaseUrl ?? '',
      cfg.allowPrivateNetwork,
      cfg.useSystemProxy
    ])
    if (!force && this.telegramFingerprint === fp && this.telegram) {
      return
    }
    this.stopTelegram('disconnected')
    this.telegramFingerprint = fp
    const fetchUpstream = createImUpstreamFetch({ useSystemProxy: cfg.useSystemProxy })
    this.telegram = new TelegramBotClient({
      botToken,
      customBaseUrl: cfg.customBaseUrl,
      allowPrivateNetwork: cfg.allowPrivateNetwork,
      fetchUpstream,
      offsetStore: this.deps.telegramOffsetStore,
      commands: TELEGRAM_IM_BOT_COMMANDS,
      callbacks: {
        onStatus: (st, err, username) => {
          if (username) {
            this.deps.onTelegramUsernameLearned(username)
          }
          this.setStatus('telegram', st, err, username ? `@${username}` : cfg.botUsername)
        },
        onCommandSync: (sync) => this.recordTelegramCommandSync(sync),
        onMessage: async (raw) => {
          const msg = parseTelegramInboundMessage(raw)
          if (msg) {
            this.metrics.telegram.lastInboundAt = Date.now()
            await this.deps.onInboundMessage(msg)
          }
        },
        onCallbackQuery: (cq) =>
          dispatchTelegramCallbackQuery(this.telegram, cq, this.deps.onCallbackTap, () => {
            this.metrics.telegram.lastInboundAt = Date.now()
          })
      }
    })
    this.telegram.start()
  }

  private stopFeishu(state: ImBridgeConnectionState, error?: string): void {
    this.feishuWs?.stop(); this.feishuWs = null; this.feishuRest = null; this.feishuFingerprint = null
    this.setStatus('feishu', state, error)
  }

  private stopTelegram(state: ImBridgeConnectionState, error?: string): void {
    this.telegram?.stop(); this.telegram = null; this.telegramFingerprint = null
    delete this.metrics.telegram.commandSync
    this.setStatus('telegram', state, error)
  }

  stopAll(): void {
    for (const ch of IM_BRIDGE_CHANNELS) {
      if (ch === 'feishu') { this.stopFeishu('disconnected') } else { this.stopTelegram('disconnected') }
    }
  }

  notifyHostWake(): void { this.feishuWs?.notifyHostWake(); this.telegram?.notifyHostWake() }

  sendTextOrMarkdown = (input: Parameters<typeof deliverImTextOrMarkdown>[1]): Promise<string | null> =>
    deliverImTextOrMarkdown(this.activeClients(), input)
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
      channel: input.channel, dmChatId: input.dmChatId, title: input.title,
      text: input.body, markdown: true, template: feishuTemplateForSeverity(input.severity)
    })
  }

  downloadAttachment = (input: Parameters<typeof downloadImInboundAttachment>[1]) =>
    downloadImInboundAttachment(this.activeClients(), input)
  sendMedia = (input: Parameters<typeof deliverImMediaAttachment>[1]) =>
    deliverImMediaAttachment(this.activeClients(), input)
}
