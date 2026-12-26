// Declarative IM channel adapter registry decoupling Feishu/Telegram/future channels from core services.
import { createHash } from 'node:crypto'
import type { ImChannelDiagnosticReport } from '../../shared/im-bridge/im-bridge-diagnostics-schemas'
import {
  defaultImBridgePushSubscriptions,
  type FeishuChannelStoredConfig,
  type ImBridgeChannelId,
  type ImBridgeConnectionState,
  type ImBridgeOwnerBinding,
  type TelegramChannelStoredConfig
} from '../../shared/im-bridge/im-bridge-schemas'
import { buildFeishuConsoleAuthUrl, probeFeishuBridgeDiagnostics } from './feishu-api-diagnostics'
import { resolveFeishuBrandProfile } from './feishu-brand-helpers'
import { FeishuRestClient } from './feishu-rest-client'
import { FeishuWsClient } from './feishu-ws-client'
import type { ImCallbackTapOutcome } from './im-bridge-approval-sync'
import {
  dispatchFeishuCardCallback,
  dispatchTelegramCallbackQuery,
  scrubImTransportError,
  TELEGRAM_IM_BOT_COMMANDS
} from './im-bridge-channel-delivery'
import { imDiagCopy } from './im-bridge-diagnostics-i18n'
import type { ImBridgeLocale } from './im-bridge-i18n'
import {
  parseFeishuInboundMessage,
  parseTelegramInboundMessage,
  type ImInboundMessage
} from './im-bridge-inbound-types'
import { createImUpstreamFetch } from './im-bridge-proxy-fetch'
import type { TelegramOffsetStore } from './im-bridge-state-store'
import { TelegramBotClient } from './telegram-bot-client'
import { probeTelegramBridgeDiagnostics } from './telegram-bot-diagnostics'
import { TelegramBotRpcTransport } from './telegram-bot-rpc'
import { TelegramMediaGroupAggregator } from './telegram-media-group'

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex')

export type ImChannelConfigPatchHelpers = {
  cleanOptionalText: (val: string | null | undefined) => string | undefined
  cleanOptionalBaseUrl: (val: string | null | undefined) => string | undefined
  cleanOptionalBriefingTime: (val: string | null | undefined) => string | undefined
  applyOptionalStringPatch: <T extends Record<string, unknown>, K extends keyof T>(
    target: T, key: K, raw: string | null | undefined,
    cleanFn: (val: string | null | undefined) => string | undefined
  ) => void
  applyCommonChannelPatches: (target: Record<string, unknown>, patch: Record<string, unknown>) => void
}

export type ImChannelTransportCallbacks = {
  setStatus: (state: ImBridgeConnectionState, error?: string, botIdentity?: string) => void
  markInbound: () => void
  onInboundMessage: (msg: ImInboundMessage) => Promise<void>
  onCallbackTap: (input: {
    channel: ImBridgeChannelId; senderUserId: string; chatId?: string; messageId?: string; token: string
  }) => Promise<ImCallbackTapOutcome>
  onTelegramUsernameLearned: (username: string) => void
  onTelegramCommandSync: (sync: { ok: boolean; count: number; error?: string }) => void
  getPairedOwner?: () => Promise<ImBridgeOwnerBinding | null>
  getLocale?: () => ImBridgeLocale
  telegramOffsetStore?: TelegramOffsetStore
}

export type ImChannelTransportHandle = {
  readonly fingerprint: string
  readonly stop: () => void
  readonly notifyHostWake: () => void
  readonly feishuRest?: FeishuRestClient
  readonly telegramClient?: TelegramBotClient
  readonly sendText?: (input: {
    dmChatId: string; text: string; title?: string; replyToMessageId?: string; markdown?: boolean
  }) => Promise<string | null>
  readonly sendMedia?: (input: Record<string, unknown>) => Promise<string | null>
}

export type ImChannelReconcileContext = {
  readonly config: Record<string, unknown>
  readonly secret: string | null
  readonly force: boolean
  readonly currentHandle: ImChannelTransportHandle | null
  readonly callbacks: ImChannelTransportCallbacks
}

export type ImChannelDiagnoseContext = {
  readonly config: Record<string, unknown>
  readonly secret: string | null
  readonly locale: ImBridgeLocale
  readonly checkedAt: number
  readonly signal: AbortSignal
  readonly onTelegramCommandSync?: (sync: { ok: boolean; count: number; error?: string }) => void
}

export type ImChannelAdapter<
  TConfig extends Record<string, unknown> = Record<string, unknown>,
  TPatch extends Record<string, unknown> = Record<string, unknown>
