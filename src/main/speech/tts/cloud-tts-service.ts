// Lightweight multi-provider Cloud TTS runtime service (Desktop Read-Aloud & optional IM voice replies).
import type {
  CloudTtsAudioFormat,
  CloudTtsPublicStatus,
  CloudTtsSynthesizeResult
} from '../../../shared/speech/tts-types'
import {
  createGuardedUpstreamFetch,
  type UpstreamFetchFn
} from '../../model-fabric/model-fabric-pinned-fetch'
import { collectActiveModelFabricVaultSecrets } from '../../pelago-direct/pelago-direct-model-catalog'
import { assertOutboundAttachmentSafe } from '../../im-bridge/im-bridge-outbound-dlp'
import {
  prepareTextForCloudTts,
  synthesizeDashScopeTts,
  synthesizeDoubaoTts,
  synthesizeOpenAiCompatibleTts
} from './cloud-tts-providers'
import {
  createCloudTtsStore,
  type CloudTtsStore,
  type CloudTtsUpdateInput
} from './cloud-tts-store'

export type CloudTtsServiceOptions = {
  store?: CloudTtsStore
  fetchUpstream?: UpstreamFetchFn
  collectSecrets?: () => Promise<string[]>
}

export class CloudTtsService {
  private readonly store: CloudTtsStore
  private readonly fetchUpstream: UpstreamFetchFn
  private readonly collectSecrets: () => Promise<string[]>

  constructor(options?: CloudTtsServiceOptions) {
    this.store = options?.store ?? createCloudTtsStore()
    this.fetchUpstream = options?.fetchUpstream ?? createGuardedUpstreamFetch()
    this.collectSecrets =
      options?.collectSecrets ??
      (async () => {
        const [fabric, tts] = await Promise.all([
          collectActiveModelFabricVaultSecrets().catch(() => []),
          this.store.listAllSecrets().catch(() => [])
        ])
        return [...new Set([...fabric, ...tts])]
      })
  }

  getStatus(): Promise<CloudTtsPublicStatus> {
    return this.store.getPublicStatus()
  }

  updateConfig(patch: CloudTtsUpdateInput): Promise<CloudTtsPublicStatus> {
    return this.store.updateConfig(patch)
  }

  async synthesize(input: {
    text: string
    voice?: string
    speed?: number
    format?: CloudTtsAudioFormat
    signal?: AbortSignal
  }): Promise<CloudTtsSynthesizeResult> {
    const config = await this.store.readConfig()
    if (!config.enabled) {
      throw new Error('Cloud TTS is disabled. Enable it in Settings first.')
    }
    const apiKey = await this.store.getApiKey(config.provider)
    if (!apiKey) {
      throw new Error(`No API key configured in Vault for Cloud TTS provider "${config.provider}".`)
    }
    const secrets = await this.collectSecrets().catch(() => [])
    const allSecrets = [...new Set([...secrets, apiKey])]
    const cleanText = prepareTextForCloudTts(input.text, allSecrets)
    if (!cleanText) {
      throw new Error('Nothing to synthesize after sanitizing input text.')
    }
    const voice = input.voice?.trim() || config.voice
    const speed = input.speed ?? config.speed
    const format = input.format ?? config.format
    const common = {
      config,
      apiKey,
      text: cleanText,
      voice,
      speed,
      format,
      fetchUpstream: this.fetchUpstream,
      signal: input.signal
    }
    const raw =
      config.provider === 'doubao'
        ? await synthesizeDoubaoTts(common)
        : config.provider === 'dashscope'
          ? await synthesizeDashScopeTts(common)
          : await synthesizeOpenAiCompatibleTts(common)

    return {
      audioBase64: Buffer.from(raw.audioBytes).toString('base64'),
      mimeType: raw.mimeType,
      provider: config.provider,
      voice,
      charCount: raw.charCount
    }
  }

  /**
   * Optional IM voice reply synthesis: returns DLP-checked audio bytes when both Cloud TTS
   * and `imVoiceReplyEnabled` are enabled, or `null` when IM voice replies are off.
   */
  async synthesizeForImVoiceReply(input: {
    text: string
    signal?: AbortSignal
  }): Promise<{ bytes: Uint8Array; mimeType: string; fileName: string } | null> {
    const config = await this.store.readConfig()
    if (!config.enabled || !config.imVoiceReplyEnabled) {
      return null
    }
    const res = await this.synthesize({ text: input.text, signal: input.signal })
    const bytes = new Uint8Array(Buffer.from(res.audioBase64, 'base64'))
    const ext = config.format === 'opus' ? 'ogg' : config.format
    const fileName = `pelago-voice-reply.${ext}`
    const secrets = await this.collectSecrets().catch(() => [])
    assertOutboundAttachmentSafe(bytes, fileName, secrets)
    return { bytes, mimeType: res.mimeType, fileName }
  }
}

let sharedCloudTtsService: CloudTtsService | null = null

export function getHostCloudTtsService(): CloudTtsService {
  return (sharedCloudTtsService ??= new CloudTtsService())
}
