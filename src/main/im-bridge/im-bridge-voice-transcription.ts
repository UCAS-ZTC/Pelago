// Mobile voice transcription engine for IM Bridge: unified priority, SSRF-guarded & secret-scrubbed.
import { extname } from 'node:path'
import type {
  ImBridgeVoiceConfig,
  ImBridgeVoiceReadiness
} from '../../shared/im-bridge/im-bridge-diagnostics-schemas'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import { isExplicitLoopbackHost } from '../../shared/model-fabric/model-fabric-url-normalization'
import { openAiCompatibleTranscriptionUrl } from '../../shared/speech/openai-compatible-endpoint'
import { assertUpstreamUrlAllowed } from '../model-fabric/model-fabric-address-guard'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import { getMainHttpClient } from '../network/http-client'
import { OPENAI_TRANSCRIPTION_URL } from '../speech/cloud-transcription-target'
import { hasOpenAiSpeechApiKey, readOpenAiSpeechApiKey } from '../speech/openai-api-key-store'
import {
  canReadOpenAiCompatibleSpeechProvider,
  readOpenAiCompatibleSpeechProvider
} from '../speech/openai-compatible-speech-provider-store'
import {
  readOpenAiErrorMessage,
  sanitizeOpenAiTranscriptionErrorMessage,
  type OpenAiTranscriptionResponse
} from '../speech/openai-transcription-client'
import { scrubImTransportError } from './im-bridge-channel-delivery'
import type { ImBridgeLocale } from './im-bridge-i18n'
import { readBoundedResponseText, withTotalTimeoutSignal } from './im-bridge-multipart'

export const IM_VOICE_MAX_BYTES = 10 * 1024 * 1024
export const IM_VOICE_MAX_DURATION_SEC = 300
export const IM_VOICE_TIMEOUT_MS = 30_000
const MAX_STT_JSON_BYTES = 256 * 1024
const TRANSCRIPTION_MODEL_ID_RE =
  /(?:^|[-_/])(whisper|transcribe|sensevoice|paraformer|fun-asr|asr|stt)(?:[-_/0-9.]|$)/i

const SUPPORTED_AUDIO_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.opus': 'audio/ogg', '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.mp4': 'audio/mp4', '.webm': 'audio/webm',
  '.flac': 'audio/flac', '.aac': 'audio/aac', '.amr': 'audio/amr'
}

export type ResolvedImVoiceTarget = {
  url: string
  model: string
  apiKey: string
  label: string
  allowPrivateNetwork?: boolean
}

export type ImVoiceCopy = {
  disabled: string
  notConfigured: string
  tooLarge: (maxMb: number) => string
  tooLong: (maxMin: number) => string
  emptyTranscript: string
  failed: (detail: string) => string
  transcriptEcho: (durationSec: number | undefined, transcript: string) => string
}

const VOICE_COPY: Record<ImBridgeLocale, ImVoiceCopy> = {
  en: {
    disabled:
      'Voice commands are currently disabled in Pelago IM Bridge. Enable them in Pelago Desktop (Automations → Integrations → IM Channels → Mobile Voice Commands).',
    notConfigured:
      'Voice transcription is not configured yet. Configure an OpenAI-compatible speech provider in Pelago Desktop (Settings → Voice) or enable a Whisper/SenseVoice/ASR model in Model Routing Center, then resend your voice note.',
    tooLarge: (mb) => `Voice note exceeds the ${mb} MB limit. Please send a shorter voice message.`,
    tooLong: (min) => `Voice note exceeds the ${min}-minute limit. Please split it into shorter clips.`,
    emptyTranscript: 'Could not recognize any speech in this voice message. Please try speaking closer to the mic or send text.',
    failed: (d) => `Voice transcription failed: ${d}`,
    transcriptEcho: (sec, text) => (sec ? `🎤 [Voice · ${sec}s] ${text}` : `🎤 [Voice] ${text}`)
  },
  zh: {
    disabled: '当前已在 IM 通道关闭语音指令。请在 Pelago 桌面端「自动化 → 集成 → IM 通道 → 移动端语音指令」中重新开启。',
    notConfigured:
      '尚未配置语音转写引擎，暂时无法识别语音消息。请在 Pelago 桌面端「设置 → 语音」配置兼容 OpenAI 的语音服务，或在「模型路由中心」启用含 Whisper / SenseVoice / Fun-ASR 模型的服务商后重试。',
    tooLarge: (mb) => `语音文件超过 ${mb} MB 上限，请发送更短的语音消息。`,
    tooLong: (min) => `语音时长超过 ${min} 分钟上限，请分段发送语音。`,
    emptyTranscript: '未能从该语音中识别出有效文字，请靠近麦克风重说或改发文字。',
    failed: (d) => `语音转写失败：${d}`,
    transcriptEcho: (sec, text) => (sec ? `🎤 [语音转写 · ${sec}s] ${text}` : `🎤 [语音转写] ${text}`)
  },
  'zh-Hant': {
    disabled: '目前已於 IM 通道關閉語音指令。請在 Pelago 桌面端「自動化 → 整合 → IM 通道 → 行動端語音指令」重新開啟。',
    notConfigured:
      '尚未設定語音轉寫引擎，暫時無法辨識語音訊息。請在 Pelago 桌面端「設定 → 語音」設定相容 OpenAI 的語音服務，或在「模型路由中心」啟用含 Whisper / SenseVoice / Fun-ASR 模型的服務商後重試。',
    tooLarge: (mb) => `語音檔案超過 ${mb} MB 上限，請傳送較短的語音訊息。`,
    tooLong: (min) => `語音時長超過 ${min} 分鐘上限，請分段傳送語音。`,
    emptyTranscript: '未能從該語音中辨識出有效文字，請靠近麥克風重說或改傳文字。',
    failed: (d) => `語音轉寫失敗：${d}`,
    transcriptEcho: (sec, text) => (sec ? `🎤 [語音轉寫 · ${sec}s] ${text}` : `🎤 [語音轉寫] ${text}`)
  }
}

