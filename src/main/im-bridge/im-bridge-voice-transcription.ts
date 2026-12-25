// Mobile voice transcription engine for IM Bridge: unified priority, magic-byte sniff, local STT & MRC fallback.
import type { ImBridgeVoiceConfig, ImBridgeVoiceReadiness } from '../../shared/im-bridge/im-bridge-diagnostics-schemas'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import { isExplicitLoopbackHost } from '../../shared/model-fabric/model-fabric-url-normalization'
import { openAiCompatibleTranscriptionUrl } from '../../shared/speech/openai-compatible-endpoint'
import type { AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { createGuardedUpstreamFetch, type UpstreamFetchFn } from '../model-fabric/model-fabric-pinned-fetch'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import { getRegisteredInternalLoopbackControlPorts } from '../pelago-direct/internal-loopback-ports'
import { OPENAI_TRANSCRIPTION_URL } from '../speech/cloud-transcription-target'
import { hasOpenAiSpeechApiKey, readOpenAiSpeechApiKey } from '../speech/openai-api-key-store'
import { canReadOpenAiCompatibleSpeechProvider, readOpenAiCompatibleSpeechProvider } from '../speech/openai-compatible-speech-provider-store'
import { readOpenAiErrorMessage, sanitizeOpenAiTranscriptionErrorMessage, type OpenAiTranscriptionResponse } from '../speech/openai-transcription-client'
import { normalizeImAudioUploadMeta, sniffImAudioContainer, tryTranscodeAudioToWav } from './im-bridge-audio-magic'
import { scrubImTransportError } from './im-bridge-channel-delivery'
import { findReadyLocalSpeechModel, transcribeImVoiceLocally, type ReadyLocalSpeechEngineInfo } from './im-bridge-local-stt'
import { buildMultipartFormData, readBoundedResponseText, withTotalTimeoutSignal, type MultipartField } from './im-bridge-multipart'
export { imVoiceCopy, type ImVoiceCopy } from './im-bridge-voice-i18n'
export { normalizeImAudioUploadMeta }

export const IM_VOICE_MAX_BYTES = 10 * 1024 * 1024
export const IM_VOICE_MAX_DURATION_SEC = 300
export const IM_VOICE_TIMEOUT_MS = 30_000
const MAX_STT_JSON_BYTES = 256 * 1024
const TRANSCRIPTION_MODEL_ID_RE =
  /(?:^|[-_/])(whisper|transcribe|sensevoice|paraformer|fun-asr|asr|stt)(?:[-_/0-9.]|$)/i

export type ResolvedImVoiceTarget = {
  url: string
  model: string
  apiKey: string
  label: string
  allowPrivateNetwork?: boolean
}

const providerHostname = (baseUrl: string): string | null => {
  try { return new URL(baseUrl).hostname.toLowerCase() } catch { return null }
}
const tryTranscriptionUrl = (baseUrl: string): string | null => {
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
    if (explicit) { out.push({ provider: p, url, model: explicit.id.trim(), priority: 0 }) }
    else if (p.authHeaderMode !== 'none' && providerHostname(p.baseUrl) === 'api.groq.com') {
      out.push({ provider: p, url, model: 'whisper-large-v3-turbo', priority: 1 })
    } else if (p.authHeaderMode !== 'none' && (p.presetId === 'openai' || providerHostname(p.baseUrl) === 'api.openai.com')) {
      out.push({ provider: p, url, model: 'whisper-1', priority: 2 })
    }
  }
  return out.toSorted((a, b) => a.priority - b.priority)
}

