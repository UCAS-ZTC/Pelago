// WeChat iLink config origin-change Vault fence & live client factory extracted from ImBridgeExtendedChannels.
import {
  WeixinIlinkChannelStoredConfigSchema,
  type ExtendedChannelRuntimeStatus,
  type WeixinIlinkChannelStoredConfig
} from '../../shared/im-bridge/im-bridge-extended-schemas'
import { normalizeImBridgeBaseUrl } from '../../shared/im-bridge/im-bridge-schemas'
import type { ModelFabricKeyVault } from '../model-fabric/model-fabric-key-vault'
import type { BlockedRingBuffer } from './im-bridge-blocked-ring-buffer'
import type { ExtendedConfigFile } from './im-bridge-extended-config'
import { dispatchWeixinInboundMessage, type ExtendedImPipelineDeps } from './im-bridge-extended-dispatch'
import type { ImBridgePairingStore } from './im-bridge-pairing-store'
import { WeixinIlinkClient } from './weixin-ilink-client'
import { assertWeixinExperimentalConsent, WEIXIN_ILINK_API_BASE } from './weixin-ilink-crypto'

const originOfUrl = (raw: string): string => new URL(raw).origin.toLowerCase()

export async function applyWeixinConfigUpdate(args: {
  cfg: ExtendedConfigFile
  patch: Record<string, unknown>
  vault: ModelFabricKeyVault
}): Promise<WeixinIlinkChannelStoredConfig> {
  const { cfg, patch, vault } = args
  const consent =
    patch.experimentalWeixinConsentAccepted !== undefined
      ? Boolean(patch.experimentalWeixinConsentAccepted)
      : cfg.weixinIlink.experimentalWeixinConsentAccepted
  const nextEnabled = patch.enabled !== undefined ? Boolean(patch.enabled) : cfg.weixinIlink.enabled
  if (nextEnabled) {
    assertWeixinExperimentalConsent(consent)
  }
  const nextAllowPrivate =
    patch.allowPrivateNetwork !== undefined
      ? Boolean(patch.allowPrivateNetwork)
      : cfg.weixinIlink.allowPrivateNetwork
  let nextBaseUrl = cfg.weixinIlink.baseUrl
  if (patch.baseUrl === null) {
    nextBaseUrl = undefined
  } else if (typeof patch.baseUrl === 'string' && patch.baseUrl.trim()) {
    nextBaseUrl = normalizeImBridgeBaseUrl(patch.baseUrl.trim())
  }
  const prevEffective = cfg.weixinIlink.baseUrl ?? WEIXIN_ILINK_API_BASE
  const nextEffective = nextBaseUrl ?? WEIXIN_ILINK_API_BASE
  const originOrNetChanged =
    originOfUrl(prevEffective) !== originOfUrl(nextEffective) ||
    nextAllowPrivate !== cfg.weixinIlink.allowPrivateNetwork
  const existingToken = await vault.getKey('weixin-ilink', 'bot-token').catch(() => null)
  if (originOrNetChanged && existingToken && patch.resetKeyOnOriginChange !== true) {
    throw new Error(
      'Changing WeChat iLink baseUrl origin or allowPrivateNetwork while a Vault token is saved requires resetKeyOnOriginChange: true.'
    )
  }
  if (originOrNetChanged && existingToken && patch.resetKeyOnOriginChange === true) {
    await vault.deleteKey('weixin-ilink', 'bot-token')
  }
  const next: WeixinIlinkChannelStoredConfig = WeixinIlinkChannelStoredConfigSchema.parse({
    ...cfg.weixinIlink,
    enabled: consent ? nextEnabled : false,
    experimentalWeixinConsentAccepted: consent,
    allowPrivateNetwork: nextAllowPrivate,
    ...(consent && !cfg.weixinIlink.experimentalWeixinConsentAcceptedAt
      ? { experimentalWeixinConsentAcceptedAt: Date.now() }
      : {}),
    ...(nextBaseUrl ? { baseUrl: nextBaseUrl } : {})
  })
  if (!nextBaseUrl) {
    delete next.baseUrl
  }
  return next
}

