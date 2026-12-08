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
    const isRouteGroup = rawId.startsWith('group/') || item.owned_by === 'magpie-group'
    out.push({
      id: rawId,
      ...(displayName ? { displayName } : {}),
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

/** Merges discovered models with user edits, reserving capacity so manual models are never dropped at cap. */
export function mergeDiscoveredModels(
  existing: readonly ModelFabricModelEntry[],
  discovered: readonly ModelFabricModelEntry[]
): ModelFabricModelEntry[] {
  const byFolded = new Map(existing.map((entry) => [entry.id.trim().toLowerCase(), entry]))
  const discoveredFolded = new Set<string>()
  const uniqueDiscovered: ModelFabricModelEntry[] = []

  for (const item of discovered) {
    const folded = item.id.trim().toLowerCase()
    if (!folded || discoveredFolded.has(folded)) {
      continue
    }
    discoveredFolded.add(folded)
    uniqueDiscovered.push(item)
  }

  const manualOnly = existing.filter(
    (entry) => entry.discovered !== true && !discoveredFolded.has(entry.id.trim().toLowerCase())
  )
  const discoveredBudget = Math.max(0, MAX_DISCOVERED_MODELS - manualOnly.length)
  const merged: ModelFabricModelEntry[] = []

  for (const item of uniqueDiscovered.slice(0, discoveredBudget)) {
    const prior = byFolded.get(item.id.trim().toLowerCase())
    merged.push(
      prior
        ? {
            ...prior,
            id: item.id,
            discovered: true,
            ...(!prior.displayName && item.displayName ? { displayName: item.displayName } : {}),
            ...(item.isRouteGroup ? { isRouteGroup: true } : {})
          }
        : item
    )
  }
  for (const entry of manualOnly.slice(0, MAX_DISCOVERED_MODELS - merged.length)) {
    merged.push(entry)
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
