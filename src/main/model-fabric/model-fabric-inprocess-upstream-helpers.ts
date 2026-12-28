// Target IR budget clamping, abort linking, plan ordering, and HTTP error reading helpers for in-process upstream dispatch.
import { defaultDirectContextWindowTokens } from '../pelago-direct/pelago-direct-context-usage'
import { redactSecretsFromText } from './model-fabric-auth-headers'
import { ModelFabricAddressBlockedError } from './model-fabric-address-guard'
import { estimateApproxInputTokens } from './model-fabric-cache-signal'
import { extractUpstreamErrorMessage } from './model-fabric-gateway-errors'
import { readBoundedResponseBuffer } from './model-fabric-gateway-http'
import type {
  GatewayGrantTarget,
  ResolvedGrantPlan
} from './model-fabric-gateway-target-resolution'
import {
  MAX_INPROCESS_RESPONSE_BYTES,
  ModelFabricInProcessError,
  type InProcessModelFabricDispatchDeps
} from './model-fabric-inprocess-body'
import { effortToThinkingBudget } from './model-fabric-ir-normalization'
import type { ModelFabricIrRequest } from './model-fabric-ir-types'
import { isLikelyOllamaEndpoint } from './model-fabric-ollama-probe'
import { orderRouteGroupTargetsWithPace } from './model-fabric-route-group-order'
import { isLocalModelFabricProvider } from './model-fabric-usage-costing'

export function linkAbortController(callerSignal?: AbortSignal) {
  const controller = new AbortController()
  const abort = () => controller.abort(callerSignal?.reason ?? new Error('Request aborted.'))
  if (!callerSignal) {
    return { controller, unlink: () => undefined }
  }
  if (callerSignal.aborted) {
    abort()
    return { controller, unlink: () => undefined }
  }
  callerSignal.addEventListener('abort', abort, { once: true })
  return { controller, unlink: () => callerSignal.removeEventListener('abort', abort) }
}

export async function orderPlanTargets(
  deps: InProcessModelFabricDispatchDeps,
  plan: Exclude<ResolvedGrantPlan, { kind: 'error' }>,
  scopeKey: string | null,
  approxInputTokens: number,
  signal: AbortSignal
) {
  if (plan.kind === 'single') {
    return {
      ordered: [{ ...plan.target, primaryKeyId: null }],
      sticky: deps.affinity.lookup(scopeKey),
      waitedForPace: false
    }
  }
  return orderRouteGroupTargetsWithPace({
    group: plan.group,
    targets: plan.targets,
    scopeKey,
    affinity: deps.affinity,
    cooldowns: deps.cooldowns,
    health: deps.health,
    approxInputTokens,
    signal,
    onPaceAbort: () => new ModelFabricInProcessError('Request aborted during pace backoff.', 499)
  })
}

export function estimateInProcessIrApproxInputTokens(ir: ModelFabricIrRequest): number {
  const irEstimateBytes = Buffer.byteLength(
    JSON.stringify(ir, (key, value: unknown) =>
      key === 'data' && typeof value === 'string' && value.length > 4096
        ? `[binary:${Math.min(4096, Math.ceil(value.length / 256))}]`
        : value
    ),
    'utf8'
  )
  return estimateApproxInputTokens(irEstimateBytes)
}

export function buildEffectiveInProcessTargetIr(args: {
  provider: GatewayGrantTarget['provider']
  modelId: string
  ir: ModelFabricIrRequest
  stream: boolean
  approxInputTokens: number
}) {
  const { provider, modelId, ir, stream, approxInputTokens } = args
  const localProvider = isLocalModelFabricProvider(provider)
  const ollamaEndpoint = isLikelyOllamaEndpoint(provider)
  const lowerModelId = modelId.trim().toLowerCase()
  const modelEntry = provider.models.find((m) => m.id.trim().toLowerCase() === lowerModelId)
  const targetContextWindowTokens =
    modelEntry?.contextWindow ??
    defaultDirectContextWindowTokens(modelId, { isLocalProvider: localProvider })
  const ollamaNumCtx =
    ollamaEndpoint && provider.protocol === 'openai-chat'
      ? Math.min(
          Math.max(
            4_096,
            ir.ollamaNumCtx ??
              modelEntry?.contextWindow ??
              Math.min(targetContextWindowTokens, 32_768)
          ),
          131_072
        )
      : undefined
  // Clamp maxTokens cleanly to remaining window headroom across ALL 4 dialects using actual effective window (ollamaNumCtx when present).
  const effectiveWindowTokens = ollamaNumCtx ?? targetContextWindowTokens
  const remainingOutputHeadroom = Math.max(
    256,
    effectiveWindowTokens - approxInputTokens - Math.min(512, Math.floor(effectiveWindowTokens * 0.05))
  )
  let clampedMaxTokens: number | undefined
  if (ir.maxTokens !== undefined && ir.maxTokens > 0) {
    clampedMaxTokens = Math.min(Math.floor(ir.maxTokens), remainingOutputHeadroom)
  } else if (provider.protocol === 'anthropic-messages') {
    const desiredThinking = ir.thinkingBudgetTokens ?? effortToThinkingBudget(ir.reasoningEffort)
    const anthropicDefault =
      desiredThinking !== undefined ? Math.max(8_192, desiredThinking + 4_096) : 8_192
    clampedMaxTokens = Math.min(anthropicDefault, remainingOutputHeadroom)
  } else if (effectiveWindowTokens <= 32_768) {
    clampedMaxTokens = Math.min(8_192, remainingOutputHeadroom)
  }
  const effectiveIr = {
    ...ir,
    model: modelId,
    stream,
    targetContextWindowTokens: effectiveWindowTokens,
    ...(clampedMaxTokens !== undefined ? { maxTokens: clampedMaxTokens } : {}),
    ...(ollamaNumCtx !== undefined ? { ollamaNumCtx } : { ollamaNumCtx: undefined })
  }
  return { effectiveIr, localProvider, ollamaEndpoint, ollamaNumCtx }
}

