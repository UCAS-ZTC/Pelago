// Target IR budget clamping, abort linking, plan ordering, and HTTP error reading helpers for in-process upstream dispatch.
import { defaultDirectContextWindowTokens } from '../pelago-direct/pelago-direct-context-usage'
import { redactSecretsFromText } from './model-fabric-auth-headers'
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
