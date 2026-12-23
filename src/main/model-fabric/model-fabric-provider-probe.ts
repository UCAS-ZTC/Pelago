// Read-only provider connectivity probe and `/v1/models` discovery (incl. local Magpie `group/*`).
import type {
  ModelFabricLearnedAuthMode,
  ModelFabricModelEntry,
  ModelFabricProbeResult,
  ModelFabricProvider
} from '../../shared/model-fabric/model-fabric-schemas'
import {
  joinProviderEndpoint,
  normalizeProviderBaseUrl
} from '../../shared/model-fabric/model-fabric-url-normalization'
import { redactSecretsFromText } from './model-fabric-auth-headers'
import { isJsonRecord } from './model-fabric-ir-types'
import { KeyCooldownTracker } from './model-fabric-key-cooldown'
import {
  enrichDiscoveredOllamaModels,
  extractContextWindowFromModelRecord,
  extractSupportsToolsFromModelRecord
} from './model-fabric-ollama-probe'
import { createGuardedUpstreamFetch, type UpstreamFetchFn } from './model-fabric-pinned-fetch'
import type { ActiveKeySecret, ModelFabricProviderStore } from './model-fabric-provider-store'
import { dispatchWithKeyFailover, readBoundedResponseText } from './model-fabric-upstream-dispatch'

const PROBE_TIMEOUT_MS = 15_000
const MAX_DISCOVERED_MODELS = 500
const MAX_PROBE_BODY_BYTES = 4 * 1024 * 1024
const MAX_GEMINI_PAGES = 10
const INVALID_MODEL_ID_RE = /[\p{Cc}\s]/u
const CONTROL_CHARS_RE = /\p{Cc}/gu

function sliceCodePoints(input: string, maxLen: number): string {
  const points = [...input]
  return points.length <= maxLen ? input : points.slice(0, maxLen).join('')
}

function sanitizeDisplayText(raw: unknown, maxLen: number): string | undefined {
  if (typeof raw !== 'string') {
    return undefined
  }
  const clean = raw.replace(CONTROL_CHARS_RE, ' ').trim()
  return clean ? sliceCodePoints(clean, maxLen).trim() || undefined : undefined
}

