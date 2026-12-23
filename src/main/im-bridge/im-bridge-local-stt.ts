// Optional bridge from IM Bridge mobile voice notes to Pelago Desktop's ready on-device speech engine.
import { randomUUID } from 'node:crypto'
import type { VoiceSettings } from '../../shared/speech/speech-types'
import { getCatalogModel, isLocalSpeechModel, SPEECH_MODEL_CATALOG } from '../speech/model-catalog'
import {
  ensureSpeechServiceFactories,
  getSpeechModelManager,
  getSpeechSttService
} from '../speech/speech-runtime-service'
import type { SttEvent, SttService } from '../speech/stt-service'
import {
  decodeWavPcm16ToMonoFloat32,
  sniffImAudioContainer,
  tryTranscodeAudioToWav
} from './im-bridge-audio-magic'

export type ImLocalSpeechSettingsStore = {
  getSettings(): { voice?: VoiceSettings }
}

export type ReadyLocalSpeechEngineInfo = {
  modelId: string
  label: string
}

const LOCAL_MODEL_PRIORITY = [
  'sense-voice-zh-en-ja-ko-yue',
  'whisper-large-v3-turbo',
  'parakeet-tdt-0.6b-v3-int8',
  'whisper-tiny'
] as const

const LOCAL_STT_TIMEOUT_MS = 35_000
const PCM_CHUNK_SAMPLES = 16_000 * 2

let registeredSpeechSettingsStore: ImLocalSpeechSettingsStore | null = null

/** Registers the host settings store so IM Bridge can inspect and use installed on-device speech models. */
export function registerImBridgeSpeechSettingsStore(store: ImLocalSpeechSettingsStore | null): void {
  registeredSpeechSettingsStore = store
}

function resolveSettingsStore(override?: ImLocalSpeechSettingsStore): ImLocalSpeechSettingsStore | null {
  return override ?? registeredSpeechSettingsStore
}

/** Inspects whether Pelago Desktop has a ready installed on-device speech model (never downloads or throws). */
export async function findReadyLocalSpeechModel(
  storeOverride?: ImLocalSpeechSettingsStore
): Promise<ReadyLocalSpeechEngineInfo | null> {
  const store = resolveSettingsStore(storeOverride)
  if (!store) {
    return null
  }
  try {
    await ensureSpeechServiceFactories()
    const manager = getSpeechModelManager(store)
    const selectedId = store.getSettings().voice?.sttModel?.trim()
    const candidates: string[] = []
    if (selectedId) {
      const m = getCatalogModel(selectedId)
      if (m && isLocalSpeechModel(m)) {
        candidates.push(m.id)
      }
    }
    for (const id of LOCAL_MODEL_PRIORITY) {
      if (!candidates.includes(id)) {
        candidates.push(id)
      }
    }
    for (const manifest of SPEECH_MODEL_CATALOG) {
      if (isLocalSpeechModel(manifest) && !manifest.replacedBy && !candidates.includes(manifest.id)) {
        candidates.push(manifest.id)
      }
    }
    for (const modelId of candidates) {
      const state = await manager.getModelState(modelId).catch(() => null)
      if (state?.status === 'ready') {
        const label = getCatalogModel(modelId)?.label ?? modelId
        return { modelId, label }
      }
    }
    return null
  } catch {
    return null
  }
}

export async function transcribeImVoiceLocally(input: {
  bytes: Uint8Array
  fileName: string
  languageHint?: string
  signal?: AbortSignal
  store?: ImLocalSpeechSettingsStore
  sttService?: SttService
  modelInfo?: ReadyLocalSpeechEngineInfo
  transcodeToWav?: typeof tryTranscodeAudioToWav
}): Promise<
  | { ok: true; text: string; model: string; sourceLabel: string }
  | { ok: false; code: 'not_configured' | 'empty' | 'error'; error: string }
