// Renderer RPC client for extended IM Bridge controls (BlockedRingBuffer, DingTalk, Email Draft-Only, WeChat iLink).
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  EmailDraftRecord,
  WeixinQrLoginState
} from '../../../../shared/im-bridge/im-bridge-extended-schemas'
import type {
  ImBridgeChannelId,
  ImBridgeSnapshot
} from '../../../../shared/im-bridge/im-bridge-schemas'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'

const defaultTarget = (): RuntimeClientTarget => ownBotHost().target

export function approveImBlockedSender(
  input: { channel: ImBridgeChannelId; kind: 'user' | 'group'; id: string },
  target: RuntimeClientTarget = defaultTarget()
): Promise<ImBridgeSnapshot> {
  return callRuntimeRpc<ImBridgeSnapshot>(target, 'pelago.im.approveBlockedSender', input)
}

export function dismissImBlockedSender(
  input: { channel: ImBridgeChannelId; kind: 'user' | 'group'; id: string },
  target: RuntimeClientTarget = defaultTarget()
): Promise<ImBridgeSnapshot> {
  return callRuntimeRpc<ImBridgeSnapshot>(target, 'pelago.im.dismissBlockedSender', input)
}

export function updateDingTalkImChannel(
  input: Partial<{
    enabled: boolean
    clientId: string
    clientSecret: string | null
    allowPrivateNetwork: boolean
    useSystemProxy: boolean
  }>,
  target: RuntimeClientTarget = defaultTarget()
): Promise<ImBridgeSnapshot> {
  return callRuntimeRpc<ImBridgeSnapshot>(target, 'pelago.im.updateDingTalk', input)
}

export function updateEmailDraftImChannel(
  input: Partial<{
    enabled: boolean
    imapHost: string
    imapPort: number
    imapSecure: boolean
    username: string
    password: string | null
    userAddress: string | null
    pollIntervalSec: number
  }>,
  target: RuntimeClientTarget = defaultTarget()
): Promise<ImBridgeSnapshot> {
  return callRuntimeRpc<ImBridgeSnapshot>(target, 'pelago.im.updateEmailDraft', input)
}

export function listImEmailDrafts(
  target: RuntimeClientTarget = defaultTarget()
): Promise<EmailDraftRecord[]> {
  return callRuntimeRpc<EmailDraftRecord[]>(target, 'pelago.im.listEmailDrafts', {})
}

export function updateWeixinImChannel(
  input: Partial<{
    enabled: boolean
    experimentalWeixinConsentAccepted: boolean
    baseUrl: string | null
  }>,
  target: RuntimeClientTarget = defaultTarget()
): Promise<ImBridgeSnapshot> {
  return callRuntimeRpc<ImBridgeSnapshot>(target, 'pelago.im.updateWeixin', input)
}

export function runWeixinQrAction(
  action: 'start' | 'poll' | 'logout',
  target: RuntimeClientTarget = defaultTarget()
): Promise<WeixinQrLoginState> {
  return callRuntimeRpc<WeixinQrLoginState>(target, 'pelago.im.weixinQr', { action })
}
