// In-process Model Fabric `direct_http` step executor with strict tier ceiling and excluded-model validation.
import {
  buildEmptyAnswerErrorText,
  EMPTY_ANSWER_CONTINUATION_PROMPT,
  hasVisibleAnswerText
} from '../../../shared/agent-session/lifecycle/empty-answer-guard'
import type { Bot } from '../../../shared/bot-types'
import type { PelagoDepartmentRecord } from '../../../shared/ztc-bots/pelago-department-schema'
import type { ModelFabricSelection } from '../../../shared/model-fabric/model-fabric-schemas'
import { compareRoutableTiers } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { resolveModelClassification } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type {
  PelagoRoutableTier,
  PelagoTaskKind
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { pipelineStepTimedOutText } from '../../../shared/ztc-bots/pelago-pipeline-step-mode'
import { getHostModelFabricProviderStore } from '../../model-fabric/model-fabric-provider-store'
import { getHostModelFabricService } from '../../model-fabric/model-fabric-runtime-service'
import {
  hasExplicitModelPricing,
  isLocalModelFabricProvider
} from '../../model-fabric/model-fabric-usage-costing'
import { addDirectIrUsage } from '../../pelago-direct/pelago-direct-journal-input'
import { resolvePelagoDirectSelection } from '../../pelago-direct/pelago-direct-model-catalog'
import { resolveDirectContextWindowTokens } from '../../pelago-direct/pelago-direct-context-usage'
import { isContextWindowOverflowError } from '../../pelago-direct/pelago-direct-error-recovery'
import { boundUtf8HeadTail, scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { readModelCatalogOverrides } from '../pelago-model-routing/pelago-model-registry-store'
import { resolveBotModelRouteRuntime } from '../pelago-model-routing/pelago-model-router-runtime'
import { sanitizeUntrustedSubrunText } from '../pelago-model-routing/pelago-model-subrun-io'
import { parseDirectModelSpec, recordDirectPipelineStepCost } from './pelago-pipeline-direct-cost'
import { buildPelagoPipelineDirectSystemPrompt } from './pelago-pipeline-direct-persona'
import { onNextModelWithoutQuota } from './pelago-pipeline-direct-quota'
import { isUntrustedEventPipelineRun } from './pelago-pipeline-signals'
import type { StepDriverOutcome } from './pelago-pipeline-step-driver'

/** The model's tier; one the policy excludes or that lies above the ceiling is refused, never swapped. */
async function tierWithinCeiling(args: {
  providerId: string
  modelId: string
  modelName: string
  policyCeiling: PelagoRoutableTier
}): Promise<PelagoRoutableTier> {
  const { providerId, modelId, modelName, policyCeiling } = args
  const [overrides, provider] = await Promise.all([
    readModelCatalogOverrides().catch(() => []),
    getHostModelFabricProviderStore()
      .getProvider(providerId)
      .catch(() => null)
  ])
  const listed = provider?.models.find((m) => m.id.toLowerCase() === modelId.toLowerCase())
  const isFreeLocal = isLocalModelFabricProvider(provider) && !hasExplicitModelPricing(listed)
  const { tier } = resolveModelClassification('pelago-direct', modelId, overrides, providerId, {
    ...(listed?.tier ? { tier: listed.tier } : {}),
    billingKind: isFreeLocal ? 'local' : 'api'
  })
  if (tier === 'excluded') {
    throw new Error(`Model "${modelName}" is excluded by company model policy.`)
  }
  if (compareRoutableTiers(tier, policyCeiling) > 0) {
    throw new Error(`Model "${modelName}" (tier ${tier}) exceeds policy ceiling (${policyCeiling}).`)
  }
  return tier
}

async function modelOfTier(
  runtime: OrcaRuntimeService,
  bot: Bot,
  node: PelagoPipelineAgentStepNode,
  tier: PelagoRoutableTier,
  actsForOwner: boolean
): Promise<{ providerId: string; modelId: string } | null> {
  const { decision } = await resolveBotModelRouteRuntime(runtime, bot, {
    tier,
    specialty: node.specialty,
    requiresTools: false,
    allowHttpDirect: true,
    actsForOwner
  })
  return decision.providerId && decision.model
    ? { providerId: decision.providerId, modelId: decision.model }
    : null
}

type DirectStepArgs = {
  runtime: OrcaRuntimeService
  run: PelagoPipelineRun
  node: PelagoPipelineAgentStepNode
  bot: Bot
  departments?: readonly PelagoDepartmentRecord[]
  stepExecId: string
  prompt: string
  policyCeiling: PelagoRoutableTier
  taskKind?: PelagoTaskKind
  /** Set by the owner on the step. */
  explicitTier?: PelagoRoutableTier
  effectiveModelSpec?: string
  timeoutMs: number
  vaultSecrets: readonly string[]
  signal: AbortSignal
  parseOutput: (rawText: string) => Record<string, unknown>
}

export async function tryExecuteDirectHttpPipelineStep(
  args: DirectStepArgs
): Promise<StepDriverOutcome | null> {
  const { runtime, run, node, bot, signal } = args
  if (signal.aborted) {
    throw new Error(
      signal.reason instanceof Error ? signal.reason.message : 'Pipeline step aborted.'
    )
  }
  const allowOwnerModelTier = run.actsForOwner && !isUntrustedEventPipelineRun(run)
  const specParts = args.effectiveModelSpec ? await parseDirectModelSpec(args.effectiveModelSpec) : {}
  // A tier the owner set picks a model of that tier; without one it is the employee's own, on every try.
  const own =
    args.explicitTier && !args.effectiveModelSpec
      ? await modelOfTier(runtime, bot, node, args.explicitTier, allowOwnerModelTier)
      : (await resolvePelagoDirectSelection({ botModelFabric: bot.modelFabric ?? null }))?.selection
  const resolvedProviderId = specParts.providerId ?? own?.providerId
  const resolvedModelId = specParts.modelId ?? own?.modelId
  if (!resolvedProviderId || !resolvedModelId) {
    if (node.executionMode === 'direct_http') {
      throw new Error(
        `Step "${node.title}" requires direct_http mode, but no Model Routing Center HTTP route is available for bot "${bot.name}".`
      )
    }
    return null
  }
  return onNextModelWithoutQuota({
    runtime,
    bot,
    first: { providerId: resolvedProviderId, modelId: resolvedModelId },
    isNamedOnStep: Boolean(args.effectiveModelSpec),
    tier: args.explicitTier,
    actsForOwner: allowOwnerModelTier,
    signal,
    run: (model) => callModelForStep(args, model, allowOwnerModelTier)
  })
}

async function callModelForStep(
  args: DirectStepArgs,
  { providerId, modelId }: { providerId: string; modelId: string },
  allowOwnerModelTier: boolean
): Promise<StepDriverOutcome> {
  const { runtime, run, node, bot, stepExecId, prompt, policyCeiling, signal } = args
  const activeAgent = 'pelago-direct' as const
  const activeRoutingSource = allowOwnerModelTier ? 'user' : 'bot-self'
  const modelName = args.effectiveModelSpec ?? `${providerId}@${modelId}`
  const activeTier = await tierWithinCeiling({ providerId, modelId, modelName, policyCeiling })
  const svc = getHostModelFabricService()
  svc.setBotResolver((id) => runtime.bots.list().find((b) => b.id === id))
  const selection: ModelFabricSelection = { providerId, modelId }
  const stepController = new AbortController()
  const timeUp = new Error(pipelineStepTimedOutText(node.title, args.timeoutMs))
  const timer = setTimeout(() => stepController.abort(timeUp), args.timeoutMs)
  const onParentAbort = () => stepController.abort(signal.reason)
  signal.addEventListener('abort', onParentAbort, { once: true })
  const targetWindowTokens = await resolveDirectContextWindowTokens(providerId, modelId, svc.store)
  let systemPrompt = await buildPelagoPipelineDirectSystemPrompt({
    run,
    node,
    bot,
    departments: args.departments ?? [],
    vaultSecrets: args.vaultSecrets,
    contextWindowTokens: targetWindowTokens
  })
  let activePrompt = prompt
  let overflowTrimmed = false
  const safeStepTitle = scrubDirectToolText(node.title, args.vaultSecrets).slice(0, 120)
  const maxAttempts = 2
  let executedSessionId = `pipe-${stepExecId}-a1`
  try {
    let result: Awaited<ReturnType<typeof svc.completeIrText>> | null = null
    let cleanText = ''
    let lastError: unknown = null
    const combinedUsage = {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheCreationTokens: 0
    }
    let hasMeasuredUsage = false
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      if (stepController.signal.aborted) {
        break
      }
      executedSessionId = `pipe-${stepExecId}-a${attempt}`
      const promptParts =
        attempt === 1
          ? [{ kind: 'text' as const, text: activePrompt }]
          : [
              { kind: 'text' as const, text: activePrompt },
              { kind: 'text' as const, text: EMPTY_ANSWER_CONTINUATION_PROMPT }
            ]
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
            // Named by the owner, for the step or for the employee: nothing swaps it on the way.
            explicit: true,
            signal: stepController.signal
          },
          {
            model: modelId,
            system: systemPrompt,
            messages: [{ role: 'user', parts: promptParts }],
            tools: [],
            stream: false
          }
        )
        if (candidate.usage) {
          addDirectIrUsage(combinedUsage, candidate.usage)
          hasMeasuredUsage = true
        }
        const cleaned = scrubDirectToolText(
          sanitizeUntrustedSubrunText(candidate.text),
          args.vaultSecrets
        )
        result = candidate
        cleanText = cleaned
        if (hasVisibleAnswerText(cleaned)) {
          break
        }
      } catch (err) {
        lastError = err
        if (stepController.signal.aborted) {
          throw stepController.signal.reason === timeUp ? timeUp : err
        }
        if (!overflowTrimmed && isContextWindowOverflowError(err)) {
          overflowTrimmed = true
          const curBytes = Buffer.byteLength(activePrompt, 'utf8')
          const capBytes = Math.max(1_500, Math.min(Math.floor(curBytes * 0.5), Math.floor(targetWindowTokens * 1.4)))
          activePrompt = boundUtf8HeadTail(activePrompt, capBytes).text
          systemPrompt = systemPrompt.map((s) => boundUtf8HeadTail(s, 1_400).text)
          attempt -= 1
          continue
        }
        throw err
      }
    }
    if (!result) {
      throw lastError ?? new Error(`Step "${node.title}" failed to complete direct HTTP request.`)
    }
    if (!hasVisibleAnswerText(cleanText)) {
      throw new Error(
        `${buildEmptyAnswerErrorText(false)} Step "${node.title}" received an empty response from ${result.providerId || providerId}/${result.modelId || modelId}.`
      )
    }
    const resolvedProviderId = result.providerId || providerId
    const effectiveModelId = result.modelId || modelId
    const { costUsd, usage } = await recordDirectPipelineStepCost({
      bot,
      executedSessionId,
      activeAgent,
      resolvedProviderId,
      effectiveModelId,
      activeTier,
      activeRoutingSource,
      taskKind: args.taskKind,
      safeStepTitle,
      allowOwnerModelTier,
      promptLength: prompt.length,
      cleanTextLength: cleanText.length,
      measured: hasMeasuredUsage ? combinedUsage : result.usage
    })
    return {
      executionMode: 'direct_http',
      botId: bot.id,
      modelUsed: `${resolvedProviderId}@${effectiveModelId}`,
      sessionId: null,
      delegationId: null,
      routing: {
        tier: activeTier,
        ...(args.taskKind ? { taskKind: args.taskKind } : {}),
        routingSource: activeRoutingSource
      },
      modelSource: args.effectiveModelSpec || args.explicitTier ? 'step' : 'employee',
      output: args.parseOutput(cleanText),
      artifactIds: [],
      verification: null,
      costUsd,
      usage
    }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onParentAbort)
  }
}
