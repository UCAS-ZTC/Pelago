// Multi-provider pure-HTTP Cloud TTS adapters: OpenAI-compatible, Doubao (Volcano Engine) & DashScope.
import { randomUUID } from 'node:crypto'
import { redactSecretLike } from '../../../shared/crash-reporting/crash-report-redaction'
import {
  CLOUD_TTS_MAX_TEXT_CHARS,
  type CloudTtsAudioFormat,
  type CloudTtsConfig
} from '../../../shared/speech/tts-types'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import type { UpstreamFetchFn } from '../../model-fabric/model-fabric-pinned-fetch'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import { withTotalTimeoutSignal } from '../../im-bridge/im-bridge-multipart'
import { DEFAULT_TTS_BASE_URLS } from './cloud-tts-store'

const TTS_TIMEOUT_MS = 30_000
const MAX_TTS_AUDIO_BYTES = 16 * 1024 * 1024
const textEncoder = new TextEncoder()

export type CloudTtsRawAudioResult = {
  audioBytes: Uint8Array
  mimeType: string
  charCount: number
}

export function mimeTypeForTtsFormat(format: CloudTtsAudioFormat): string {
  if (format === 'opus') {
    return 'audio/ogg'
  }
  if (format === 'wav') {
    return 'audio/wav'
  }
  return 'audio/mpeg'
}

/** Sanitizes markdown & scrubs any vault secrets before sending text to an external Cloud TTS provider. */
export function prepareTextForCloudTts(rawText: string, secrets: readonly string[]): string {
  const scrubbed = scrubDirectToolText(rawText, secrets)
  const plain = scrubbed
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*{1,3}([^*]+)\*{1,3}/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
  return sliceAtCodeUnitLimit(plain, CLOUD_TTS_MAX_TEXT_CHARS)
}

function redactError(raw: string, apiKey: string): string {
  const withoutKey = apiKey ? raw.split(apiKey).join('[REDACTED]') : raw
  return redactSecretLike(withoutKey).slice(0, 260)
}

async function readBoundedAudioBytes(res: Response): Promise<Uint8Array> {
  const buf = new Uint8Array(await res.arrayBuffer())
  if (buf.byteLength === 0) {
    throw new Error('Cloud TTS provider returned empty audio payload.')
  }
  if (buf.byteLength > MAX_TTS_AUDIO_BYTES) {
    throw new Error('Cloud TTS audio response exceeds 16 MB safety limit.')
  }
  return buf
}

export async function synthesizeOpenAiCompatibleTts(args: {
  config: CloudTtsConfig
  apiKey: string
  text: string
  voice: string
  speed: number
  format: CloudTtsAudioFormat
  fetchUpstream: UpstreamFetchFn
  signal?: AbortSignal
}): Promise<CloudTtsRawAudioResult> {
  const base = (args.config.baseUrl ?? DEFAULT_TTS_BASE_URLS['openai-compatible']).replace(/\/+$/, '')
  const url = base.endsWith('/v1/audio/speech')
    ? base
    : base.endsWith('/v1')
      ? `${base}/audio/speech`
      : `${base}/v1/audio/speech`
  const bounded = withTotalTimeoutSignal(args.signal, TTS_TIMEOUT_MS)
  try {
    const res = await args.fetchUpstream({
      url,
      method: 'POST',
      headers: {
        authorization: `Bearer ${args.apiKey}`,
        'content-type': 'application/json; charset=utf-8'
      },
      body: textEncoder.encode(
        JSON.stringify({
          model: args.config.model || 'tts-1',
          input: args.text,
          voice: args.voice,
          response_format: args.format,
          speed: args.speed
        })
      ),
      signal: bounded.signal,
      allowPrivateNetwork: args.config.allowPrivateNetwork,
      connectTimeoutMs: 15_000
    })
    if (!res.ok) {
      const errBody = await res.text().catch(() => '')
      throw new Error(
        redactError(`OpenAI-compatible TTS failed (HTTP ${res.status}): ${errBody}`, args.apiKey)
      )
    }
    const audioBytes = await readBoundedAudioBytes(res)
    const contentType = res.headers.get('content-type')?.split(';')[0]?.trim()
    return {
      audioBytes,
      mimeType: contentType && contentType.startsWith('audio/') ? contentType : mimeTypeForTtsFormat(args.format),
      charCount: args.text.length
    }
  } finally {
    bounded.dispose()
  }
}

