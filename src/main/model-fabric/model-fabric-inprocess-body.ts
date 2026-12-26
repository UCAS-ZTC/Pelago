// Shared types, bounded abort-safe body reader & pre-start generator guard for in-process IR dispatch.
import type { BotAgent } from '../../shared/bots/bot-agent-ids'
import type {
  ModelFabricProtocol,
  ModelFabricSelectionRef
} from '../../shared/model-fabric/model-fabric-identifiers'
import {
  countBilingualChars,
  estimateBilingualTokensFromCounts
} from '../../shared/ztc-bots/pelago-model-policy-hints'
import type { PelagoRoutableTier } from '../../shared/ztc-bots/pelago-model-registry-schema'
import { redactSecretsFromText } from './model-fabric-auth-headers'
import type { CacheAffinityCoordinator } from './model-fabric-cache-affinity'
import { readBoundedResponseBuffer } from './model-fabric-gateway-http'
import type { ProxyUsageReport } from './model-fabric-gateway-proxy-handler'
import type {
  GatewayGrantTarget,
  ResolvedGrantPlan
} from './model-fabric-gateway-target-resolution'
import { hasAnyIrUsage, isJsonRecord, type ModelFabricIrUsage } from './model-fabric-ir-types'
import type { KeyCooldownTracker } from './model-fabric-key-cooldown'
import type { KeyHealthTracker } from './model-fabric-key-health'
import type { UpstreamFetchFn } from './model-fabric-pinned-fetch'
import type { ModelFabricProviderStore } from './model-fabric-provider-store'
import type { SessionThoughtSignatureStore } from './model-fabric-stream-ir-types'

export const MAX_INPROCESS_RESPONSE_BYTES = 32 * 1024 * 1024

export type GatewayInflightMeta = {
  token: string
  sessionId?: string
  botId?: string
  providerId?: string
  modelId?: string
  memberProviderIds?: ReadonlySet<string>
  explicit?: boolean
  fence?: number
}

export type ModelFabricInProcessRequestMeta = {
  sessionId: string
  agent: BotAgent
  selection: ModelFabricSelectionRef
  botId?: string
  tier?: PelagoRoutableTier
  routingSource?: string
  taskKind?: string
  routingReason?: string
  escalatedFromTier?: PelagoRoutableTier
  explicit?: boolean
  fence?: number
  signal?: AbortSignal
  /** True when an outer dual-layer `DirectStreamWatchdog` supervises idle/pause/grace-strike aborts. */
  externalWatchdog?: boolean
}

export type InProcessModelFabricDispatchDeps = {
  store: ModelFabricProviderStore
  cooldowns: KeyCooldownTracker
  health: KeyHealthTracker
  affinity: CacheAffinityCoordinator
  thoughtSignatures: SessionThoughtSignatureStore
  fetchUpstream: UpstreamFetchFn
  stallMs: number
  isClosed: () => boolean
  revokeVersion: () => number
  trackInflight: (controller: AbortController, meta: GatewayInflightMeta) => () => void
  emitUsage: (meta: ModelFabricInProcessRequestMeta, report: ProxyUsageReport) => void
}

export class ModelFabricInProcessError extends Error {
  readonly retryable: boolean
  constructor(
    message: string,
    readonly status: number,
    readonly providerId?: string,
    readonly code?: string
  ) {
    super(message)
    this.name = 'ModelFabricInProcessError'
    this.retryable = status === 429 || status >= 500
  }
}

export type OpenedInProcessResponse = {
  plan: Exclude<ResolvedGrantPlan, { kind: 'error' }>
  target: GatewayGrantTarget
  response: Response
  usedKeyId: string | null
  scopeKey: string | null
  approxInputTokens: number
  sigKey: string
  controller: AbortController
  release: () => void
  ollamaNative?: boolean
}

const HTML_DOC_PREFIX_RE =
  /^(?:\uFEFF)?\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html\b|html\b|head\b|body\b|title\b|div\b|h[1-6]\b|p\b|center\b|main\b|section\b|article\b|header\b|footer\b|form\b|table\b|pre\b|span\b|script\b|style\b|meta\b|link\b)/i

export const UPSTREAM_HTML_RESPONSE_MESSAGE =
  'upstream_html_response: Upstream returned an HTML page instead of API JSON (possible gateway error page, auth redirect, or incorrect Base URL).'

export function isHtmlContentType(contentType: string | null | undefined): boolean {
  if (typeof contentType !== 'string' || !contentType) {
    return false
  }
  const lower = contentType.toLowerCase()
  return lower.includes('text/html') || lower.includes('application/xhtml+xml')
}

export function looksLikeHtmlDocument(text: string): boolean {
  return HTML_DOC_PREFIX_RE.test(text.slice(0, 512))
}

