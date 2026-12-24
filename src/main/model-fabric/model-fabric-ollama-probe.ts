// Best-effort capability & context-window extraction for `/v1/models` and Ollama `/api/show`.
import type {
  ModelFabricModelEntry,
  ModelFabricProvider
} from '../../shared/model-fabric/model-fabric-schemas'
import type { ActiveKeySecret } from './model-fabric-provider-store'
import type { UpstreamFetchFn } from './model-fabric-pinned-fetch'
import { KeyCooldownTracker } from './model-fabric-key-cooldown'
import { isJsonRecord } from './model-fabric-ir-types'
import { dispatchWithKeyFailover, readBoundedResponseText } from './model-fabric-upstream-dispatch'

const MIN_CONTEXT_WINDOW = 512
const MAX_CONTEXT_WINDOW = 10_000_000
const MAX_OLLAMA_SHOW_MODELS = 25
const OLLAMA_SHOW_CONCURRENCY = 4
const OLLAMA_SHOW_PER_MODEL_TIMEOUT_MS = 2_500
const OLLAMA_SHOW_TOTAL_TIMEOUT_MS = 5_000
const MAX_OLLAMA_SHOW_CONSECUTIVE_ERRORS = 2
const MAX_UNCONFIGURED_OLLAMA_CONTEXT_WINDOW = 32_768
const MAX_OLLAMA_SHOW_BODY_BYTES = 512 * 1024
const MODELFILE_NUM_CTX_RE = /^\s*(?:PARAMETER\s+)?num_ctx\s+(\d+)\b/im

function clampContextWindow(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const rounded = Math.floor(raw)
    return rounded >= MIN_CONTEXT_WINDOW && rounded <= MAX_CONTEXT_WINDOW ? rounded : undefined
  }
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
    const parsed = Number.parseInt(raw.trim(), 10)
    return parsed >= MIN_CONTEXT_WINDOW && parsed <= MAX_CONTEXT_WINDOW ? parsed : undefined
  }
  return undefined
}

/**
 * Returns true only for positive Ollama endpoint signals (port 11434 or `/ollama` path),
 * avoiding false positives on LM Studio, vLLM, SGLang, or llama-server sharing the `ollama` preset.
 */
export function isLikelyOllamaEndpoint(
  provider: Pick<ModelFabricProvider, 'presetId' | 'baseUrl'>
): boolean {
  try {
    const parsed = new URL(provider.baseUrl)
    if (parsed.port === '11434') {
      return true
    }
    if (/\/ollama(?:\/|$)/i.test(parsed.pathname)) {
      return true
    }
    if (
      provider.presetId === 'ollama' &&
      parsed.port !== '1234' &&
      parsed.port !== '8000' &&
      parsed.port !== '8080'
    ) {
      return true
    }
    return false
  } catch {
    return false
  }
}

/** Extracts a valid `contextWindow` from OpenAI/OpenRouter/vLLM/LM Studio/llama.cpp/Gemini model payloads. */
export function extractContextWindowFromModelRecord(
  item: Record<string, unknown>
): number | undefined {
  const meta = isJsonRecord(item.meta) ? item.meta : null
  const candidates = [
    item.loaded_context_length,
    item.context_window,
    item.contextWindow,
    item.context_length,
    item.contextLength,
    item.max_model_len,
    item.max_context_length,
    item.inputTokenLimit,
    item.input_token_limit,
    meta?.n_ctx_train,
    meta?.context_length
  ]
  for (const val of candidates) {
    const clamped = clampContextWindow(val)
    if (clamped !== undefined) {
      return clamped
    }
  }
  return undefined
}

/** Extracts explicit tool-calling support metadata when exposed by a provider model listing. */
export function extractSupportsToolsFromModelRecord(
  item: Record<string, unknown>
): boolean | undefined {
  if (typeof item.supports_tools === 'boolean') {
    return item.supports_tools
  }
  if (typeof item.supportsTools === 'boolean') {
    return item.supportsTools
  }
  if (Array.isArray(item.capabilities)) {
    const caps = item.capabilities.filter((c): c is string => typeof c === 'string')
    if (caps.length > 0) {
      return caps.some((c) => c.trim().toLowerCase() === 'tools')
    }
  } else if (isJsonRecord(item.capabilities) && typeof item.capabilities.tools === 'boolean') {
    return item.capabilities.tools
  }
  if (Array.isArray(item.supported_parameters)) {
    const params = item.supported_parameters.filter((c): c is string => typeof c === 'string')
    if (params.length > 0) {
      return params.some((p) => p.trim().toLowerCase() === 'tools')
    }
  }
  return undefined
}

/** Derives Ollama's native `POST /api/show` URL from a normalized provider base URL (e.g. `.../v1`). */
export function deriveOllamaShowUrl(normalizedBaseUrl: string): string | null {
  try {
    const parsed = new URL(normalizedBaseUrl)
    const cleanPath = parsed.pathname.replace(/\/+$/, '').replace(/\/(?:api\/)?v1$/i, '')
    parsed.pathname = `${cleanPath}/api/show`
    parsed.search = ''
    parsed.hash = ''
    return parsed.toString()
  } catch {
    return null
  }
}