export async function throwInProcessUpstreamHttpError(args: {
  deps: InProcessModelFabricDispatchDeps
  controller: AbortController
  response: Response
  status: number
  providerId: string
  allSecrets: readonly string[]
}): Promise<never> {
  const { deps, controller, response, status, providerId, allSecrets } = args
  let redacted = ''
  try {
    const buf = await readBoundedResponseBuffer(
      response,
      MAX_INPROCESS_RESPONSE_BYTES,
      controller.signal
    )
    redacted = redactSecretsFromText(buf.toString('utf8'), allSecrets)
  } catch (readErr) {
    const rMsg = readErr instanceof Error ? readErr.message : `Upstream error (${status}).`
    throw new ModelFabricInProcessError(
      redactSecretsFromText(rMsg, allSecrets),
      deps.isClosed() || controller.signal.aborted ? 499 : status,
      providerId
    )
  }
  throw new ModelFabricInProcessError(
    extractUpstreamErrorMessage(redacted, status),
    status,
    providerId
  )
}

const TIMEOUT_ERROR_CODES: ReadonlySet<string> = new Set([
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'ERR_TIMEOUT'
])

const NETWORK_ERROR_CODES: ReadonlySet<string> = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ENOTFOUND',
  'ESERVFAIL',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTDOWN',
  'EPIPE',
  'ENOTCONN',
  'ESHUTDOWN',
  'EPROTO',
  'UND_ERR_SOCKET',
  'UND_ERR_CONNECT',
  'UND_ERR_CLOSED'
])

const NO_ACTIVE_KEYS_RE = /\bno active api keys\b/i
const TIMEOUT_MESSAGE_RE = /\b(?:timed?\s*out|etimedout|und_err_(?:connect|headers|body)_timeout)\b/i
const DNS_EMPTY_RE = /^DNS returned no addresses\b/i
const LOCAL_BLOCK_MESSAGE_RE = /^(?:Upstream redirect \(\d+\) blocked|Unsupported proxy protocol)\b/i
const NETWORK_MESSAGE_RE =
  /\b(?:econnrefused|econnreset|econnaborted|enotfound|eai_again|eai_noname|eai_fail|eai_nodata|eservfail|ehostunreach|enetunreach|enetdown|ehostdown|epipe|getaddrinfo|socket hang up|fetch failed|other side closed|connection refused|connection reset|network is unreachable|host is unreachable|proxy connect\b)/i

type ErrorChainNode = { err: unknown; name: string; code: string; message: string }

function collectErrorChainNodes(root: unknown): ErrorChainNode[] {
  const nodes: ErrorChainNode[] = []
  const queue: { value: unknown; depth: number }[] = [{ value: root, depth: 0 }]
  const seen = new Set<unknown>()
  while (queue.length > 0) {
    const { value, depth } = queue.shift()!
    if (value === null || value === undefined || depth > 4 || seen.has(value)) {
      continue
    }
    seen.add(value)
    const rec =
      typeof value === 'object'
        ? (value as {
            name?: unknown
            code?: unknown
            message?: unknown
            cause?: unknown
            errors?: unknown
          })
        : null
    nodes.push({
      err: value,
      name: typeof rec?.name === 'string' ? rec.name.trim() : '',
      code: typeof rec?.code === 'string' ? rec.code.trim() : '',
      message:
        typeof rec?.message === 'string'
          ? rec.message.trim()
          : typeof value === 'string'
            ? value.trim()
            : ''
    })
    if (rec?.cause !== undefined) {
      queue.push({ value: rec.cause, depth: depth + 1 })
    }
    if (Array.isArray(rec?.errors)) {
      for (const inner of rec.errors.slice(0, 4)) {
        queue.push({ value: inner, depth: depth + 1 })
      }
    }
  }
  return nodes
}

/** Classifies a locally caught dispatch failure so callers can distinguish network drops from missing keys, timeouts, and real upstream HTTP 502s. */
export function classifyInProcessDispatchErrorCode(error: unknown): string {
  const nodes = collectErrorChainNodes(error)
  if (nodes.some((n) => n.code === 'no_active_keys' || NO_ACTIVE_KEYS_RE.test(n.message))) {
    return 'no_active_keys'
  }
  if (
    nodes.some(
      (n) =>
        n.name === 'TimeoutError' ||
        TIMEOUT_ERROR_CODES.has(n.code) ||
        TIMEOUT_MESSAGE_RE.test(n.message)
    )
  ) {
    return 'upstream_timeout'
  }
  if (
    nodes.some(
      (n) =>
        (n.err instanceof ModelFabricAddressBlockedError && !DNS_EMPTY_RE.test(n.message)) ||
        LOCAL_BLOCK_MESSAGE_RE.test(n.message)
    )
  ) {
    return 'upstream_address_blocked'
  }
  if (
    nodes.some(
      (n) =>
        NETWORK_ERROR_CODES.has(n.code) ||
        n.code.startsWith('EAI_') ||
        n.code.startsWith('ERR_TLS_') ||
        n.code.startsWith('ERR_SSL_') ||
        DNS_EMPTY_RE.test(n.message) ||
        NETWORK_MESSAGE_RE.test(n.message)
    )
  ) {
    return 'upstream_network_error'
  }
  return 'upstream_dispatch_error'
}
