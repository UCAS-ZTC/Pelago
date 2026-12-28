// Upstream target resolution, Pace backoff, key failover & TOCTOU-safe revocation for in-process IR.
import { randomUUID } from 'node:crypto'
import { redactSecretsFromText } from './model-fabric-auth-headers'
import { buildCacheAffinityScopeKey } from './model-fabric-cache-affinity'
import { computePromptPrefixHash } from './model-fabric-cache-signal'
import { resolveGatewayGrantPlan } from './model-fabric-gateway-target-resolution'
import {
  isHtmlContentType,
  ModelFabricInProcessError,
  UPSTREAM_HTML_RESPONSE_MESSAGE,
  type GatewayInflightMeta,
  type InProcessModelFabricDispatchDeps,
  type ModelFabricInProcessRequestMeta,
  type OpenedInProcessResponse
} from './model-fabric-inprocess-body'
import {
  buildEffectiveInProcessTargetIr,
  classifyInProcessDispatchErrorCode,
  estimateInProcessIrApproxInputTokens,
  linkAbortController,
  orderPlanTargets,
  throwInProcessUpstreamHttpError
} from './model-fabric-inprocess-upstream-helpers'
import { CrossProtocolUnsupportedError, type ModelFabricIrRequest } from './model-fabric-ir-types'
import { isFailoverStatusCode } from './model-fabric-key-cooldown'
import { tryDispatchOllamaNativeChat } from './model-fabric-ollama-native-dispatch'
import {
  encodeIrForProtocol,
  resolveCrossProtocolUpstreamUrl
} from './model-fabric-protocol-bridge'
import { resolveTargetKeyDispatchOptions } from './model-fabric-route-group-selector'
import { dispatchWithKeyFailover } from './model-fabric-upstream-dispatch'

export {
  MAX_INPROCESS_RESPONSE_BYTES,
  ModelFabricInProcessError,
  type GatewayInflightMeta,
  type InProcessModelFabricDispatchDeps,
  type ModelFabricInProcessRequestMeta,
  type OpenedInProcessResponse
} from './model-fabric-inprocess-body'

/** Resolves route plan and opens an upstream HTTP response in-process without binding a TCP port. */
export async function openInProcessUpstream(
  deps: InProcessModelFabricDispatchDeps,
  meta: ModelFabricInProcessRequestMeta,
  ir: ModelFabricIrRequest,
  stream: boolean
): Promise<OpenedInProcessResponse> {
  if (deps.isClosed()) {
    throw new ModelFabricInProcessError(
      'Model Routing Center service is closed.',
      503,
      undefined,
      'service_closed'
    )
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
      throw new ModelFabricInProcessError(
        plan.message,
        plan.status,
        meta.selection.providerId,
        plan.code
      )
    }
    if (plan.kind === 'group') {
      inflightMeta.memberProviderIds = new Set(plan.targets.map((t) => t.provider.id))
      if (deps.revokeVersion() !== startRevokeVersion) {
        throw new ModelFabricInProcessError('Model Routing Center route changed during dispatch.', 499)
      }
    }
    const approxInputTokens = estimateInProcessIrApproxInputTokens(ir)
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
        const { effectiveIr, localProvider, ollamaEndpoint, ollamaNumCtx } =
          buildEffectiveInProcessTargetIr({
            provider,
            modelId,
            ir,
            stream,
            approxInputTokens
          })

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
            rejectHtmlResponse: true,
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
          throw new ModelFabricInProcessError(
            'Model Routing Center request aborted.',
            499,
            provider.id
          )
        }
        const status = dispatched.response.status
        if (hasMoreTargets && (isFailoverStatusCode(status) || status === 401 || status === 403)) {
          await dispatched.response.body?.cancel().catch(() => undefined)
          continue
        }
        if (!dispatched.response.ok) {
          await throwInProcessUpstreamHttpError({
            deps,
            controller,
            response: dispatched.response,
            status,
            providerId: provider.id,
            allSecrets: plan.allSecrets
          })
        }
        // R2-12: Detect HTTP 200 HTML gateway/auth pages BEFORE leaving the Route Group failover loop.
        const responseContentType = dispatched.response.headers.get('content-type')
        if (isHtmlContentType(responseContentType)) {
          await dispatched.response.body?.cancel().catch(() => undefined)
          if (usedOllamaNative) {
            const failKeyId = dispatched.usedKeyId ?? '__keyless__'
            deps.health.recordFailure(provider.id, failKeyId, 2)
            const cooldownMs = Math.max(
              2_000,
              Math.min(provider.failover?.cooldownMs ?? 15_000, 30_000)
            )
            deps.cooldowns.markCooldown(provider.id, failKeyId, cooldownMs)
          }
          const htmlError = new ModelFabricInProcessError(
            UPSTREAM_HTML_RESPONSE_MESSAGE,
            502,
            provider.id,
            'upstream_html_response'
          )
          if (hasMoreTargets) {
            lastError = htmlError
            continue
          }
          throw htmlError
        }
        if (deps.isClosed() || controller.signal.aborted) {
          await dispatched.response.body?.cancel().catch(() => undefined)
          throw new ModelFabricInProcessError(
            'Model Routing Center request aborted.',
            499,
            provider.id
          )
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
          const aborted = deps.isClosed() || controller.signal.aborted
          throw new ModelFabricInProcessError(
            redactSecretsFromText(msg, plan.allSecrets),
            aborted ? 499 : 502,
            provider.id,
            aborted ? undefined : classifyInProcessDispatchErrorCode(error)
          )
        }
        lastError = error
      }
    }
    if (lastError instanceof ModelFabricInProcessError) {
      throw lastError
    }
    const msg = lastError instanceof Error ? lastError.message : 'All route targets failed.'
    throw new ModelFabricInProcessError(
      redactSecretsFromText(msg, plan.allSecrets),
      502,
      undefined,
      classifyInProcessDispatchErrorCode(lastError)
    )
  } catch (error) {
    release()
    throw error
  }
}
