// Upstream target resolution, Pace backoff, key failover & TOCTOU-safe revocation for in-process IR.
import { randomUUID } from 'node:crypto'
import { redactSecretsFromText } from './model-fabric-auth-headers'
import { buildCacheAffinityScopeKey } from './model-fabric-cache-affinity'
import { computePromptPrefixHash, estimateApproxInputTokens } from './model-fabric-cache-signal'
import { extractUpstreamErrorMessage } from './model-fabric-gateway-errors'
import { readBoundedResponseBuffer } from './model-fabric-gateway-http'
import {
  resolveGatewayGrantPlan,
  type ResolvedGrantPlan
} from './model-fabric-gateway-target-resolution'
import {
  MAX_INPROCESS_RESPONSE_BYTES,
  ModelFabricInProcessError,
  type GatewayInflightMeta,
  type InProcessModelFabricDispatchDeps,
  type ModelFabricInProcessRequestMeta,
  type OpenedInProcessResponse
} from './model-fabric-inprocess-body'
import { CrossProtocolUnsupportedError, type ModelFabricIrRequest } from './model-fabric-ir-types'
import { effortToThinkingBudget } from './model-fabric-ir-normalization'
import { isFailoverStatusCode } from './model-fabric-key-cooldown'
import { isLikelyOllamaEndpoint } from './model-fabric-ollama-probe'
import { tryDispatchOllamaNativeChat } from './model-fabric-ollama-native-dispatch'
import {
  encodeIrForProtocol,
  resolveCrossProtocolUpstreamUrl
} from './model-fabric-protocol-bridge'
import { orderRouteGroupTargetsWithPace } from './model-fabric-route-group-order'
import { resolveTargetKeyDispatchOptions } from './model-fabric-route-group-selector'
import { dispatchWithKeyFailover } from './model-fabric-upstream-dispatch'
import { isLocalModelFabricProvider } from './model-fabric-usage-costing'
import { defaultDirectContextWindowTokens } from '../pelago-direct/pelago-direct-context-usage'

export {
  MAX_INPROCESS_RESPONSE_BYTES,
  ModelFabricInProcessError,
  type GatewayInflightMeta,
  type InProcessModelFabricDispatchDeps,
  type ModelFabricInProcessRequestMeta,
  type OpenedInProcessResponse
} from './model-fabric-inprocess-body'