/** Parses Ollama `/api/show` response JSON for real context window, tool support, and vision. */
export function parseOllamaShowMetadata(body: unknown): {
  contextWindow?: number
  supportsTools?: boolean
  hasVision?: boolean
} {
  if (!isJsonRecord(body)) {
    return {}
  }
  let modelInfoCtx: number | undefined
  if (isJsonRecord(body.model_info)) {
    for (const [key, val] of Object.entries(body.model_info)) {
      if (key.endsWith('.context_length') || key === 'context_length') {
        const clamped = clampContextWindow(val)
        if (clamped !== undefined) {
          modelInfoCtx = clamped
          break
        }
      }
    }
  }
  let modelfileNumCtx: number | undefined
  for (const field of [body.parameters, body.modelfile]) {
    if (typeof field === 'string') {
      const m = MODELFILE_NUM_CTX_RE.exec(field)
      if (m?.[1]) {
        const clamped = clampContextWindow(m[1])
        if (clamped !== undefined) {
          modelfileNumCtx = clamped
          break
        }
      }
    }
  }
  // Prefer explicit Modelfile/parameter `num_ctx` when configured; otherwise cap architecture-max
  // `context_length` conservatively to 32K so unconfigured Ollama servers still enable compact tools.
  const contextWindow =
    modelfileNumCtx ??
    (modelInfoCtx !== undefined
      ? Math.min(modelInfoCtx, MAX_UNCONFIGURED_OLLAMA_CONTEXT_WINDOW)
      : undefined)
  let supportsTools: boolean | undefined
  let hasVision: boolean | undefined
  if (Array.isArray(body.capabilities)) {
    const caps = new Set(
      body.capabilities
        .filter((c): c is string => typeof c === 'string')
        .map((c) => c.trim().toLowerCase())
    )
    if (caps.size > 0) {
      supportsTools = caps.has('tools')
      if (caps.has('vision')) {
        hasVision = true
      }
    }
  }
  return {
    ...(contextWindow !== undefined ? { contextWindow } : {}),
    ...(supportsTools !== undefined ? { supportsTools } : {}),
    ...(hasVision ? { hasVision: true } : {})
  }
}

/** Best-effort enrichment of discovered Ollama models via native `POST /api/show`. Never throws. */
export async function enrichDiscoveredOllamaModels(params: {
  provider: ModelFabricProvider
  normalizedBaseUrl: string
  keys: readonly ActiveKeySecret[]
  models: ModelFabricModelEntry[]
  fetchUpstream: UpstreamFetchFn
  signal: AbortSignal
}): Promise<void> {
  if (!isLikelyOllamaEndpoint(params.provider) || params.models.length === 0) {
    return
  }
  const showUrl = deriveOllamaShowUrl(params.normalizedBaseUrl)
  if (!showUrl) {
    return
  }
  const targets = params.models.slice(0, MAX_OLLAMA_SHOW_MODELS)
  const totalSignal = AbortSignal.any([
    params.signal,
    AbortSignal.timeout(OLLAMA_SHOW_TOTAL_TIMEOUT_MS)
  ])
  const probeKeys = params.keys.slice(0, 1)
  const cooldowns = new KeyCooldownTracker()
  let cursor = 0
  let consecutiveErrors = 0
  let abortUnsupported = false

  const worker = async (): Promise<void> => {
    while (cursor < targets.length && !abortUnsupported && !totalSignal.aborted) {
      const entry = targets[cursor++]!
      if (entry.isRouteGroup) {
        continue
      }
      const perCallSignal = AbortSignal.any([
        totalSignal,
        AbortSignal.timeout(OLLAMA_SHOW_PER_MODEL_TIMEOUT_MS)
      ])
      try {
        const res = await dispatchWithKeyFailover({
          provider: { ...params.provider, baseUrl: params.normalizedBaseUrl },
          keys: probeKeys,
          url: showUrl,
          method: 'POST',
          extraHeaders: { 'content-type': 'application/json', accept: 'application/json' },
          body: Buffer.from(JSON.stringify({ model: entry.id }), 'utf8'),
          signal: perCallSignal,
          cooldowns,
          fetchUpstream: params.fetchUpstream
        })
        if (res.response.status === 404 || res.response.status === 405 || res.response.status === 501) {
          await res.response.body?.cancel().catch(() => undefined)
          abortUnsupported = true
          return
        }
        if (!res.response.ok) {
          await res.response.body?.cancel().catch(() => undefined)
          consecutiveErrors += 1
          if (consecutiveErrors >= MAX_OLLAMA_SHOW_CONSECUTIVE_ERRORS) {
            abortUnsupported = true
            return
          }
          continue
        }
        consecutiveErrors = 0
        const raw = await readBoundedResponseText(res.response, MAX_OLLAMA_SHOW_BODY_BYTES)
        const meta = parseOllamaShowMetadata(JSON.parse(raw))
        if (meta.contextWindow !== undefined && entry.contextWindow === undefined) {
          entry.contextWindow = meta.contextWindow
        }
        if (meta.supportsTools !== undefined && entry.supportsTools === undefined) {
          entry.supportsTools = meta.supportsTools
        }
        if (meta.hasVision && !entry.specialties?.includes('vision')) {
          entry.specialties = [...(entry.specialties ?? []), 'vision']
        }
      } catch {
        consecutiveErrors += 1
        if (consecutiveErrors >= MAX_OLLAMA_SHOW_CONSECUTIVE_ERRORS) {
          abortUnsupported = true
          return
        }
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(OLLAMA_SHOW_CONCURRENCY, targets.length) }, () => worker())
  )
}