export async function synthesizeDoubaoTts(args: {
  config: CloudTtsConfig
  apiKey: string
  text: string
  voice: string
  speed: number
  format: CloudTtsAudioFormat
  fetchUpstream: UpstreamFetchFn
  signal?: AbortSignal
}): Promise<CloudTtsRawAudioResult> {
  const appId = args.config.appId?.trim()
  if (!appId) {
    throw new Error('Doubao (Volcano Engine) TTS requires an App ID.')
  }
  const base = (args.config.baseUrl ?? DEFAULT_TTS_BASE_URLS.doubao).replace(/\/+$/, '')
  const url = base.endsWith('/api/v1/tts') ? base : `${base}/api/v1/tts`
  const encoding = args.format === 'opus' ? 'ogg_opus' : args.format
  const bounded = withTotalTimeoutSignal(args.signal, TTS_TIMEOUT_MS)
  try {
    const res = await args.fetchUpstream({
      url,
      method: 'POST',
      headers: {
        authorization: `Bearer;${args.apiKey}`,
        'content-type': 'application/json; charset=utf-8'
      },
      body: textEncoder.encode(
        JSON.stringify({
          app: {
            appid: appId,
            token: 'access_token',
            cluster: args.config.cluster?.trim() || 'volcano_tts'
          },
          user: { uid: 'pelago-owner' },
          audio: {
            voice_type: args.voice,
            encoding,
            speed_ratio: args.speed
          },
          request: {
            reqid: randomUUID(),
            text: args.text,
            text_type: 'plain',
            operation: 'query'
          }
        })
      ),
      signal: bounded.signal,
      allowPrivateNetwork: args.config.allowPrivateNetwork,
      connectTimeoutMs: 15_000
    })
    const raw = await res.text()
    const parsed = JSON.parse(raw) as { code?: number; message?: string; data?: string }
    if (!res.ok || (parsed.code !== undefined && parsed.code !== 3000) || !parsed.data) {
      throw new Error(
        redactError(
          `Doubao TTS failed (${String(parsed.code ?? res.status)}): ${parsed.message ?? raw}`,
          args.apiKey
        )
      )
    }
    const audioBytes = new Uint8Array(Buffer.from(parsed.data, 'base64'))
    if (audioBytes.byteLength === 0) {
      throw new Error('Doubao TTS returned empty audio data.')
    }
    return { audioBytes, mimeType: mimeTypeForTtsFormat(args.format), charCount: args.text.length }
  } finally {
    bounded.dispose()
  }
}

export async function synthesizeDashScopeTts(args: {
  config: CloudTtsConfig
  apiKey: string
  text: string
  voice: string
  speed: number
  format: CloudTtsAudioFormat
  fetchUpstream: UpstreamFetchFn
  signal?: AbortSignal
}): Promise<CloudTtsRawAudioResult> {
  const base = (args.config.baseUrl ?? DEFAULT_TTS_BASE_URLS.dashscope).replace(/\/+$/, '')
  const url = base.includes('/api/v1/services/')
    ? base
    : `${base}/api/v1/services/aigc/multimodal-generation/generation`
  const bounded = withTotalTimeoutSignal(args.signal, TTS_TIMEOUT_MS)
  try {
    const res = await args.fetchUpstream({
      url,
      method: 'POST',
      headers: {
        authorization: `Bearer ${args.apiKey}`,
        'content-type': 'application/json; charset=utf-8'
      },
      body: textEncoder.encode(
        JSON.stringify({
          model: args.config.model || 'qwen-tts',
          input: { text: args.text, voice: args.voice },
          parameters: { format: args.format, rate: args.speed }
        })
      ),
      signal: bounded.signal,
      allowPrivateNetwork: args.config.allowPrivateNetwork,
      connectTimeoutMs: 15_000
    })
    if (!res.ok) {
      const errBody = await res.text().catch(() => '')
      throw new Error(
        redactError(`DashScope TTS failed (HTTP ${res.status}): ${errBody}`, args.apiKey)
      )
    }
    const contentType = res.headers.get('content-type')?.toLowerCase() ?? ''
    if (contentType.startsWith('audio/') || contentType.includes('octet-stream')) {
      const audioBytes = await readBoundedAudioBytes(res)
      return { audioBytes, mimeType: mimeTypeForTtsFormat(args.format), charCount: args.text.length }
    }
    const parsed = (await res.json()) as {
      code?: string
      message?: string
      output?: { audio?: { data?: string; url?: string } }
    }
    if (parsed.code) {
      throw new Error(
        redactError(`DashScope TTS error (${parsed.code}): ${parsed.message ?? ''}`, args.apiKey)
      )
    }
    const inlineData = parsed.output?.audio?.data
    if (inlineData) {
      const audioBytes = new Uint8Array(Buffer.from(inlineData, 'base64'))
      return { audioBytes, mimeType: mimeTypeForTtsFormat(args.format), charCount: args.text.length }
    }
    const audioUrl = parsed.output?.audio?.url
    if (audioUrl) {
      const dl = await args.fetchUpstream({
        url: audioUrl,
        method: 'GET',
        headers: {},
        signal: bounded.signal,
        allowPrivateNetwork: args.config.allowPrivateNetwork,
        connectTimeoutMs: 15_000
      })
      if (!dl.ok) {
        throw new Error(`DashScope TTS audio download failed (HTTP ${dl.status}).`)
      }
      const audioBytes = await readBoundedAudioBytes(dl)
      return { audioBytes, mimeType: mimeTypeForTtsFormat(args.format), charCount: args.text.length }
    }
    throw new Error('DashScope TTS response contained neither inline audio data nor audio URL.')
  } finally {
    bounded.dispose()
  }
}