> {
  const modelInfo = input.modelInfo ?? (await findReadyLocalSpeechModel(input.store))
  if (!modelInfo) {
    return { ok: false, code: 'not_configured', error: 'No ready local speech model installed.' }
  }
  let stt = input.sttService
  if (!stt) {
    const store = resolveSettingsStore(input.store)
    if (!store) {
      return { ok: false, code: 'not_configured', error: 'Local speech store unavailable.' }
    }
    try {
      await ensureSpeechServiceFactories()
      stt = getSpeechSttService(store)
    } catch (err) {
      return {
        ok: false,
        code: 'error',
        error: err instanceof Error ? err.message : 'Local speech engine unavailable.'
      }
    }
  }

  if (input.signal?.aborted) {
    return { ok: false, code: 'error', error: 'Local speech transcription aborted.' }
  }

  let pcm = decodeWavPcm16ToMonoFloat32(input.bytes)
  if (!pcm) {
    const sniffed = sniffImAudioContainer(input.bytes)
    if (!sniffed) {
      return {
        ok: false,
        code: 'error',
        error: 'Unrecognized audio format for local speech transcription.'
      }
    }
    const transcode = input.transcodeToWav ?? tryTranscodeAudioToWav
    const wavBytes = await transcode(input.bytes, sniffed.ext, input.signal)
    if (!wavBytes) {
      return {
        ok: false,
        code: 'error',
        error:
          'Local speech engine requires WAV PCM audio or system ffmpeg to decode compressed IM voice notes.'
      }
    }
    pcm = decodeWavPcm16ToMonoFloat32(wavBytes)
    if (!pcm) {
      return { ok: false, code: 'error', error: 'Failed to decode transcoded WAV audio for local speech.' }
    }
  }

  const owner = `im-bridge-${randomUUID()}`
  const finals: string[] = []
  let lastPartial = ''
  let engineError: string | null = null
  const done = Promise.withResolvers<void>()
  const timer = setTimeout(() => {
    engineError ??= 'Local speech transcription timed out.'
    void stt.stopDictation(owner, { discard: true }).catch(() => undefined)
    done.resolve()
  }, LOCAL_STT_TIMEOUT_MS)
  timer.unref?.()

  const onAbort = () => {
    engineError ??= 'Local speech transcription aborted.'
    void stt.stopDictation(owner, { discard: true }).catch(() => undefined)
    done.resolve()
  }
  input.signal?.addEventListener('abort', onAbort, { once: true })

  const sink = (event: SttEvent) => {
    if (event.type === 'final' && event.text?.trim()) {
      finals.push(event.text.trim())
    } else if (event.type === 'partial' && event.text?.trim()) {
      lastPartial = event.text.trim()
    } else if (event.type === 'error') {
      engineError = event.error || 'Local speech recognition error.'
      done.resolve()
    } else if (event.type === 'stopped') {
      done.resolve()
    }
  }

  try {
    await stt.startDictation(
      modelInfo.modelId,
      sink,
      [],
      owner,
      input.languageHint ? { dictationLanguage: input.languageHint } : undefined
    )
    for (let offset = 0; offset < pcm.samples.length; offset += PCM_CHUNK_SAMPLES) {
      if (engineError || input.signal?.aborted) {
        break
      }
      const end = Math.min(offset + PCM_CHUNK_SAMPLES, pcm.samples.length)
      stt.feedAudio(pcm.samples.slice(offset, end), pcm.sampleRate, owner)
    }
    await stt.stopDictation(owner, { discard: Boolean(engineError || input.signal?.aborted) })
    await done.promise
  } catch (err) {
    await stt.stopDictation(owner, { discard: true }).catch(() => undefined)
    return {
      ok: false,
      code: 'error',
      error: err instanceof Error ? err.message : String(err)
    }
  } finally {
    clearTimeout(timer)
    input.signal?.removeEventListener('abort', onAbort)
  }

  if (engineError) {
    return { ok: false, code: 'error', error: engineError }
  }
  const text = (finals.join(' ').trim() || lastPartial).trim()
  if (!text) {
    return { ok: false, code: 'empty', error: 'Empty local transcription text.' }
  }
  return {
    ok: true,
    text,
    model: modelInfo.modelId,
    sourceLabel: `Local Speech (${modelInfo.label})`
  }
}