export function parseJsonObjectResponse(
  buf: Buffer,
  protocol: ModelFabricProtocol,
  secrets: readonly string[],
  providerId: string,
  contentType?: string
): Record<string, unknown> {
  const rawText = buf.toString('utf8')
  if (isHtmlContentType(contentType) || looksLikeHtmlDocument(rawText)) {
    throw new ModelFabricInProcessError(
      UPSTREAM_HTML_RESPONSE_MESSAGE,
      502,
      providerId,
      'upstream_html_response'
    )
  }
  try {
    const raw: unknown = JSON.parse(rawText)
    const parsed = protocol === 'gemini' && Array.isArray(raw) ? raw.at(-1) : raw
    if (!isJsonRecord(parsed)) {
      throw new Error('Upstream response must be a JSON object.')
    }
    return parsed
  } catch (error) {
    const msg = error instanceof Error ? error.message : 'Invalid JSON upstream response.'
    throw new ModelFabricInProcessError(redactSecretsFromText(msg, secrets), 502, providerId)
  }
}

export async function readSafeInProcessBody(
  deps: InProcessModelFabricDispatchDeps,
  opened: OpenedInProcessResponse
): Promise<Buffer> {
  const { provider } = opened.target
  if (deps.isClosed() || opened.controller.signal.aborted) {
    await opened.response.body?.cancel().catch(() => undefined)
    throw new ModelFabricInProcessError('Model Routing Center request aborted.', 499, provider.id)
  }
  try {
    const buf = await readBoundedResponseBuffer(
      opened.response,
      MAX_INPROCESS_RESPONSE_BYTES,
      opened.controller.signal
    )
    if (deps.isClosed() || opened.controller.signal.aborted) {
      throw new ModelFabricInProcessError('Model Routing Center request aborted.', 499, provider.id)
    }
    return buf
  } catch (error) {
    if (error instanceof ModelFabricInProcessError) {
      throw error
    }
    const msg = error instanceof Error ? error.message : 'Failed reading upstream response.'
    throw new ModelFabricInProcessError(
      redactSecretsFromText(msg, opened.plan.allSecrets),
      deps.isClosed() || opened.controller.signal.aborted ? 499 : 502,
      provider.id
    )
  }
}

/** Guarantees cleanup runs even when caller aborts or calls `return`/`throw` before first `.next()`. */
export function guardUnstartedAsyncGenerator<T>(
  inner: AsyncGenerator<T>,
  signal: AbortSignal,
  disposeUnstarted: () => void
): { events: AsyncGenerator<T>; clearPreStartAbort: () => void } {
  let started = false
  const onPreStartAbort = () => {
    if (!started) {
      disposeUnstarted()
    }
  }
  const clearPreStartAbort = () => signal.removeEventListener('abort', onPreStartAbort)
  signal.addEventListener('abort', onPreStartAbort, { once: true })
  const events: AsyncGenerator<T> = {
    [Symbol.asyncIterator]() {
      return this
    },
    async [Symbol.asyncDispose]() {
      await this.return(undefined)
    },
    next(...args) {
      if (!started) {
        started = true
        clearPreStartAbort()
      }
      return inner.next(...args)
    },
    return(value) {
      if (!started) {
        disposeUnstarted()
      }
      return inner.return(value)
    },
    throw(err) {
      if (!started) {
        disposeUnstarted()
      }
      return inner.throw(err)
    }
  }
  return { events, clearPreStartAbort }
}

/** O(1) bilingual output accumulator that synthesizes honest estimated usage on mid-stream abort/stall. */
export function createStreamUsageFallbackTracker(approxInputTokens: number) {
  let cjkChars = 0
  let otherChars = 0
  let sawAnyEvent = false
  return {
    observeDelta(delta: string | undefined) {
      sawAnyEvent = true
      if (!delta) {
        return
      }
      const { cjk, other } = countBilingualChars(delta)
      cjkChars += cjk
      otherChars += other
    },
    markEventSeen() {
      sawAnyEvent = true
    },
    settle(accUsage: ModelFabricIrUsage): { usage: ModelFabricIrUsage; estimated: boolean } | null {
      const fallbackOut = estimateBilingualTokensFromCounts(cjkChars, otherChars)
      if (hasAnyIrUsage(accUsage)) {
        if (accUsage.outputTokens > 0 || fallbackOut === 0) {
          return { usage: { ...accUsage }, estimated: false }
        }
        return { usage: { ...accUsage, outputTokens: fallbackOut }, estimated: true }
      }
      const safeInput = Number.isFinite(approxInputTokens) && approxInputTokens > 0
        ? Math.round(approxInputTokens)
        : 0
      if (fallbackOut > 0 || (sawAnyEvent && safeInput > 0)) {
        return {
          usage: {
            inputTokens: safeInput,
            outputTokens: fallbackOut,
            cacheReadTokens: 0,
            cacheCreationTokens: 0
          },
          estimated: true
        }
      }
      return null
    }
  }
}
