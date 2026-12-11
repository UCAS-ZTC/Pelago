// In-process Model Fabric `direct_http` step executor with strict tier ceiling and excluded-model validation.
import type { Bot } from '../../../shared/bot-types'
import type { ModelFabricSelection } from '../../../shared/model-fabric/model-fabric-schemas'
import { compareRoutableTiers } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { resolveModelClassification } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import type {
  PelagoPipelineAgentStepNode,
  PelagoPipelineRun
} from '../../../shared/ztc-bots/pelago-pipeline-contract'
import { getHostModelFabricService } from '../../model-fabric/model-fabric-runtime-service'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { computeUsageEventCost } from '../pelago-model-routing/pelago-model-budget'
import { readModelCatalogOverrides } from '../pelago-model-routing/pelago-model-registry-store'
import { resolveBotModelRouteRuntime } from '../pelago-model-routing/pelago-model-router-runtime'
import { sanitizeUntrustedSubrunText } from '../pelago-model-routing/pelago-model-subrun-io'
import { recordSubrunModelUsageSafe } from '../pelago-model-routing/pelago-model-usage-recorder'
import type { StepDriverOutcome } from './pelago-pipeline-step-driver'

function parseModelSpecParts(spec: string): { providerId?: string; modelId?: string } {
  const trimmed = spec.trim()
  const atIdx = trimmed.indexOf('@')
  if (atIdx > 0 && atIdx < trimmed.length - 1) {
    return { providerId: trimmed.slice(0, atIdx), modelId: trimmed.slice(atIdx + 1) }
  }
  return { modelId: trimmed }
}

export async function tryExecuteDirectHttpPipelineStep(args: {
  runtime: OrcaRuntimeService
  run: PelagoPipelineRun
  node: PelagoPipelineAgentStepNode
  bot: Bot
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
  const route = await resolveBotModelRouteRuntime(runtime, bot, {
    tier: args.effectiveTier,
    specialty: node.specialty,
    requiresTools: false,
    allowHttpDirect: true,
    actsForOwner: run.actsForOwner
  })
  const specParts = args.effectiveModelSpec ? parseModelSpecParts(args.effectiveModelSpec) : {}
  const providerId = specParts.providerId ?? route.decision.providerId
  const modelId = specParts.modelId ?? route.decision.model
  if (!providerId || !modelId) {
    if (node.executionMode === 'direct_http') {
      throw new Error(
        `Step "${node.title}" requires direct_http mode, but no Model Fabric HTTP route is available for bot "${bot.name}".`
      )
    }
    return null
  }
  if (args.effectiveModelSpec) {
    const overrides = await readModelCatalogOverrides().catch(() => [])
    const cls = resolveModelClassification(route.decision.agent, modelId, overrides, providerId)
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
  const syntheticSessionId = `pipe-${stepExecId}`
  try {
    const result = await svc.completeIrText(
      {
        sessionId: syntheticSessionId,
        botId: bot.id,
        agent: route.decision.agent,
        selection,
        tier: args.effectiveTier ?? route.decision.tier,
        routingSource: run.actsForOwner ? 'user' : 'bot-self',
        explicit: Boolean(args.effectiveModelSpec || args.effectiveTier),
        signal: stepController.signal
      },
      {
        model: modelId,
        system: [
          `You are ${bot.name}. Complete this pipeline step cleanly and concisely.${
            node.outputMode === 'json'
              ? ' Respond with a valid JSON object (or an ```orca-result JSON fence).'
              : ''
          }`
        ],
        messages: [{ role: 'user', parts: [{ kind: 'text', text: prompt }] }],
        tools: [],
        stream: false
      }
    )
    const cleanText = scrubDirectToolText(
      sanitizeUntrustedSubrunText(result.text),
      args.vaultSecrets
    )
    await recordSubrunModelUsageSafe({
      bot,
      sessionId: syntheticSessionId,
      agent: route.decision.agent,
      model: modelId,
      tier: args.effectiveTier ?? route.decision.tier,
      inputChars: prompt.length,
      outputChars: cleanText.length,
      isOwner: run.actsForOwner
    })
    const cost = computeUsageEventCost({
      agent: route.decision.agent,
      model: modelId,
      tierOverride: args.effectiveTier ?? route.decision.tier,
      overrides: [],
      inputTokens: Math.ceil(prompt.length / 4),
      outputTokens: Math.ceil(cleanText.length / 4),
      isModelFabric: true
    })
    return {
      executionMode: 'direct_http',
      botId: bot.id,
      modelUsed: `${providerId}@${modelId}`,
      sessionId: null,
      delegationId: null,
      output: args.parseOutput(cleanText),
      artifactIds: [],
      verification: null,
      costUsd: cost.costUsd
    }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onParentAbort)
  }
}