/** Deterministic non-prompting readiness check matching cloud + local speech + Model Routing Center priority. */
export async function inspectImBridgeVoiceReadiness(
  voiceConfig?: ImBridgeVoiceConfig,
  overrides?: { findLocalModel?: () => Promise<ReadyLocalSpeechEngineInfo | null> }
): Promise<ImBridgeVoiceReadiness> {
  const enabled = voiceConfig?.enabled !== false
  const hint = voiceConfig?.languageHint
  if (await canReadOpenAiCompatibleSpeechProvider().catch(() => false)) {
    return { configured: true, enabled, sourceKind: 'speech-provider', sourceLabel: 'Speech Provider', ...(hint ? { languageHint: hint } : {}) }
  }
  if (await hasOpenAiSpeechApiKey().catch(() => false)) {
    return { configured: true, enabled, sourceKind: 'openai-key', sourceLabel: 'OpenAI Speech', model: 'gpt-transcribe', ...(hint ? { languageHint: hint } : {}) }
  }
  const local = await (overrides?.findLocalModel ?? (() => findReadyLocalSpeechModel()))().catch(() => null)
  if (local) {
    return { configured: true, enabled, sourceKind: 'local-speech', sourceLabel: local.label, model: local.modelId, ...(hint ? { languageHint: hint } : {}) }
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

/** Resolves ALL cloud transcription targets in strict order (Speech Provider -> OpenAI Speech -> ALL MRC candidates). */
export async function resolveImVoiceTranscriptionTargets(): Promise<ResolvedImVoiceTarget[]> {
  const targets: ResolvedImVoiceTarget[] = []
  try {
    const provider = await readOpenAiCompatibleSpeechProvider()
    const url = provider ? tryTranscriptionUrl(provider.baseUrl) : null
    if (provider && url && provider.model.trim()) {
      const host = new URL(url).hostname
      targets.push({
        url, model: provider.model.trim(), apiKey: provider.apiKey,
        label: new URL(url).host, allowPrivateNetwork: isExplicitLoopbackHost(host)
      })
    }
  } catch { /* Fall through cleanly. */ }

  try {
    const apiKey = (await readOpenAiSpeechApiKey()).trim()
    if (apiKey) {
      targets.push({ url: OPENAI_TRANSCRIPTION_URL, model: 'gpt-transcribe', apiKey, label: 'OpenAI', allowPrivateNetwork: false })
    }
  } catch { /* Fall through cleanly. */ }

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
    targets.push({
      url: cand.url, model: cand.model, apiKey,
      label: cand.provider.label.trim() || new URL(cand.url).host,
      allowPrivateNetwork: cand.provider.allowPrivateNetwork === true || isExplicitLoopbackHost(new URL(cand.url).hostname)
    })
  }
  return targets
}

/** Returns the top-priority cloud transcription target, or null when only local/unconfigured. */
export async function resolveImVoiceTranscriptionTarget(): Promise<ResolvedImVoiceTarget | null> {
  return (await resolveImVoiceTranscriptionTargets())[0] ?? null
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

function isInternalLoopbackControlPort(url: URL): boolean {
  if (!isExplicitLoopbackHost(url.hostname)) { return false }
  const port = url.port ? Number.parseInt(url.port, 10) : url.protocol === 'https:' ? 443 : 80
  const envRpcPort = Number.parseInt(process.env.ORCA_RPC_PORT ?? '', 10)
  if (Number.isInteger(envRpcPort) && envRpcPort > 0 && port === envRpcPort) { return true }
  return getRegisteredInternalLoopbackControlPorts().includes(port)
}

function buildTranscriptionMultipart(
  target: ResolvedImVoiceTarget, bytes: Uint8Array, uploadName: string, uploadMime: string, languageHint?: string
): { contentType: string; body: Uint8Array } {
  const fields: MultipartField[] = [{ name: 'model', value: target.model }]
  const lang = languageHint?.trim()
  if (lang) { fields.push({ name: /^gpt-(live-)?transcribe/.test(target.model) ? 'languages[]' : 'language', value: lang }) }
  fields.push({ name: 'file', filename: uploadName, contentType: uploadMime, bytes })
  return buildMultipartFormData(fields)
}

async function postGuardedVoiceTranscription(
  target: ResolvedImVoiceTarget, multipart: { contentType: string; body: Uint8Array }, signal: AbortSignal,
  options?: { resolveDns?: AddressLookup; upstreamFetch?: UpstreamFetchFn }
): Promise<Response> {
  if (isInternalLoopbackControlPort(new URL(target.url))) {
    throw new Error('Blocked speech transcription request to Pelago internal loopback control port.')
  }
  const fetchUpstream = options?.upstreamFetch ?? createGuardedUpstreamFetch({
    resolveDns: options?.resolveDns, ...(options?.resolveDns ? { proxyFetch: null } : {})
  })
  const headers: Record<string, string> = { 'content-type': multipart.contentType, ...(target.apiKey ? { authorization: `Bearer ${target.apiKey}` } : {}) }
  const res = await fetchUpstream({ url: target.url, method: 'POST', headers, body: multipart.body, signal, allowPrivateNetwork: target.allowPrivateNetwork === true })
  if (res.status >= 300 && res.status < 400) {
    void res.body?.cancel().catch(() => undefined)
    throw new Error(`Refusing HTTP ${res.status} redirect on speech transcription endpoint.`)
  }
  return res
}

function buildTranscriptionForm(target: ResolvedImVoiceTarget, bytes: Uint8Array, uploadName: string, uploadMime: string, languageHint?: string): FormData {
  const form = new FormData()
  form.append('model', target.model)
  const lang = languageHint?.trim()
  if (lang) { form.append(/^gpt-(live-)?transcribe/.test(target.model) ? 'languages[]' : 'language', lang) }
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  form.append('file', new Blob([copy], { type: uploadMime }), uploadName)
  return form
}

async function runSingleCloudTarget(
  target: ResolvedImVoiceTarget, bytes: Uint8Array, uploadName: string, uploadMime: string,
  languageHint: string | undefined, signal: AbortSignal, isCallerAborted: () => boolean,
  overrides?: {
    postTranscription?: (url: string, apiKey: string, form: FormData, signal: AbortSignal) => Promise<Response>
    resolveDns?: AddressLookup
    upstreamFetch?: UpstreamFetchFn
  }
): Promise<{ result: ImVoiceTranscribeResult; retryNext: boolean }> {
  try {
    const response = overrides?.postTranscription
      ? await overrides.postTranscription(target.url, target.apiKey, buildTranscriptionForm(target, bytes, uploadName, uploadMime, languageHint), signal)
      : await postGuardedVoiceTranscription(target, buildTranscriptionMultipart(target, bytes, uploadName, uploadMime, languageHint), signal, overrides)
    const rawText = await readBoundedResponseText(response, MAX_STT_JSON_BYTES, signal)
    let data: OpenAiTranscriptionResponse = {}
    try { data = JSON.parse(rawText) as OpenAiTranscriptionResponse } catch { /* Non-JSON error body handled below. */ }
    const errMsg = readOpenAiErrorMessage(data, target.apiKey)
    if (!response.ok) {
      const retryNext = response.status === 401 || response.status === 403 || response.status === 404 || response.status === 405 || response.status === 429 || response.status >= 500
      return {
        retryNext,
        result: { ok: false, code: 'error', error: scrubImTransportError(sanitizeOpenAiTranscriptionErrorMessage(errMsg ?? `${target.label} HTTP ${response.status}`, target.apiKey)) }
      }
    }
    const text = typeof data.text === 'string' ? data.text.trim() : ''
    return {
      retryNext: false,
      result: text ? { ok: true, text, model: target.model, sourceLabel: target.label } : { ok: false, code: 'empty', error: 'Empty transcription text.' }
    }
  } catch (err) {
    const timedOut = signal.aborted && !isCallerAborted()
    const rawMsg = timedOut ? `${target.label} transcription timed out.` : err instanceof Error ? err.message : String(err)
    return {
      retryNext: !isCallerAborted(),
      result: { ok: false, code: 'error', error: scrubImTransportError(sanitizeOpenAiTranscriptionErrorMessage(rawMsg, target.apiKey)) }
    }
  }
}

export async function transcribeImVoiceBuffer(
  input: ImVoiceTranscribeInput,
  overrides?: {
    resolveTarget?: () => Promise<ResolvedImVoiceTarget | null>
    resolveTargets?: () => Promise<ResolvedImVoiceTarget[]>
    transcribeLocal?: (args: { bytes: Uint8Array; fileName: string; languageHint?: string; signal?: AbortSignal }) => Promise<ImVoiceTranscribeResult>
    transcodeToWav?: typeof tryTranscodeAudioToWav
    postTranscription?: (url: string, apiKey: string, form: FormData, signal: AbortSignal) => Promise<Response>
    resolveDns?: AddressLookup
    upstreamFetch?: UpstreamFetchFn
    timeoutMs?: number
  }
): Promise<ImVoiceTranscribeResult> {
  if (input.bytes.byteLength === 0) { return { ok: false, code: 'empty', error: 'Empty audio payload.' } }
  if (input.bytes.byteLength > IM_VOICE_MAX_BYTES) {
    return { ok: false, code: 'too_large', error: `Audio exceeds ${Math.round(IM_VOICE_MAX_BYTES / (1024 * 1024))} MB limit.` }
  }
  let targets: ResolvedImVoiceTarget[]
  if (input.target) {
    targets = [input.target]
  } else if (overrides?.resolveTargets) {
    targets = await overrides.resolveTargets()
  } else if (overrides?.resolveTarget) {
    const single = await overrides.resolveTarget()
    targets = single ? [single] : []
  } else {
    targets = await resolveImVoiceTranscriptionTargets()
  }
  const runLocal = overrides?.transcribeLocal ?? ((a) => transcribeImVoiceLocally(a))

  if (targets.length === 0) {
    const localRes = await runLocal({ bytes: input.bytes, fileName: input.fileName, languageHint: input.languageHint, signal: input.signal })
    return localRes.ok || localRes.code !== 'not_configured'
      ? localRes
      : { ok: false, code: 'not_configured', error: 'No speech transcription provider configured.' }
  }

  let uploadBytes = input.bytes
  const sniffed = sniffImAudioContainer(input.bytes)
  let { uploadName, uploadMime } = normalizeImAudioUploadMeta(input.fileName, input.mimeType, input.bytes)
  if ((sniffed && !sniffed.whisperNative) || uploadMime === 'audio/amr') {
    const wav = await (overrides?.transcodeToWav ?? tryTranscodeAudioToWav)(input.bytes, sniffed?.ext ?? '.amr', input.signal)
    if (wav) {
      uploadBytes = wav
      uploadName = uploadName.replace(/\.[^.]+$/, '.wav')
      uploadMime = 'audio/wav'
    }
  }

  let lastFailure: ImVoiceTranscribeResult | null = null
  for (let i = 0; i < targets.length; i += 1) {
    const bounded = withTotalTimeoutSignal(input.signal, overrides?.timeoutMs ?? IM_VOICE_TIMEOUT_MS)
    try {
      const { result, retryNext } = await runSingleCloudTarget(
        targets[i]!, uploadBytes, uploadName, uploadMime, input.languageHint,
        bounded.signal, () => Boolean(input.signal?.aborted), overrides
      )
      if (result.ok || result.code === 'empty') { return result }
      lastFailure = result
      if (!retryNext) { break }
    } finally {
      bounded.dispose()
    }
  }

  if (!input.target && !overrides?.resolveTarget) {
    const localFallback = await runLocal({ bytes: uploadBytes, fileName: uploadName, languageHint: input.languageHint, signal: input.signal })
    if (localFallback.ok) { return localFallback }
  }
  return lastFailure ?? { ok: false, code: 'error', error: 'Voice transcription failed.' }
}