export const imVoiceCopy = (locale: ImBridgeLocale = 'en'): ImVoiceCopy => VOICE_COPY[locale] ?? VOICE_COPY.en

const providerHostname = (baseUrl: string): string | null => {
  try { return new URL(baseUrl).hostname.toLowerCase() } catch { return null }
}

function tryTranscriptionUrl(baseUrl: string): string | null {
  try { return openAiCompatibleTranscriptionUrl(baseUrl) } catch { return null }
}

type MrcVoiceCandidate = { provider: ModelFabricProvider; url: string; model: string; priority: number }

function listModelRoutingCenterVoiceCandidates(providers: readonly ModelFabricProvider[]): MrcVoiceCandidate[] {
  const out: MrcVoiceCandidate[] = []
  for (const p of providers) {
    if (!p.enabled || (p.protocol !== 'openai-chat' && p.protocol !== 'openai-responses')) { continue }
    if (p.authHeaderMode !== 'none' && !p.keys.some((k) => k.enabled)) { continue }
    const url = tryTranscriptionUrl(p.baseUrl)
    if (!url) { continue }
    const explicit = p.models.find((m) => m.enabled !== false && TRANSCRIPTION_MODEL_ID_RE.test(m.id.trim()))
    if (explicit) {
      out.push({ provider: p, url, model: explicit.id.trim(), priority: 0 })
    } else if (p.authHeaderMode !== 'none' && providerHostname(p.baseUrl) === 'api.groq.com') {
      out.push({ provider: p, url, model: 'whisper-large-v3-turbo', priority: 1 })
    } else if (p.authHeaderMode !== 'none' && (p.presetId === 'openai' || providerHostname(p.baseUrl) === 'api.openai.com')) {
      out.push({ provider: p, url, model: 'whisper-1', priority: 2 })
    }
  }
  return out.toSorted((a, b) => a.priority - b.priority)
}

/** Deterministic non-prompting readiness check matching `resolveImVoiceTranscriptionTarget()` order 1:1. */
export async function inspectImBridgeVoiceReadiness(voiceConfig?: ImBridgeVoiceConfig): Promise<ImBridgeVoiceReadiness> {
  const enabled = voiceConfig?.enabled !== false
  const hint = voiceConfig?.languageHint
  if (await canReadOpenAiCompatibleSpeechProvider().catch(() => false)) {
    return { configured: true, enabled, sourceKind: 'speech-provider', sourceLabel: 'Speech Provider', ...(hint ? { languageHint: hint } : {}) }
  }
  if (await hasOpenAiSpeechApiKey().catch(() => false)) {
    return { configured: true, enabled, sourceKind: 'openai-key', sourceLabel: 'OpenAI Speech', model: 'gpt-transcribe', ...(hint ? { languageHint: hint } : {}) }
  }
  const providers = await getHostModelFabricProviderStore().listProviders().then((s) => s.providers).catch(() => [])
  const mrc = listModelRoutingCenterVoiceCandidates(providers)[0]
  if (mrc) {
    return {
      configured: true, enabled, sourceKind: 'model-routing-center',
      sourceLabel: mrc.provider.label.trim() || mrc.provider.id, model: mrc.model,
      ...(hint ? { languageHint: hint } : {})
    }
  }
  return { configured: false, enabled, sourceKind: 'none', ...(hint ? { languageHint: hint } : {}) }
}

