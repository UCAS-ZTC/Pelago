// Renderer RPC client for Pelago's lightweight multi-provider Cloud TTS (`pelago.tts.*`).
import { ownBotHost } from '@/lib/bot-hosts'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  CloudTtsAudioFormat,
  CloudTtsProviderId,
  CloudTtsPublicStatus,
  CloudTtsSynthesizeResult
} from '../../../../shared/speech/tts-types'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'

const defaultTarget = (): RuntimeClientTarget => ownBotHost().target

export type UpdateCloudTtsInput = Partial<{
  enabled: boolean
  provider: CloudTtsProviderId
  baseUrl: string | null
  model: string
  voice: string
  speed: number
  format: CloudTtsAudioFormat
  appId: string | null
  cluster: string | null
  apiKey: string | null
  resetKeyOnOriginChange: boolean
  imVoiceReplyEnabled: boolean
  allowPrivateNetwork: boolean
}>

export function fetchCloudTtsStatus(
  target: RuntimeClientTarget = defaultTarget()
): Promise<CloudTtsPublicStatus> {
  return callRuntimeRpc<CloudTtsPublicStatus>(target, 'pelago.tts.status', {})
}

export function updateCloudTtsConfig(
  input: UpdateCloudTtsInput,
  target: RuntimeClientTarget = defaultTarget()
): Promise<CloudTtsPublicStatus> {
  return callRuntimeRpc<CloudTtsPublicStatus>(target, 'pelago.tts.updateConfig', input)
}

export function synthesizeCloudTts(
  input: {
    text: string
    voice?: string
    speed?: number
    format?: CloudTtsAudioFormat
  },
  target: RuntimeClientTarget = defaultTarget()
): Promise<CloudTtsSynthesizeResult> {
  return callRuntimeRpc<CloudTtsSynthesizeResult>(target, 'pelago.tts.synthesize', input)
}