export function createWiredWeixinClient(args: {
  cfg: WeixinIlinkChannelStoredConfig
  token: string | null
  vault: ModelFabricKeyVault
  blockedSenders: BlockedRingBuffer
  stateRef: () => ExtendedChannelRuntimeStatus
  setState: (next: ExtendedChannelRuntimeStatus) => void
  readConfig: () => Promise<ExtendedConfigFile>
  saveConfig: (next: ExtendedConfigFile) => Promise<void>
  allSecrets: () => Promise<string[]>
  notifyChanged: () => void
  getPipeline: () => ExtendedImPipelineDeps
  pairing?: Pick<ImBridgePairingStore, 'verifyPairingCode'>
  factory?: (opts: ConstructorParameters<typeof WeixinIlinkClient>[0]) => WeixinIlinkClient
}): WeixinIlinkClient {
  const { cfg, token, vault } = args
  const make = args.factory ?? ((o) => new WeixinIlinkClient(o))
  const baseUrl = cfg.baseUrl ?? WEIXIN_ILINK_API_BASE
  const client = make({
    experimentalWeixinConsentAccepted: true,
    baseUrl: cfg.baseUrl,
    allowPrivateNetwork: cfg.allowPrivateNetwork,
    pairedUserId: cfg.pairedOwner?.ownerUserId ?? cfg.userId ?? null,
    credentials: token
      ? { botToken: token, baseUrl, botId: cfg.botId ?? '', userId: cfg.userId ?? '' }
      : null,
    collectSecrets: () => args.allSecrets(),
    onCredentials: async (creds) => {
      await vault.setKey('weixin-ilink', 'bot-token', creds.botToken)
      const cur = await args.readConfig()
      const pairedOwner =
        cur.weixinIlink.pairedOwner ??
        (creds.userId ? { ownerUserId: creds.userId, dmChatId: creds.userId, pairedAt: Date.now() } : null)
      await args.saveConfig({
        ...cur,
        weixinIlink: {
          ...cur.weixinIlink,
          botId: creds.botId,
          userId: creds.userId,
          baseUrl: creds.baseUrl,
          pairedOwner
        }
      })
      args.notifyChanged()
    },
    onStatus: (state, err) => {
      args.setState({
        ...args.stateRef(),
        state,
        ...(state === 'connected' ? { connectedAt: Date.now(), lastError: undefined } : {}),
        ...(err ? { lastError: err } : {})
      })
      args.notifyChanged()
    },
    onPairAttempt: async ({ userId, rawCode }) => {
      const cur = await args.readConfig()
      const existingOwnerId = cur.weixinIlink.pairedOwner?.ownerUserId || cur.weixinIlink.userId || null
      if (existingOwnerId && existingOwnerId !== userId) {
        return { ok: false, replyText: 'WeChat iLink is already paired to another owner.' }
      }
      if (!args.pairing) {
        return {
          ok: false,
          replyText: 'No active WeChat iLink pairing challenge. Start pairing in Pelago Desktop first.'
        }
      }
      const checked = await args.pairing.verifyPairingCode('weixinIlink', rawCode)
      if (checked.status !== 'verified') {
        const replyText =
          checked.status === 'invalid'
            ? `Invalid pairing code (${checked.attemptsRemaining} attempts remaining).`
            : checked.status === 'locked'
              ? 'Pairing code locked after too many failed attempts. Generate a new code in Pelago Desktop.'
              : checked.status === 'expired'
                ? 'Pairing code expired. Generate a new code in Pelago Desktop.'
                : 'No active WeChat iLink pairing challenge. Start pairing in Pelago Desktop first.'
        return { ok: false, replyText }
      }
      const latest = await args.readConfig()
      const latestOwnerId =
        latest.weixinIlink.pairedOwner?.ownerUserId || latest.weixinIlink.userId || null
      if (latestOwnerId && latestOwnerId !== userId) {
        return { ok: false, replyText: 'WeChat iLink is already paired to another owner.' }
      }
      await args.saveConfig({
        ...latest,
        weixinIlink: {
          ...latest.weixinIlink,
          pairedOwner: { ownerUserId: userId, dmChatId: userId, pairedAt: Date.now() }
        }
      })
      args.notifyChanged()
      return { ok: true, replyText: 'WeChat iLink owner paired with Pelago.' }
    },
    onInboundMessage: async (msg) => {
      args.setState({ ...args.stateRef(), lastInboundAt: Date.now() })
      args.notifyChanged()
      const latest = (await args.readConfig()).weixinIlink
      await dispatchWeixinInboundMessage({
        msg,
        cfg: latest,
        client,
        blockedSenders: args.blockedSenders,
        collectSecrets: () => args.allSecrets(),
        notifyChanged: args.notifyChanged,
        pipeline: args.getPipeline()
      })
    }
  })
  return client
}