/** Resolves transcription endpoint in strict order: (1) Speech Provider -> (2) OpenAI Speech Key -> (3) Model Routing Center. */
export async function resolveImVoiceTranscriptionTarget(): Promise<ResolvedImVoiceTarget | null> {
  try {
    const provider = await readOpenAiCompatibleSpeechProvider()
    const url = provider ? tryTranscriptionUrl(provider.baseUrl) : null
    if (provider && url && provider.model.trim()) {
      const host = new URL(url).hostname
      return {
        url, model: provider.model.trim(), apiKey: provider.apiKey,
        label: new URL(url).host, allowPrivateNetwork: isExplicitLoopbackHost(host)
      }
    }
  } catch { /* Fall through cleanly when dedicated provider is unreadable or malformed. */ }

  try {
    const apiKey = (await readOpenAiSpeechApiKey()).trim()
    if (apiKey) {
      return { url: OPENAI_TRANSCRIPTION_URL, model: 'gpt-transcribe', apiKey, label: 'OpenAI', allowPrivateNetwork: false }
    }
  } catch { /* Fall through cleanly to Model Routing Center. */ }

  const store = getHostModelFabricProviderStore()
  const providers = await store.listProviders().then((s) => s.providers).catch(() => [])
  for (const cand of listModelRoutingCenterVoiceCandidates(providers)) {
    let apiKey = ''
    if (cand.provider.authHeaderMode !== 'none') {
      const secrets = await store.resolveActiveKeySecrets(cand.provider.id).catch(() => [])
      const active = secrets.find((e) => e.secret.trim().length > 0)
      if (!active) { continue }
      apiKey = active.secret.trim()
    }
    return {
      url: cand.url, model: cand.model, apiKey,
      label: cand.provider.label.trim() || new URL(cand.url).host,
      allowPrivateNetwork: cand.provider.allowPrivateNetwork === true || isExplicitLoopbackHost(new URL(cand.url).hostname)
    }
  }
  return null
}

