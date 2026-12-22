// Public IM Bridge status snapshot builder (masks secrets & exposes durable queue counts).
import {
  maskImSecretTail,
  type ImBridgeChannelId,
  type ImBridgeChannelRuntimeStatus,
  type ImBridgeSnapshot
} from '../../shared/im-bridge/im-bridge-schemas'
import type { ImBridgeChannelTransports } from './im-bridge-channel-transports'
import type { ImBridgeConfigStore } from './im-bridge-config-store'
import type { ImBridgePairingStore } from './im-bridge-pairing-store'

export async function buildImBridgeSnapshot(deps: {
  configStore: ImBridgeConfigStore
  transports: ImBridgeChannelTransports
  pairing: ImBridgePairingStore
  getPendingReplyCounts?: () => Record<ImBridgeChannelId, number>
  getPendingPromptCounts?: () => Record<ImBridgeChannelId, number>
  durableStoreReady?: boolean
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
      pairedOwner: cfg.pairedOwner,
      activePairing: deps.pairing.getPublicPairingState(ch),
      pendingReplyCount: replyCounts[ch],
      pendingPromptCount: promptCounts[ch]
    }
  }
  return {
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
