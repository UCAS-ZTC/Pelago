// In-process Model Fabric `direct_http` step executor with strict tier ceiling and excluded-model validation.
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import {
  parseModelSpecParts,
  type ParsedModelSpecParts
} from '../../../shared/model-fabric/model-fabric-spec-parser'
import type { ModelFabricSelection } from '../../../shared/model-fabric/model-fabric-schemas'
import { compareRoutableTiers } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { resolveModelClassification } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { getHostModelFabricProviderStore } from '../../model-fabric/model-fabric-provider-store'
import { getHostModelFabricService } from '../../model-fabric/model-fabric-runtime-service'
import {
  computeProviderModelCostUsd,
  effectiveAnthropicCacheCreateMultiplier,
  hasExplicitModelPricing,
  isLocalModelFabricProvider
} from '../../model-fabric/model-fabric-usage-costing'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { computeUsageEventCost } from '../pelago-model-routing/pelago-model-budget'
import { readModelCatalogOverrides } from '../pelago-model-routing/pelago-model-registry-store'
import { resolveBotModelRouteRuntime } from '../pelago-model-routing/pelago-model-router-runtime'
import { sanitizeUntrustedSubrunText } from '../pelago-model-routing/pelago-model-subrun-io'
import { recordSubrunModelUsageSafe } from '../pelago-model-routing/pelago-model-usage-recorder'
import { buildPelagoPipelineDirectSystemPrompt } from './pelago-pipeline-direct-persona'
import { isUntrustedEventPipelineRun } from './pelago-pipeline-signals'
import type { StepDriverOutcome } from './pelago-pipeline-step-driver'

async function parseDirectModelSpec(spec: string): Promise<ParsedModelSpecParts> {
  const trimmed = spec.trim()
  if (trimmed.includes('/') && !trimmed.includes('@') && !trimmed.includes('::')) {
    const snapshot = await getHostModelFabricProviderStore()
      .listProviders()
      .catch(() => null)
    const knownProviderIds = snapshot ? new Set(snapshot.providers.map((p) => p.id)) : undefined
    const knownSlashModelIds = snapshot
      ? new Set(
          snapshot.providers.flatMap((p) =>
            p.models.filter((m) => m.enabled !== false && m.id.includes('/')).map((m) => m.id)
          )
        )
      : undefined
    return parseModelSpecParts(trimmed, { knownProviderIds, knownSlashModelIds })
  }
  return parseModelSpecParts(trimmed)
}