> = {
  readonly id: string
  readonly defaultConfig: () => TConfig
  readonly isEnabled: (config: TConfig) => boolean
  readonly isConfigured: (config: TConfig, secret: string | null) => boolean
  readonly extractSecretPatch: (patch: TPatch) => string | null | undefined
  readonly applyConfigPatch: (prev: TConfig, patch: TPatch, helpers: ImChannelConfigPatchHelpers) => TConfig
  readonly reconcileTransport: (ctx: ImChannelReconcileContext) => ImChannelTransportHandle | null
  readonly diagnose: (ctx: ImChannelDiagnoseContext) => Promise<ImChannelDiagnosticReport>
}

export const feishuChannelAdapter: ImChannelAdapter<FeishuChannelStoredConfig> = {
  id: 'feishu',
  defaultConfig: () => ({
    enabled: false, domain: 'feishu', appId: '', allowPrivateNetwork: false, useSystemProxy: true,
    pushSubscriptions: defaultImBridgePushSubscriptions(), pairedOwner: null
  }),
  isEnabled: (cfg) => cfg.enabled,
  isConfigured: (cfg, secret) => Boolean(cfg.appId && secret),
  extractSecretPatch: (patch) => (patch.appSecret === undefined ? undefined : (patch.appSecret as string | null)),
  applyConfigPatch: (prev, patch, helpers) => {
    const next: FeishuChannelStoredConfig = {
      ...prev,
      ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
      ...(patch.domain !== undefined ? { domain: patch.domain as FeishuChannelStoredConfig['domain'] } : {}),
      ...(typeof patch.appId === 'string' ? { appId: patch.appId.trim() } : {}),
      ...(patch.allowPrivateNetwork !== undefined ? { allowPrivateNetwork: Boolean(patch.allowPrivateNetwork) } : {}),
      ...(patch.useSystemProxy !== undefined ? { useSystemProxy: Boolean(patch.useSystemProxy) } : {}),
      ...(patch.replyInThread !== undefined ? { replyInThread: Boolean(patch.replyInThread) } : {}),
      ...(Array.isArray(patch.allowedUserIds) ? { allowedUserIds: patch.allowedUserIds as string[] } : {}),
      ...(Array.isArray(patch.allowedChatIds) ? { allowedChatIds: patch.allowedChatIds as string[] } : {}),
      ...(patch.pushSubscriptions
        ? { pushSubscriptions: { ...prev.pushSubscriptions, ...(patch.pushSubscriptions as Partial<FeishuChannelStoredConfig['pushSubscriptions']>) } }
        : {})
    }
    helpers.applyCommonChannelPatches(next as unknown as Record<string, unknown>, patch)
    return next
  },
  reconcileTransport: ({ config, secret, force, currentHandle, callbacks }) => {
    const cfg = config as unknown as FeishuChannelStoredConfig
    if (!cfg.enabled) { currentHandle?.stop(); callbacks.setStatus('disabled'); return null }
    if (!cfg.appId || !secret) { currentHandle?.stop(); callbacks.setStatus('error', resolveFeishuBrandProfile(cfg.domain, { locale: callbacks.getLocale?.() }).missingCredsMessage); return null }
    const useSystemProxy = cfg.useSystemProxy !== false
    const fp = JSON.stringify([cfg.domain, cfg.appId, sha256(secret), cfg.customBaseUrl ?? '', cfg.allowPrivateNetwork, useSystemProxy])
    if (!force && currentHandle?.fingerprint === fp) { return currentHandle }
    currentHandle?.stop()
    callbacks.setStatus('disconnected')
    const fetchUpstream = createImUpstreamFetch({ useSystemProxy })
    const rest = new FeishuRestClient({
      appId: cfg.appId, appSecret: secret, domain: cfg.domain,
      customBaseUrl: cfg.customBaseUrl, allowPrivateNetwork: cfg.allowPrivateNetwork, fetchUpstream
    })
    const ws = new FeishuWsClient({
      appId: cfg.appId, appSecret: secret, domain: cfg.domain, customBaseUrl: cfg.customBaseUrl,
      allowPrivateNetwork: cfg.allowPrivateNetwork, useSystemProxy,
      locale: callbacks.getLocale?.() === 'en' ? 'en' : 'zh', fetchUpstream,
      callbacks: {
        onStatus: (st, err) => callbacks.setStatus(st, err, cfg.appId),
        onEvent: async (eventType, payload) => {
          const msg = parseFeishuInboundMessage(eventType, payload)
          if (msg) { callbacks.markInbound(); await callbacks.onInboundMessage(msg) }
        },
        onCardAction: (payload) => dispatchFeishuCardCallback(payload, callbacks.onCallbackTap, callbacks.markInbound),
        onLateCardUpdate: async (openMessageId, card, ctx) => {
          const paired = await callbacks.getPairedOwner?.().catch(() => null)
          if (!paired || !ctx?.operatorOpenId || paired.ownerUserId !== ctx.operatorOpenId || (ctx.openChatId && ctx.openChatId !== paired.dmChatId)) { return }
          void rest.patchInteractiveCard(openMessageId, card).catch(() => undefined)
        },
        onLateCardError: async ({ operatorOpenId, openMessageId, openChatId, errorMessage }) => {
          const paired = await callbacks.getPairedOwner?.().catch(() => null)
          if (!paired) { return }
          const ok = operatorOpenId ? paired.ownerUserId === operatorOpenId : Boolean(openChatId && openChatId === paired.dmChatId)
          if (!ok || (openChatId && openChatId !== paired.dmChatId)) { return }
          const text = `\u26A0\uFE0F ${scrubImTransportError(errorMessage)}`
          void (openMessageId
            ? rest.replyMessage(openMessageId, 'text', { text }).catch(() => rest.sendTextMessage(paired.dmChatId, text))
            : rest.sendTextMessage(paired.dmChatId, text)
          ).catch(() => undefined)
        }
      }
    })
    ws.start()
    return { fingerprint: fp, feishuRest: rest, stop: () => ws.stop(), notifyHostWake: () => ws.notifyHostWake() }
  },
  diagnose: async ({ config, secret, locale, checkedAt, signal }) => {
    const cfg = config as unknown as FeishuChannelStoredConfig
    const copy = imDiagCopy(locale)
    const consoleUrl = buildFeishuConsoleAuthUrl(cfg.domain, cfg.appId)
    if (!cfg.appId || !secret) {
      return {
        channel: 'feishu', checkedAt, ok: false, summary: copy.feishuMissingCredsSummary, consoleUrl,
        checks: [{ id: 'credentials', status: 'fail', label: copy.checkCredentials, detail: copy.feishuMissingCredsDetail, actionUrl: consoleUrl }]
      }
    }
    const useSystemProxy = cfg.useSystemProxy !== false
    const fetchUpstream = createImUpstreamFetch({ useSystemProxy })
    const rest = new FeishuRestClient({
      appId: cfg.appId, appSecret: secret, domain: cfg.domain,
      customBaseUrl: cfg.customBaseUrl, allowPrivateNetwork: cfg.allowPrivateNetwork, fetchUpstream
    })
    return probeFeishuBridgeDiagnostics({
      rest, appId: cfg.appId, appSecret: secret, domain: cfg.domain, customBaseUrl: cfg.customBaseUrl,
      allowPrivateNetwork: cfg.allowPrivateNetwork, useSystemProxy, fetchUpstream, pairedOwner: cfg.pairedOwner, locale, signal
    })
  }
}