function linkAbortController(callerSignal?: AbortSignal) {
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

async function orderPlanTargets(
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

/** Resolves route plan and opens an upstream HTTP response in-process without binding a TCP port. */
export async function openInProcessUpstream(
  deps: InProcessModelFabricDispatchDeps,
  meta: ModelFabricInProcessRequestMeta,
  ir: ModelFabricIrRequest,
  stream: boolean
): Promise<OpenedInProcessResponse> {
  if (deps.isClosed()) {
    throw new ModelFabricInProcessError('Model Routing Center service is closed.', 503)
  }
  const startRevokeVersion = deps.revokeVersion()
  const { controller, unlink } = linkAbortController(meta.signal)
  const inflightMeta: GatewayInflightMeta = {
    token: `inproc:${meta.sessionId}:${randomUUID()}`,
    sessionId: meta.sessionId,
    botId: meta.botId,
    providerId: meta.selection.providerId,
    modelId: meta.selection.modelId,
    explicit: meta.explicit,
    fence: meta.fence
  }
  const untrack = deps.trackInflight(controller, inflightMeta)
  const release = () => {
    unlink()
    untrack()
  }
  try {
    const plan = await resolveGatewayGrantPlan(deps.store, meta.selection)
    if (deps.isClosed() || controller.signal.aborted) {
      throw new ModelFabricInProcessError('Model Routing Center request aborted.', 499)
    }
    if (plan.kind === 'error') {
      throw new ModelFabricInProcessError(plan.message, plan.status, meta.selection.providerId)
    }
    if (plan.kind === 'group') {
      inflightMeta.memberProviderIds = new Set(plan.targets.map((t) => t.provider.id))
      if (deps.revokeVersion() !== startRevokeVersion) {
        throw new ModelFabricInProcessError('Model Routing Center route changed during dispatch.', 499)
      }
    }
    const irEstimateBytes = Buffer.byteLength(
      JSON.stringify(ir, (key, value: unknown) =>
        key === 'data' && typeof value === 'string' && value.length > 4096
          ? `[binary:${Math.min(4096, Math.ceil(value.length / 256))}]`
          : value
      ),
      'utf8'
    )
    const approxInputTokens = estimateApproxInputTokens(irEstimateBytes)
    const prefixHash =
      plan.affinityMode === 'prefix'
        ? computePromptPrefixHash(
            { system: ir.system, tools: ir.tools, messages: ir.messages.slice(0, 1) },
            'anthropic-messages'
          )
        : null
    const scopeKey = buildCacheAffinityScopeKey({
      mode: plan.affinityMode,
      scopeId: plan.scopeId,
      sessionId: meta.sessionId,
      prefixHash
    })
    const { ordered, sticky, waitedForPace } = await orderPlanTargets(
      deps,
      plan,
      scopeKey,
      approxInputTokens,
      controller.signal
    )
    const sigKey = meta.sessionId ? `inproc:${meta.sessionId}` : ''
    let lastError: unknown = null
    for (let i = 0; i < ordered.length; i += 1) {
      const target = ordered[i]!
      const { provider, modelId, keys } = target
      const hasMoreTargets = i + 1 < ordered.length
      const keyOpts = resolveTargetKeyDispatchOptions({
        isGroup: plan.kind === 'group',
        groupStrategy: plan.kind === 'group' ? plan.group.strategy : undefined,
        providerId: provider.id,
        modelId,
        primaryKeyId: target.primaryKeyId,
        sticky
      })
      try {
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

        let usedOllamaNative = false
        let dispatched: Awaited<ReturnType<typeof dispatchWithKeyFailover>> | null = null
        if (ollamaEndpoint && ollamaNumCtx !== undefined && provider.protocol === 'openai-chat') {
          const nativeTry = await tryDispatchOllamaNativeChat({
            provider,
            keys,
            effectiveIr,
            modelId,
            stream,
            signal: controller.signal,
            deps,
            keyOpts,
            approxInputTokens,
            skipPaceWait: waitedForPace || hasMoreTargets
          })
          if (nativeTry) {
            dispatched = nativeTry
            usedOllamaNative = true
          }
        }
        if (!dispatched) {
          const encoded = encodeIrForProtocol(provider.protocol, effectiveIr, modelId, {
            resolveThoughtSignature: (callId) =>
              sigKey ? deps.thoughtSignatures.get(sigKey, callId) : undefined
          })
          dispatched = await dispatchWithKeyFailover({
            provider,
            keys,
            url: resolveCrossProtocolUpstreamUrl(
              provider.baseUrl,
              provider.protocol,
              modelId,
              stream
            ),
            method: 'POST',
            extraHeaders: {
              'content-type': 'application/json',
              accept: stream ? 'text/event-stream' : 'application/json'
            },
            body: Buffer.from(JSON.stringify(encoded), 'utf8'),
            signal: controller.signal,
            cooldowns: deps.cooldowns,
            health: deps.health,
            ...keyOpts,
            approxInputTokens,
            skipPaceWait: waitedForPace || hasMoreTargets,
            ...(!stream || localProvider ? { connectTimeoutMs: 120_000 } : {}),
            fetchUpstream: deps.fetchUpstream,
            onLearnedAuthHeader: (mode) =>
              deps.store.recordLearnedAuthHeader(provider.id, mode, {
                baseUrl: provider.baseUrl,
                protocol: provider.protocol
              }),
            onAuthFailureKey: (keyId) => deps.affinity.invalidateKey(provider.id, keyId)
          })
        }
        if (deps.isClosed() || controller.signal.aborted) {
          await dispatched.response.body?.cancel().catch(() => undefined)
          throw new ModelFabricInProcessError('Model Routing Center request aborted.', 499, provider.id)
        }
        const status = dispatched.response.status
        if (hasMoreTargets && (isFailoverStatusCode(status) || status === 401 || status === 403)) {
          await dispatched.response.body?.cancel().catch(() => undefined)
          continue
        }
        if (!dispatched.response.ok) {
          let redacted = ''
          try {
            const buf = await readBoundedResponseBuffer(
              dispatched.response,
              MAX_INPROCESS_RESPONSE_BYTES,
              controller.signal
            )
            redacted = redactSecretsFromText(buf.toString('utf8'), plan.allSecrets)
          } catch (readErr) {
            const rMsg = readErr instanceof Error ? readErr.message : `Upstream error (${status}).`
            throw new ModelFabricInProcessError(
              redactSecretsFromText(rMsg, plan.allSecrets),
              deps.isClosed() || controller.signal.aborted ? 499 : status,
              provider.id
            )
          }
          throw new ModelFabricInProcessError(
            extractUpstreamErrorMessage(redacted, status),
            status,
            provider.id
          )
        }
        if (deps.isClosed() || controller.signal.aborted) {
          await dispatched.response.body?.cancel().catch(() => undefined)
          throw new ModelFabricInProcessError('Model Routing Center request aborted.', 499, provider.id)
        }
        return {
          plan,
          target,
          response: dispatched.response,
          usedKeyId: dispatched.usedKeyId,
          scopeKey,
          approxInputTokens,
          sigKey,
          controller,
          release,
          ...(usedOllamaNative ? { ollamaNative: true } : {})
        }
      } catch (error) {
        if (error instanceof ModelFabricInProcessError) {
          throw error
        }
        if (error instanceof CrossProtocolUnsupportedError) {
          throw new ModelFabricInProcessError(
            redactSecretsFromText(error.message, plan.allSecrets),
            error.status,
            provider.id
          )
        }
        if (deps.isClosed() || controller.signal.aborted || !hasMoreTargets) {
          const msg = error instanceof Error ? error.message : 'Upstream dispatch failed.'
          throw new ModelFabricInProcessError(
            redactSecretsFromText(msg, plan.allSecrets),
            deps.isClosed() || controller.signal.aborted ? 499 : 502,
            provider.id
          )
        }
        lastError = error
      }
    }
    const msg = lastError instanceof Error ? lastError.message : 'All route targets failed.'
    throw new ModelFabricInProcessError(redactSecretsFromText(msg, plan.allSecrets), 502)
  } catch (error) {
    release()
    throw error
  }
}