function parseDiscoveredPage(
  body: unknown,
  protocol: ModelFabricProvider['protocol'],
  seen: Set<string>,
  out: ModelFabricModelEntry[]
): string | null {
  if (!isJsonRecord(body)) {
    return null
  }
  const rawList = Array.isArray(body.data)
    ? body.data
    : Array.isArray(body.models)
      ? body.models
      : []

  for (const item of rawList) {
    if (!isJsonRecord(item)) {
      continue
    }
    const candidate =
      typeof item.id === 'string'
        ? item.id.trim()
        : protocol === 'gemini' && typeof item.name === 'string'
          ? item.name.trim()
          : ''
    const rawId = protocol === 'gemini' ? candidate.replace(/^models\//i, '') : candidate
    if (!rawId || rawId.length > 256 || INVALID_MODEL_ID_RE.test(rawId)) {
      continue
    }
    const folded = rawId.toLowerCase()
    if (seen.has(folded)) {
      continue
    }
    seen.add(folded)
    const displayName =
      sanitizeDisplayText(item.display_name, 80) ?? sanitizeDisplayText(item.displayName, 80)
    const contextWindow = extractContextWindowFromModelRecord(item)
    const supportsTools = extractSupportsToolsFromModelRecord(item)
    const isRouteGroup = rawId.startsWith('group/') || item.owned_by === 'magpie-group'
    out.push({
      id: rawId,
      ...(displayName ? { displayName } : {}),
      ...(contextWindow !== undefined ? { contextWindow } : {}),
      ...(supportsTools !== undefined ? { supportsTools } : {}),
      discovered: true,
      ...(isRouteGroup ? { isRouteGroup: true } : {}),
      enabled: true
    })
    if (out.length >= MAX_DISCOVERED_MODELS) {
      return null
    }
  }
  return protocol === 'gemini' &&
    typeof body.nextPageToken === 'string' &&
    body.nextPageToken.trim()
    ? body.nextPageToken.trim()
    : null
}

/**
 * Merges discovered models without hijacking existing order or selection.
 * Preserves all existing models and settings in order; appends new models with `enabled: false`
 * whenever at least one existing model is already enabled (`enabled: true` only when 0 are enabled).
 */
export function mergeDiscoveredModels(
  existing: readonly ModelFabricModelEntry[],
  discovered: readonly ModelFabricModelEntry[]
): ModelFabricModelEntry[] {
  const discoveredByFolded = new Map<string, ModelFabricModelEntry>()
  const uniqueDiscovered: ModelFabricModelEntry[] = []

  for (const item of discovered) {
    const folded = item.id.trim().toLowerCase()
    if (!folded || discoveredByFolded.has(folded)) {
      continue
    }
    discoveredByFolded.set(folded, item)
    uniqueDiscovered.push(item)
  }

  const hasExistingEnabled = existing.some((entry) => entry.enabled !== false)
  const seenFolded = new Set<string>()
  const merged: ModelFabricModelEntry[] = []

  for (const entry of existing) {
    if (merged.length >= MAX_DISCOVERED_MODELS) {
      break
    }
    const folded = entry.id.trim().toLowerCase()
    if (!folded || seenFolded.has(folded)) {
      continue
    }
    seenFolded.add(folded)
    const hit = discoveredByFolded.get(folded)
    merged.push(
      hit
        ? {
            ...entry,
            ...(!entry.displayName && hit.displayName ? { displayName: hit.displayName } : {}),
            ...(entry.contextWindow === undefined && hit.contextWindow !== undefined
              ? { contextWindow: hit.contextWindow }
              : {}),
            ...(entry.supportsTools === undefined && hit.supportsTools !== undefined
              ? { supportsTools: hit.supportsTools }
              : {}),
            ...(hit.specialties?.includes('vision') && !entry.specialties?.includes('vision')
              ? { specialties: [...(entry.specialties ?? []), 'vision'] }
              : {}),
            ...(hit.isRouteGroup ? { isRouteGroup: true } : {})
          }
        : entry
    )
  }

  const defaultNewEnabled = !hasExistingEnabled
  for (const item of uniqueDiscovered) {
    if (merged.length >= MAX_DISCOVERED_MODELS) {
      break
    }
    const folded = item.id.trim().toLowerCase()
    if (seenFolded.has(folded)) {
      continue
    }
    seenFolded.add(folded)
    merged.push({
      ...item,
      discovered: true,
      enabled: defaultNewEnabled
    })
  }
  return merged
}

/** Tests connectivity to a provider and discovers `/v1/models` (tags local Magpie `group/*`). */
export async function probeModelFabricProvider(params: {
  provider: ModelFabricProvider
  keys: readonly ActiveKeySecret[]
  store?: ModelFabricProviderStore
  fetchUpstream?: UpstreamFetchFn
  timeoutMs?: number
}): Promise<ModelFabricProbeResult> {
  const start = Date.now()
  const rawSecrets = params.keys.map((k) => k.secret)
  const normalized = normalizeProviderBaseUrl(params.provider.baseUrl, params.provider.protocol)
  if (!normalized.ok) {
    return {
      ok: false,
      normalizedBaseUrl: params.provider.baseUrl,
      latencyMs: Date.now() - start,
      discoveredModels: [],
      error: normalized.reason
    }
  }
  if (params.provider.authHeaderMode !== 'none' && params.keys.length === 0) {
    return {
      ok: false,
      normalizedBaseUrl: normalized.normalized,
      latencyMs: Date.now() - start,
      discoveredModels: [],
      error: 'No active API keys configured for this provider.'
    }
  }

  const baseModelsUrl = joinProviderEndpoint(
    normalized.normalized,
    params.provider.protocol === 'gemini' ? 'gemini-models' : 'models'
  )
  const signal = AbortSignal.timeout(params.timeoutMs ?? PROBE_TIMEOUT_MS)
  const fetchUpstream = params.fetchUpstream ?? createGuardedUpstreamFetch()
  const cooldowns = new KeyCooldownTracker()
  const seen = new Set<string>()
  const discoveredModels: ModelFabricModelEntry[] = []
  let learnedAuthHeader: ModelFabricLearnedAuthMode | undefined
  let lastStatus = 200
  let pageToken: string | null = null
  const maxPages = params.provider.protocol === 'gemini' ? MAX_GEMINI_PAGES : 1

  try {
    for (let page = 0; page < maxPages; page += 1) {
      const pageUrl = new URL(baseModelsUrl)
      if (params.provider.protocol === 'gemini') {
        pageUrl.searchParams.set('pageSize', '200')
        if (pageToken) {
          pageUrl.searchParams.set('pageToken', pageToken)
        }
      }
      const result = await dispatchWithKeyFailover({
        provider: {
          ...params.provider,
          baseUrl: normalized.normalized,
          ...(learnedAuthHeader ? { learnedAuthHeader } : {})
        },
        keys: params.keys,
        url: pageUrl.toString(),
        method: 'GET',
        extraHeaders: { accept: 'application/json' },
        signal,
        cooldowns,
        fetchUpstream,
        onLearnedAuthHeader: async (mode) => {
          await params.store?.recordLearnedAuthHeader(params.provider.id, mode, {
            baseUrl: normalized.normalized,
            protocol: params.provider.protocol
          })
        }
      })
      if (result.learnedAuthHeader) {
        learnedAuthHeader = result.learnedAuthHeader
      }
      lastStatus = result.response.status
      const rawText = await readBoundedResponseText(result.response, MAX_PROBE_BODY_BYTES)
      if (!result.response.ok) {
        const snippet = sliceCodePoints(rawText.replace(CONTROL_CHARS_RE, ' ').trim(), 240)
        return {
          ok: false,
          normalizedBaseUrl: normalized.normalized,
          statusCode: lastStatus,
          latencyMs: Date.now() - start,
          discoveredModels: [],
          learnedAuthHeader,
          error: redactSecretsFromText(
            `HTTP ${lastStatus}: ${snippet || result.response.statusText}`,
            rawSecrets
          )
        }
      }
      let parsed: unknown = null
      try {
        parsed = JSON.parse(rawText)
      } catch {
        return {
          ok: false,
          normalizedBaseUrl: normalized.normalized,
          statusCode: lastStatus,
          latencyMs: Date.now() - start,
          discoveredModels: [],
          error: 'Endpoint returned HTTP 200 but body was not valid JSON.'
        }
      }
      pageToken = parseDiscoveredPage(parsed, params.provider.protocol, seen, discoveredModels)
      if (!pageToken || discoveredModels.length >= MAX_DISCOVERED_MODELS) {
        break
      }
    }
    await enrichDiscoveredOllamaModels({
      provider: {
        ...params.provider,
        ...(learnedAuthHeader ? { learnedAuthHeader } : {})
      },
      normalizedBaseUrl: normalized.normalized,
      keys: params.keys,
      models: discoveredModels,
      fetchUpstream,
      signal
    })
    return {
      ok: true,
      normalizedBaseUrl: normalized.normalized,
      statusCode: lastStatus,
      latencyMs: Date.now() - start,
      discoveredModels,
      learnedAuthHeader
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Probe request failed.'
    return {
      ok: false,
      normalizedBaseUrl: normalized.normalized,
      latencyMs: Date.now() - start,
      discoveredModels: [],
      error: redactSecretsFromText(msg, rawSecrets)
    }
  }
}