/** Normalizes Telegram `.oga` / Opus voice filenames & MIME types for Whisper-compatible endpoints. */
export function normalizeImAudioUploadMeta(fileName: string, mimeType?: string | null): { uploadName: string; uploadMime: string } {
  const rawExt = extname(fileName).toLowerCase()
  const baseNoExt = (rawExt ? fileName.slice(0, -rawExt.length) : fileName).trim() || 'voice-note'
  if (rawExt === '.oga' || rawExt === '.opus') { return { uploadName: `${baseNoExt}.ogg`, uploadMime: 'audio/ogg' } }
  if (rawExt && SUPPORTED_AUDIO_MIME_BY_EXT[rawExt]) { return { uploadName: `${baseNoExt}${rawExt}`, uploadMime: SUPPORTED_AUDIO_MIME_BY_EXT[rawExt]! } }
  const cleanMime = (mimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
  if (cleanMime === 'audio/mpeg' || cleanMime === 'audio/mp3') { return { uploadName: `${baseNoExt}.mp3`, uploadMime: 'audio/mpeg' } }
  if (cleanMime === 'audio/wav' || cleanMime === 'audio/x-wav') { return { uploadName: `${baseNoExt}.wav`, uploadMime: 'audio/wav' } }
  if (cleanMime === 'audio/mp4' || cleanMime === 'audio/m4a' || cleanMime === 'audio/x-m4a') { return { uploadName: `${baseNoExt}.m4a`, uploadMime: 'audio/mp4' } }
  if (cleanMime === 'audio/webm') { return { uploadName: `${baseNoExt}.webm`, uploadMime: 'audio/webm' } }
  if (cleanMime === 'audio/flac' || cleanMime === 'audio/x-flac') { return { uploadName: `${baseNoExt}.flac`, uploadMime: 'audio/flac' } }
  if (cleanMime === 'audio/aac') { return { uploadName: `${baseNoExt}.aac`, uploadMime: 'audio/aac' } }
  return { uploadName: `${baseNoExt}.ogg`, uploadMime: 'audio/ogg' }
}

export type ImVoiceTranscribeInput = {
  bytes: Uint8Array
  fileName: string
  mimeType?: string | null
  languageHint?: string
  target?: ResolvedImVoiceTarget
  signal?: AbortSignal
}

export type ImVoiceTranscribeResult =
  | { ok: true; text: string; model: string; sourceLabel: string }
  | { ok: false; code: 'not_configured' | 'empty' | 'too_large' | 'error'; error: string }

async function postGuardedVoiceTranscription(
  target: ResolvedImVoiceTarget,
  form: FormData,
  signal: AbortSignal
): Promise<Response> {
  await assertUpstreamUrlAllowed(target.url, { allowPrivateNetwork: target.allowPrivateNetwork === true })
  const res = await getMainHttpClient().fetch(target.url, {
    method: 'POST',
    credentials: 'omit',
    redirect: 'manual',
    signal,
    headers: target.apiKey ? { Authorization: `Bearer ${target.apiKey}` } : {},
    body: form
  })
  if (res.status >= 300 && res.status < 400) {
    void res.body?.cancel().catch(() => undefined)
    throw new Error(`Refusing HTTP ${res.status} redirect on speech transcription endpoint.`)
  }
  return res
}

export async function transcribeImVoiceBuffer(
  input: ImVoiceTranscribeInput,
  overrides?: {
    resolveTarget?: () => Promise<ResolvedImVoiceTarget | null>
    postTranscription?: (url: string, apiKey: string, form: FormData, signal: AbortSignal) => Promise<Response>
    timeoutMs?: number
  }
): Promise<ImVoiceTranscribeResult> {
  if (input.bytes.byteLength === 0) { return { ok: false, code: 'empty', error: 'Empty audio payload.' } }
  if (input.bytes.byteLength > IM_VOICE_MAX_BYTES) {
    return { ok: false, code: 'too_large', error: `Audio exceeds ${Math.round(IM_VOICE_MAX_BYTES / (1024 * 1024))} MB limit.` }
  }
  const target = input.target ?? (await (overrides?.resolveTarget ?? resolveImVoiceTranscriptionTarget)())
  if (!target) { return { ok: false, code: 'not_configured', error: 'No speech transcription provider configured.' } }
  const { uploadName, uploadMime } = normalizeImAudioUploadMeta(input.fileName, input.mimeType)
  const form = new FormData()
  form.append('model', target.model)
  const lang = input.languageHint?.trim()
  if (lang) {
    form.append(/^gpt-(live-)?transcribe/.test(target.model) ? 'languages[]' : 'language', lang)
  }
  const copy = new Uint8Array(input.bytes.byteLength)
  copy.set(input.bytes)
  form.append('file', new Blob([copy], { type: uploadMime }), uploadName)

  const bounded = withTotalTimeoutSignal(input.signal, overrides?.timeoutMs ?? IM_VOICE_TIMEOUT_MS)
  try {
    const response = overrides?.postTranscription
      ? await overrides.postTranscription(target.url, target.apiKey, form, bounded.signal)
      : await postGuardedVoiceTranscription(target, form, bounded.signal)
    const rawText = await readBoundedResponseText(response, MAX_STT_JSON_BYTES, bounded.signal)
    let data: OpenAiTranscriptionResponse = {}
    try { data = JSON.parse(rawText) as OpenAiTranscriptionResponse } catch { /* Non-JSON error body handled below. */ }
    const errMsg = readOpenAiErrorMessage(data, target.apiKey)
    if (!response.ok) {
      return {
        ok: false, code: 'error',
        error: scrubImTransportError(sanitizeOpenAiTranscriptionErrorMessage(errMsg ?? `${target.label} HTTP ${response.status}`, target.apiKey))
      }
    }
    const text = typeof data.text === 'string' ? data.text.trim() : ''
    return text
      ? { ok: true, text, model: target.model, sourceLabel: target.label }
      : { ok: false, code: 'empty', error: 'Empty transcription text.' }
  } catch (err) {
    const rawMsg =
      bounded.signal.aborted && !input.signal?.aborted
        ? `${target.label} transcription timed out.`
        : err instanceof Error ? err.message : String(err)
    return {
      ok: false, code: 'error',
      error: scrubImTransportError(sanitizeOpenAiTranscriptionErrorMessage(rawMsg, target.apiKey))
    }
  } finally {
    bounded.dispose()
  }
}
