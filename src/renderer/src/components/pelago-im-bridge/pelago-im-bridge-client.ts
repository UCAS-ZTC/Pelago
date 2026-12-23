// Typed renderer RPC client for Pelago Bidirectional IM Bridge (`pelago.im.*`).
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  FeishuDomain,
  ImBridgeActivePairingInfo,
  ImBridgeChannelId,
  ImBridgePushSubscriptions,
  ImBridgeSnapshot,
  ImChannelDiagnosticReport
} from '../../../../shared/im-bridge/im-bridge-schemas'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'

const defaultTarget = (): RuntimeClientTarget => ownBotHost().target

export type UpdateFeishuImInput = Partial<{
  enabled: boolean
  domain: FeishuDomain
  appId: string
  appSecret: string | null
  defaultBotId: string | null
  customBaseUrl: string | null
  allowPrivateNetwork: boolean
  useSystemProxy: boolean
  briefingTime: string | null
  pushSubscriptions: Partial<ImBridgePushSubscriptions>
}>

export type UpdateTelegramImInput = Partial<{
  enabled: boolean
  botToken: string | null
  defaultBotId: string | null
  customBaseUrl: string | null
  allowPrivateNetwork: boolean
  useSystemProxy: boolean
  briefingTime: string | null
  pushSubscriptions: Partial<ImBridgePushSubscriptions>
}>

export function fetchImBridgeSnapshot(
  target: RuntimeClientTarget = defaultTarget()
): Promise<ImBridgeSnapshot> {
  return callRuntimeRpc<ImBridgeSnapshot>(target, 'pelago.im.status', {})
}

export function updateFeishuImChannel(
  input: UpdateFeishuImInput,
  target: RuntimeClientTarget = defaultTarget()
): Promise<ImBridgeSnapshot> {
  return callRuntimeRpc<ImBridgeSnapshot>(target, 'pelago.im.updateFeishu', input)
}

export function updateTelegramImChannel(
  input: UpdateTelegramImInput,
  target: RuntimeClientTarget = defaultTarget()
): Promise<ImBridgeSnapshot> {
  return callRuntimeRpc<ImBridgeSnapshot>(target, 'pelago.im.updateTelegram', input)
}

export function startImPairing(
  channel: ImBridgeChannelId,
  target: RuntimeClientTarget = defaultTarget()
): Promise<{ pairing: ImBridgeActivePairingInfo; snapshot: ImBridgeSnapshot }> {
  return callRuntimeRpc<{ pairing: ImBridgeActivePairingInfo; snapshot: ImBridgeSnapshot }>(
    target,
    'pelago.im.startPairing',
    { channel }
  )
}

export function revokeImPairing(
  channel: ImBridgeChannelId,
  target: RuntimeClientTarget = defaultTarget()
): Promise<ImBridgeSnapshot> {
  return callRuntimeRpc<ImBridgeSnapshot>(target, 'pelago.im.revokePairing', { channel })
}

export function sendImTestMessage(
  channel: ImBridgeChannelId,
  message?: string,
  target: RuntimeClientTarget = defaultTarget()
): Promise<{ ok: true; messageId: string }> {
  return callRuntimeRpc<{ ok: true; messageId: string }>(target, 'pelago.im.testSend', {
    channel,
    ...(message ? { message } : {})
  })
}

export function sendImBriefingNow(
  channel: ImBridgeChannelId,
  target: RuntimeClientTarget = defaultTarget()
): Promise<{ ok: true }> {
  return callRuntimeRpc<{ ok: true }>(target, 'pelago.im.sendBriefing', { channel })
}

export type UpdateImVoiceInput = Partial<{
  enabled: boolean
  languageHint: string | null
}>

export function reconnectImBridge(
  channel?: ImBridgeChannelId,
  target: RuntimeClientTarget = defaultTarget()
): Promise<ImBridgeSnapshot> {
  return callRuntimeRpc<ImBridgeSnapshot>(target, 'pelago.im.reconnect', channel ? { channel } : {})
}

export function diagnoseImBridgeChannel(
  channel: ImBridgeChannelId,
  target: RuntimeClientTarget = defaultTarget()
): Promise<ImChannelDiagnosticReport> {
  return callRuntimeRpc<ImChannelDiagnosticReport>(target, 'pelago.im.diagnose', { channel })
}

export function updateImBridgeVoice(
  input: UpdateImVoiceInput,
  target: RuntimeClientTarget = defaultTarget()
): Promise<ImBridgeSnapshot> {
  return callRuntimeRpc<ImBridgeSnapshot>(target, 'pelago.im.updateVoice', input)
}
