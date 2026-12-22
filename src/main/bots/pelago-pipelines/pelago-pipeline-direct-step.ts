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
import type {
  PelagoRoutableTier,
  PelagoRoutingMode,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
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
import { isNonEscalatableErrorText } from '../pelago-model-routing/pelago-auto-routing'
import { tryEscalateDirectPipelineStep } from './pelago-pipeline-step-escalation'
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
  taskKind?: PelagoTaskKind
  routingMode?: PelagoRoutingMode
  escalateOnFailure?: boolean
  escalatedFromTier?: PelagoRoutableTier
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
    ...(args.taskKind ? { taskKind: args.taskKind } : {}),
    tier: args.effectiveTier,
    specialty: node.specialty,
    requiresTools: false,
    allowHttpDirect: true,
    actsForOwner: allowOwnerModelTier
  })
  const specParts = args.effectiveModelSpec ? await parseDirectModelSpec(args.effectiveModelSpec) : {}
  const resolvedProviderId = specParts.providerId ?? route.decision.providerId
  const resolvedModelId = specParts.modelId ?? route.decision.model
  let activeAgent = route.decision.agent
  let activeTier: PelagoRoutableTier = args.effectiveTier ?? route.decision.tier
  let activeRoutingSource = args.escalatedFromTier
    ? 'escalation'
    : allowOwnerModelTier
      ? 'auto-route'
      : 'bot-self'
  let activeEscalatedFrom = args.escalatedFromTier
  if (!resolvedProviderId || !resolvedModelId) {
    if (node.executionMode === 'direct_http') {
      throw new Error(
        `Step "${node.title}" requires direct_http mode, but no Model Routing Center HTTP route is available for bot "${bot.name}".`
      )
    }
    return null
  }
  let providerId: string = resolvedProviderId
  let modelId: string = resolvedModelId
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
    activeTier = cls.tier
  }
  const svc = getHostModelFabricService()
  svc.setBotResolver((id) => runtime.bots.list().find((b) => b.id === id))
  let selection: ModelFabricSelection = { providerId, modelId }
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
  const safeStepTitle = scrubDirectToolText(node.title, args.vaultSecrets).slice(0, 120)
  let executedSessionId = `pipe-${stepExecId}-a1`
  try {
    let result: Awaited<ReturnType<typeof svc.completeIrText>> | null = null
    let cleanText = ''
    let lastError: unknown = null
    const tryStepUpOnRetry = async (errMsg: string): Promise<boolean> => {
      if (
        !args.escalateOnFailure ||
        args.routingMode === 'fixed' ||
        args.effectiveModelSpec ||
        activeEscalatedFrom ||
        isNonEscalatableErrorText(errMsg)
      ) {
        return false
      }
      const escalated = await tryEscalateDirectPipelineStep({
        runtime,
        bot,
        node,
        taskKind: args.taskKind,
        currentTier: activeTier,
        allowOwnerModelTier,
        errorText: errMsg,
        failedAgent: activeAgent,
        failedProviderId: providerId,
        failedModel: modelId
      })
      if (!escalated?.modelFabric) {
        return false
      }
      activeEscalatedFrom = activeTier
      activeTier = escalated.decision.tier
      activeAgent = escalated.decision.agent
      providerId = escalated.modelFabric.providerId
      modelId = escalated.modelFabric.modelId
      selection = escalated.modelFabric
      activeRoutingSource = 'escalation'
      return true
    }
    const maxAttempts = activeEscalatedFrom ? 1 : 2
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (stepController.signal.aborted) {
        break
      }
      executedSessionId = `pipe-${stepExecId}-a${attempt}`
      try {
        const candidate = await svc.completeIrText(
          {
            sessionId: executedSessionId,
            botId: bot.id,
            agent: activeAgent,
            selection,
            tier: activeTier,
            routingSource: activeRoutingSource,
            ...(args.taskKind ? { taskKind: args.taskKind } : {}),
            routingReason: `Pipeline step "${safeStepTitle}"`,
            ...(activeEscalatedFrom ? { escalatedFromTier: activeEscalatedFrom } : {}),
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
        const cleaned = scrubDirectToolText(
          sanitizeUntrustedSubrunText(candidate.text),
          args.vaultSecrets
        )
        result = candidate
        cleanText = cleaned
        if (cleaned.length > 0) {
          break
        }
        if (attempt < maxAttempts) {
          await tryStepUpOnRetry('Empty model response')
        }
      } catch (err) {
        lastError = err
        const errMsg = err instanceof Error ? err.message : String(err)
        if (stepController.signal.aborted || isNonEscalatableErrorText(errMsg)) {
          throw err
        }
        if (attempt >= maxAttempts) {
          throw err
        }
        const escalated = await tryStepUpOnRetry(errMsg)
        if (!escalated) {
          throw err
        }
      }
    }
    if (!result) {
      throw lastError ?? new Error(`Step "${node.title}" failed to complete direct HTTP request.`)
    }
    if (cleanText.length === 0) {
      throw new Error(
        `Step "${node.title}" received an empty response from ${result.providerId || providerId}/${result.modelId || modelId}.`
      )
    }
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
      : hasMeasured
        ? computeProviderModelCostUsd(entry, provider?.protocol, usageForCost)
        : undefined
    await recordSubrunModelUsageSafe({
      bot,
      sessionId: executedSessionId,
      agent: activeAgent,
      providerId: resolvedProviderId,
      model: effectiveModelId,
      tier: activeTier,
      billingKindOverride,
      ...(reportedCostUsd !== undefined ? { reportedCostUsd } : {}),
      inputChars: prompt.length,
      outputChars: cleanText.length,
      isOwner: allowOwnerModelTier,
      routingSource: activeRoutingSource,
      ...(args.taskKind ? { taskKind: args.taskKind } : {}),
      routingReason: `Pipeline step "${safeStepTitle}"`,
      ...(activeEscalatedFrom ? { escalatedFromTier: activeEscalatedFrom } : {})
    })
    const cost = computeUsageEventCost({
      agent: activeAgent,
      providerId: resolvedProviderId,
      model: effectiveModelId,
      tierOverride: activeTier,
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
      routing: {
        tier: activeTier,
        ...(args.taskKind ? { taskKind: args.taskKind } : {}),
        routingSource: activeRoutingSource,
        ...(activeEscalatedFrom ? { escalatedFromTier: activeEscalatedFrom } : {})
      },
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