export const telegramChannelAdapter: ImChannelAdapter<TelegramChannelStoredConfig> = {
  id: 'telegram',
  defaultConfig: () => ({
    enabled: false, allowPrivateNetwork: false, useSystemProxy: true,
    pushSubscriptions: defaultImBridgePushSubscriptions(), pairedOwner: null
  }),
  isEnabled: (cfg) => cfg.enabled,
  isConfigured: (_cfg, secret) => Boolean(secret),
  extractSecretPatch: (patch) => (patch.botToken === undefined ? undefined : (patch.botToken as string | null)),
  applyConfigPatch: (prev, patch, helpers) => {
    const next: TelegramChannelStoredConfig = {
      ...prev,
      ...(patch.enabled !== undefined ? { enabled: Boolean(patch.enabled) } : {}),
      ...(patch.allowPrivateNetwork !== undefined ? { allowPrivateNetwork: Boolean(patch.allowPrivateNetwork) } : {}),
      ...(patch.useSystemProxy !== undefined ? { useSystemProxy: Boolean(patch.useSystemProxy) } : {}),
      ...(patch.replyInThread !== undefined ? { replyInThread: Boolean(patch.replyInThread) } : {}),
      ...(Array.isArray(patch.allowedUserIds) ? { allowedUserIds: patch.allowedUserIds as string[] } : {}),
      ...(Array.isArray(patch.allowedChatIds) ? { allowedChatIds: patch.allowedChatIds as string[] } : {}),
      ...(patch.pushSubscriptions
        ? { pushSubscriptions: { ...prev.pushSubscriptions, ...(patch.pushSubscriptions as Partial<TelegramChannelStoredConfig['pushSubscriptions']>) } }
        : {})
    }
    helpers.applyCommonChannelPatches(next as unknown as Record<string, unknown>, patch)
    if (patch.botUsername !== undefined) {
      helpers.applyOptionalStringPatch(next as unknown as Record<string, unknown>, 'botUsername', patch.botUsername as string | null, helpers.cleanOptionalText)
    } else if (patch.botToken !== undefined) {
      delete next.botUsername
    }
    return next
  },
  reconcileTransport: ({ config, secret, force, currentHandle, callbacks }) => {
    const cfg = config as unknown as TelegramChannelStoredConfig
    if (!cfg.enabled) { currentHandle?.stop(); callbacks.setStatus('disabled'); return null }
    if (!secret) { currentHandle?.stop(); callbacks.setStatus('error', 'Telegram Bot Token is required.'); return null }
    const fp = JSON.stringify([sha256(secret), cfg.customBaseUrl ?? '', cfg.allowPrivateNetwork, cfg.useSystemProxy])
    if (!force && currentHandle?.fingerprint === fp) { return currentHandle }
    currentHandle?.stop()
    callbacks.setStatus('disconnected')
    const fetchUpstream = createImUpstreamFetch({ useSystemProxy: cfg.useSystemProxy })
    const albumAggregator = new TelegramMediaGroupAggregator(async (msg) => { callbacks.markInbound(); await callbacks.onInboundMessage(msg) })
    let client: TelegramBotClient | null = null
    client = new TelegramBotClient({
      botToken: secret, customBaseUrl: cfg.customBaseUrl, allowPrivateNetwork: cfg.allowPrivateNetwork,
      fetchUpstream, offsetStore: callbacks.telegramOffsetStore, commands: TELEGRAM_IM_BOT_COMMANDS,
      callbacks: {
        onStatus: (st, err, username) => { if (username) { callbacks.onTelegramUsernameLearned(username) }; callbacks.setStatus(st, err, username ? `@${username}` : cfg.botUsername) },
        onCommandSync: callbacks.onTelegramCommandSync,
        onMessage: async (raw) => {
          if (raw.media_group_id) { await albumAggregator.push(raw); return }
          const msg = parseTelegramInboundMessage(raw)
          if (msg) { callbacks.markInbound(); await callbacks.onInboundMessage(msg) }
        },
        onCallbackQuery: (cq) => dispatchTelegramCallbackQuery(client, cq, callbacks.onCallbackTap, callbacks.markInbound)
      }
    })
    client.start()
    return { fingerprint: fp, telegramClient: client, stop: () => { albumAggregator.dispose(); client?.stop() }, notifyHostWake: () => client?.notifyHostWake() }
  },
  diagnose: async ({ config, secret, locale, checkedAt, signal, onTelegramCommandSync }) => {
    const cfg = config as unknown as TelegramChannelStoredConfig
    const copy = imDiagCopy(locale)
    if (!secret) {
      return {
        channel: 'telegram', checkedAt, ok: false, summary: copy.telegramMissingTokenSummary,
        checks: [{ id: 'bot_token', status: 'fail', label: copy.checkBotToken, detail: copy.telegramMissingTokenDetail }]
      }
    }
    const fetchUpstream = createImUpstreamFetch({ useSystemProxy: cfg.useSystemProxy })
    const rpc = new TelegramBotRpcTransport({
      botToken: secret, customBaseUrl: cfg.customBaseUrl, allowPrivateNetwork: cfg.allowPrivateNetwork, fetchUpstream
    })
    return probeTelegramBridgeDiagnostics({
      rpc, commands: TELEGRAM_IM_BOT_COMMANDS, pairedOwner: cfg.pairedOwner, locale,
      syncCommands: cfg.enabled, onCommandSyncResult: onTelegramCommandSync, signal
    })
  }
}