export async function tryExecuteDirectHttpPipelineStep(args: {
  runtime: OrcaRuntimeService
  run: PelagoPipelineRun
  node: PelagoPipelineAgentStepNode
  bot: Bot
  departments?: readonly PelagoDepartmentRecord[]
  stepExecId: string
  prompt: string
  policyCeiling: PelagoRoutableTier
  effectiveTier?: PelagoRoutableTier
  effectiveModelSpec?: string
  timeoutMs: number
  vaultSecrets: readonly string[]
  signal: AbortSignal
  parseOutput: (rawText: string) => Record<string, unknown>
}): Promise<StepDriverOutcome | null> {
  const { runtime, run, node, bot, stepExecId, prompt, policyCeiling, signal } = args
  if (signal.aborted) {
    throw new Error(
      signal.reason instanceof Error ? signal.reason.message : 'Pipeline step aborted.'
    )
  }
  const allowOwnerModelTier = run.actsForOwner && !isUntrustedEventPipelineRun(run)
  const route = await resolveBotModelRouteRuntime(runtime, bot, {
    tier: args.effectiveTier,
    specialty: node.specialty,
    requiresTools: false,
    allowHttpDirect: true,
    actsForOwner: allowOwnerModelTier
  })
  const specParts = args.effectiveModelSpec ? await parseDirectModelSpec(args.effectiveModelSpec) : {}
  const providerId = specParts.providerId ?? route.decision.providerId
  const modelId = specParts.modelId ?? route.decision.model
  if (!providerId || !modelId) {
    if (node.executionMode === 'direct_http') {
      throw new Error(
        `Step "${node.title}" requires direct_http mode, but no Model Routing Center HTTP route is available for bot "${bot.name}".`
      )
    }
    return null
  }
  if (args.effectiveModelSpec) {
    const [overrides, specProvider] = await Promise.all([
      readModelCatalogOverrides().catch(() => []),
      getHostModelFabricProviderStore()
        .getProvider(providerId)
        .catch(() => null)
    ])
    const listed = specProvider?.models.find((m) => m.id.toLowerCase() === modelId.toLowerCase())
    const isFreeLocalSpec =
      isLocalModelFabricProvider(specProvider) && !hasExplicitModelPricing(listed)
    const cls = resolveModelClassification(route.decision.agent, modelId, overrides, providerId, {
      ...(listed?.tier ? { tier: listed.tier } : {}),
      billingKind: isFreeLocalSpec ? 'local' : 'api'
    })
    if (cls.tier === 'excluded') {
      throw new Error(`Model "${args.effectiveModelSpec}" is excluded by company model policy.`)
    }
    if (compareRoutableTiers(cls.tier, policyCeiling) > 0) {
      throw new Error(
        `Model "${args.effectiveModelSpec}" (tier ${cls.tier}) exceeds policy ceiling (${policyCeiling}).`
      )
    }
  }
  const svc = getHostModelFabricService()
  svc.setBotResolver((id) => runtime.bots.list().find((b) => b.id === id))
  const selection: ModelFabricSelection = { providerId, modelId }
  const stepController = new AbortController()
  const timer = setTimeout(() => stepController.abort(new Error('Step timed out')), args.timeoutMs)
  const onParentAbort = () => stepController.abort(signal.reason)
  signal.addEventListener('abort', onParentAbort, { once: true })
  const systemPrompt = await buildPelagoPipelineDirectSystemPrompt({
    run,
    node,
    bot,
    departments: args.departments ?? [],
    vaultSecrets: args.vaultSecrets
  })
  const syntheticSessionId = `pipe-${stepExecId}`
  try {
    const result = await svc.completeIrText(
      {
        sessionId: syntheticSessionId,
        ...(run.dryRunSinks ? {} : { botId: bot.id }),
        agent: route.decision.agent,
        selection,
        tier: args.effectiveTier ?? route.decision.tier,
        routingSource: allowOwnerModelTier ? 'user' : 'bot-self',
        explicit: Boolean(args.effectiveModelSpec || args.effectiveTier),
        signal: stepController.signal
      },
      {
        model: modelId,
        system: systemPrompt,
        messages: [{ role: 'user', parts: [{ kind: 'text', text: prompt }] }],
        tools: [],
        stream: false
      }
    )
    const cleanText = scrubDirectToolText(
      sanitizeUntrustedSubrunText(result.text),
      args.vaultSecrets
    )
    const measured = result.usage
    const hasMeasured = Boolean(
      measured &&
      (measured.inputTokens > 0 || measured.outputTokens > 0 || (measured.cacheReadTokens ?? 0) > 0)
    )
    const inputTokens = hasMeasured ? measured!.inputTokens : Math.ceil(prompt.length / 4)
    const outputTokens = hasMeasured ? measured!.outputTokens : Math.ceil(cleanText.length / 4)
    const cacheReadTokens = measured?.cacheReadTokens ?? 0
    const cacheCreationTokens = measured?.cacheCreationTokens ?? 0
    const resolvedProviderId = result.providerId || providerId
    const [overrides, provider] = await Promise.all([
      readModelCatalogOverrides().catch(() => []),
      getHostModelFabricProviderStore()
        .getProvider(resolvedProviderId)
        .catch(() => null)
    ])
    const effectiveModelId = result.modelId || modelId
    const entry = provider?.models.find(
      (m) => m.id.toLowerCase() === effectiveModelId.toLowerCase()
    )
    const hasPaidPricing = hasExplicitModelPricing(entry)
    const isFreeLocal = isLocalModelFabricProvider(provider) && !hasPaidPricing
    const billingKindOverride = isFreeLocal ? 'local' : 'api'
    const usageForCost = {
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheCreationTokens
    }
    const reportedCostUsd = isFreeLocal
      ? 0
      : computeProviderModelCostUsd(entry, provider?.protocol, usageForCost)
    if (!run.dryRunSinks) {
      await recordSubrunModelUsageSafe({
        bot,
        sessionId: syntheticSessionId,
        agent: route.decision.agent,
        providerId: resolvedProviderId,
        model: effectiveModelId,
        tier: args.effectiveTier ?? route.decision.tier,
        billingKindOverride,
        ...(reportedCostUsd !== undefined ? { reportedCostUsd } : {}),
        inputChars: prompt.length,
        outputChars: cleanText.length,
        isOwner: allowOwnerModelTier
      })
    }
    const cost = computeUsageEventCost({
      agent: route.decision.agent,
      providerId: resolvedProviderId,
      model: effectiveModelId,
      tierOverride: args.effectiveTier ?? route.decision.tier,
      billingKindOverride,
      overrides,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheCreationTokens,
      cacheCreationMultiplier: effectiveAnthropicCacheCreateMultiplier(
        provider?.protocol,
        usageForCost
      ),
      reportedCostUsd,
      tokensEstimated: !hasMeasured,
      isModelFabric: true
    })
    return {
      executionMode: 'direct_http',
      botId: bot.id,
      modelUsed: `${result.providerId || providerId}@${effectiveModelId}`,
      sessionId: null,
      delegationId: null,
      output: args.parseOutput(cleanText),
      artifactIds: [],
      verification: null,
      costUsd: cost.costUsd,
      usage: {
        inputTokens,
        outputTokens,
        ...(cacheReadTokens > 0 ? { cachedTokens: cacheReadTokens } : {}),
        ...(!hasMeasured ? { estimated: true } : {})
      }
    }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onParentAbort)
  }
}
