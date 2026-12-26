// Public IM Bridge status snapshot builder (masks secrets & exposes durable queue counts).
import {
  defaultImBridgeVoiceConfig,
  maskImSecretTail,
  type ImBridgeChannelId,
  type ImBridgeChannelRuntimeStatus,
  type ImBridgeSnapshot,
  type ImBridgeVoiceReadiness
} from '../../shared/im-bridge/im-bridge-schemas'
import type { ImBridgeChannelTransports } from './im-bridge-channel-transports'
import type { ImBridgeConfigStore } from './im-bridge-config-store'
import type { ImBridgeExtendedChannels } from './im-bridge-extended-channels'
import type { ImBridgePairingStore } from './im-bridge-pairing-store'
import { inspectImBridgeVoiceReadiness } from './im-bridge-voice-transcription'

export async function buildImBridgeSnapshot(deps: {
  configStore: ImBridgeConfigStore
  transports: ImBridgeChannelTransports
  pairing: ImBridgePairingStore
  extended?: ImBridgeExtendedChannels
  getPendingReplyCounts?: () => Record<ImBridgeChannelId, number>
  getPendingPromptCounts?: () => Record<ImBridgeChannelId, number>
  durableStoreReady?: boolean
  inspectVoiceReadiness?: () => Promise<ImBridgeVoiceReadiness>
}): Promise<ImBridgeSnapshot> {
  const [
    { config, recoveredFromBackup, recoveryReason },
    feishuSecret,
    telegramSecret,
    protection
  ] = await Promise.all([
    deps.configStore.readConfig(),
    deps.configStore.vault.getSecret('feishu').catch(() => null),
    deps.configStore.vault.getSecret('telegram').catch(() => null),
    deps.configStore.vault.protection().catch(() => null)
  ])
  const replyCounts = deps.getPendingReplyCounts?.() ?? { feishu: 0, telegram: 0 }
  const promptCounts = deps.getPendingPromptCounts?.() ?? { feishu: 0, telegram: 0 }
  const buildStatus = (
    ch: ImBridgeChannelId,
    configured: boolean
  ): ImBridgeChannelRuntimeStatus => {
    const cfg = config[ch]
    const m = deps.transports.getMetrics(ch)
    const blocked = deps.extended?.blockedSenders.list(ch) ?? []
    return {
      channel: ch,
      enabled: cfg.enabled,
      configured,
      state: cfg.enabled ? m.state : 'disabled',
      ...(m.connectedAt ? { connectedAt: m.connectedAt } : {}),
      ...(m.lastError ? { lastError: m.lastError } : {}),
      ...(m.lastInboundAt ? { lastInboundAt: m.lastInboundAt } : {}),
      ...(m.lastOutboundAt ? { lastOutboundAt: m.lastOutboundAt } : {}),
      ...(m.botIdentity ? { botIdentity: m.botIdentity } : {}),
      ...(m.commandSync ? { commandSync: m.commandSync } : {}),
      pairedOwner: cfg.pairedOwner,
      activePairing: deps.pairing.getPublicPairingState(ch),
      pendingReplyCount: replyCounts[ch],
      pendingPromptCount: promptCounts[ch],
      ...(blocked.length > 0 ? { blockedSenders: blocked } : {})
    }
  }
  const extendedSection = deps.extended
    ? await deps.extended.buildSnapshotSection().catch(() => ({}))
    : {}
  const voice = config.voice ?? defaultImBridgeVoiceConfig()
  const voiceReadiness = await (
    deps.inspectVoiceReadiness ?? (() => inspectImBridgeVoiceReadiness(voice))
  )().catch(() => ({
    configured: false,
    enabled: voice.enabled,
    sourceKind: 'none' as const
  }))
  return {
    ...extendedSection,
    feishu: {
      ...config.feishu,
      hasSecret: Boolean(feishuSecret),
      ...(feishuSecret ? { secretTail: maskImSecretTail(feishuSecret) } : {})
    },
    telegram: {
      ...config.telegram,
      hasSecret: Boolean(telegramSecret),
      ...(telegramSecret ? { secretTail: maskImSecretTail(telegramSecret) } : {})
    },
    voice,
    voiceReadiness,
    statuses: {
      feishu: buildStatus('feishu', Boolean(config.feishu.appId && feishuSecret)),
      telegram: buildStatus('telegram', Boolean(telegramSecret))
    },
    vaultProtected: protection !== 'plaintext',
    ...(deps.durableStoreReady !== undefined ? { durableStoreReady: deps.durableStoreReady } : {}),
    recoveredFromBackup,
    ...(recoveryReason ? { recoveryReason } : {})
  }
}