export class ImChannelAdapterRegistry {
  private readonly adapters = new Map<string, ImChannelAdapter>()
  register<TConfig extends Record<string, unknown>, TPatch extends Record<string, unknown>>(adapter: ImChannelAdapter<TConfig, TPatch>): this {
    this.adapters.set(adapter.id, adapter as unknown as ImChannelAdapter); return this
  }
  unregister(id: string): boolean { return this.adapters.delete(id) }
  has(id: string): boolean { return this.adapters.has(id) }
  get(id: string): ImChannelAdapter | undefined { return this.adapters.get(id) }
  require(id: string): ImChannelAdapter {
    const found = this.adapters.get(id); if (!found) { throw new Error(`Unsupported IM channel adapter: ${id}`) }; return found
  }
  list(): ImChannelAdapter[] { return [...this.adapters.values()] }
  listIds(): string[] { return [...this.adapters.keys()] }
  createZeroCountMap(): Record<string, number> { return Object.fromEntries([...this.adapters.keys()].map((id) => [id, 0])) }
}

export function createDefaultImChannelAdapterRegistry(): ImChannelAdapterRegistry {
  return new ImChannelAdapterRegistry().register(feishuChannelAdapter).register(telegramChannelAdapter)
}

export const defaultImChannelAdapterRegistry: ImChannelAdapterRegistry =
  createDefaultImChannelAdapterRegistry()
