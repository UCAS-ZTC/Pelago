// Policy-gated Model Routing Center resolution and distillation model execution for Combat Memory.
import { randomUUID } from 'node:crypto'
import type { Bot, BotAgent } from '../../../shared/bot-types'
import { resolveEffectiveModelPolicy } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type { PelagoRoutableTier } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { getHostModelFabricProviderStore } from '../../model-fabric/model-fabric-provider-store'
import { getHostModelFabricService } from '../../model-fabric/model-fabric-runtime-service'
import {
  computeProviderModelCostUsd,
  hasExplicitModelPricing,
  isLocalModelFabricProvider
} from '../../model-fabric/model-fabric-usage-costing'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { evaluateLayeredBotBudgetStatus } from '../pelago-model-routing/pelago-layered-budget'
import { buildPelagoModelCatalog } from '../pelago-model-routing/pelago-model-catalog-aggregator'
import { readCompanyModelPolicy } from '../pelago-model-routing/pelago-model-registry-store'
import { resolveModelRoute } from '../pelago-model-routing/pelago-model-router'
import {
  loadEffectiveModelPolicyForBot,
  resolveBotModelRouteRuntime
} from '../pelago-model-routing/pelago-model-router-runtime'
import { recordSubrunModelUsageSafe } from '../pelago-model-routing/pelago-model-usage-recorder'

const CONSOLIDATION_TIMEOUT_MS = 90_000
const MAX_CONSOLIDATION_ATTEMPTS = 2
const CONSOLIDATION_MAX_TOKENS = 2_048

const CONSOLIDATION_ROUTE_REQUEST = {
  taskKind: 'tidy_up' as const,
  specialty: 'writing' as const,
  requiresTools: false,
  allowHttpDirect: true,
  actsForOwner: true,
  budgetHardLocked: false
}

export type ConsolidationModelRoute =
  | {
      ok: true
      providerId: string
      modelId: string
      agent: BotAgent
      tier: PelagoRoutableTier
    }
  | { ok: false; reason: 'budget_locked' | 'no_model' }

export async function resolvePolicyGatedConsolidationRoute(
  runtime: OrcaRuntimeService,
  authorBot: Bot | null
): Promise<ConsolidationModelRoute> {
  if (authorBot) {
    const policy = await loadEffectiveModelPolicyForBot(runtime, authorBot).catch(() => null)
    if (!policy || policy.departmentsUnavailable) {
      return { ok: false, reason: 'budget_locked' }
    }
    const budget = await evaluateLayeredBotBudgetStatus({
      bot: authorBot,
      companyPolicy: policy.company,
      departments: policy.departments,
      departmentsUnavailable: policy.departmentsUnavailable,
      allBots: runtime.bots.list(),
      effectiveBudget: policy.effective.budget
    })
    if (budget.hardLocked) {
      return { ok: false, reason: 'budget_locked' }
    }
    try {
      const route = await resolveBotModelRouteRuntime(
        runtime,
        authorBot,
        CONSOLIDATION_ROUTE_REQUEST
      )
      if (route.decision.cappedByBudget) {
        return { ok: false, reason: 'budget_locked' }
      }
      if (route.decision.providerId && route.decision.model) {
        return {
          ok: true,
          providerId: route.decision.providerId,
          modelId: route.decision.model,
          agent: route.decision.agent,
          tier: route.decision.tier
        }
      }
      return { ok: false, reason: 'no_model' }
    } catch {
      return { ok: false, reason: 'no_model' }
    }
  }
  try {
    const [company, fullCatalog] = await Promise.all([
      readCompanyModelPolicy(),
      buildPelagoModelCatalog(runtime, { includeExcluded: true })
    ])
    const effective = resolveEffectiveModelPolicy({ company, departmentChain: [], bot: undefined })
    const budget = await evaluateLayeredBotBudgetStatus({
      bot: null,
      companyPolicy: company,
      departments: [],
      departmentsUnavailable: false,
      allBots: [],
      effectiveBudget: effective.budget
    })
    if (budget.hardLocked) {
      return { ok: false, reason: 'budget_locked' }
    }
    const entries = fullCatalog.entries.filter((e) => e.tier !== 'excluded')
    const decision = resolveModelRoute(
      { ...CONSOLIDATION_ROUTE_REQUEST, fallbackAgent: 'pelago-direct' },
      effective,
      entries
    )
    if (decision.cappedByBudget) {
      return { ok: false, reason: 'budget_locked' }
    }
    if (decision.providerId && decision.model) {
      return {
        ok: true,
        providerId: decision.providerId,
        modelId: decision.model,
        agent: decision.agent,
        tier: decision.tier
      }
    }
    return { ok: false, reason: 'no_model' }
  } catch {
    return { ok: false, reason: 'no_model' }
  }
}

export async function invokeCombatMemoryDistiller(input: {
  runtime: OrcaRuntimeService
  authorBot: Bot | null
  route: Extract<ConsolidationModelRoute, { ok: true }>
  systemPrompt: string
  userPrompt: string
}): Promise<string> {
  const { runtime, authorBot, route, systemPrompt, userPrompt } = input
  const service = getHostModelFabricService()
  service.setBotResolver((id) => runtime.bots.list().find((b) => b.id === id))
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort('combat-memory-timeout'), CONSOLIDATION_TIMEOUT_MS)
  timer.unref?.()
  const syntheticSessionId = `pelago-combat-memory-${randomUUID().slice(0, 8)}`
  let rawReply = ''
  try {
    let res: Awaited<ReturnType<typeof service.completeIrText>> | null = null
    let lastErr: unknown = null
    for (let attempt = 1; attempt <= MAX_CONSOLIDATION_ATTEMPTS; attempt += 1) {
      if (controller.signal.aborted) {
        break
      }
      try {
        const candidate = await service.completeIrText(
          {
            sessionId: syntheticSessionId,
            ...(authorBot ? { botId: authorBot.id } : {}),
            agent: route.agent,
            selection: { providerId: route.providerId, modelId: route.modelId },
            tier: route.tier,
            routingSource: 'policy',
            taskKind: 'tidy_up',
            routingReason: 'Combat memory consolidation',
            explicit: false,
            signal: controller.signal
          },
          {
            model: route.modelId,
            system: [systemPrompt],
            messages: [{ role: 'user', parts: [{ kind: 'text', text: userPrompt }] }],
            tools: [],
            maxTokens: CONSOLIDATION_MAX_TOKENS,
            stream: false
          }
        )
        res = candidate
        rawReply = candidate.text ?? ''
        if (rawReply.trim().length > 0) {
          break
        }
      } catch (err) {
        lastErr = err
        const errMsg = err instanceof Error ? err.message : String(err)
        if (
          controller.signal.aborted ||
          /budget/i.test(errMsg) ||
          attempt >= MAX_CONSOLIDATION_ATTEMPTS
        ) {
          throw err
        }
      }
    }
    if (!res) {
      throw lastErr ?? new Error('Combat memory distillation failed.')
    }
    const resolvedProviderId = res.providerId || route.providerId
    const resolvedModelId = res.modelId || route.modelId
    const provider = await getHostModelFabricProviderStore()
      .getProvider(resolvedProviderId)
      .catch(() => null)
    const entry = provider?.models.find((m) => m.id.toLowerCase() === resolvedModelId.toLowerCase())
    const isFreeLocal = isLocalModelFabricProvider(provider) && !hasExplicitModelPricing(entry)
    const usage = res.usage
    const hasMeasuredUsage = Boolean(
      usage && (usage.inputTokens > 0 || usage.outputTokens > 0 || (usage.cacheReadTokens ?? 0) > 0)
    )
    const reportedCostUsd = isFreeLocal
      ? 0
      : hasMeasuredUsage
        ? computeProviderModelCostUsd(entry, provider?.protocol, {
            inputTokens: usage!.inputTokens,
            outputTokens: usage!.outputTokens,
            cacheReadTokens: usage!.cacheReadTokens ?? 0,
            cacheCreationTokens: usage!.cacheCreationTokens ?? 0
          })
        : undefined
    await recordSubrunModelUsageSafe({
      bot: authorBot,
      fallbackBotId: '__pelago_memory__',
      sessionId: syntheticSessionId,
      agent: route.agent,
      providerId: resolvedProviderId,
      model: resolvedModelId,
      tier: route.tier,
      billingKindOverride: isFreeLocal ? 'local' : 'api',
      ...(reportedCostUsd !== undefined ? { reportedCostUsd } : {}),
      ...(hasMeasuredUsage && usage
        ? {
            measuredUsage: {
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
              cacheReadTokens: usage.cacheReadTokens ?? 0,
              cacheCreationTokens: usage.cacheCreationTokens ?? 0
            }
          }
        : {}),
      inputChars: userPrompt.length,
      outputChars: rawReply.length,
      isOwner: true,
      routingSource: 'policy',
      taskKind: 'tidy_up'
    }).catch(() => undefined)
    return rawReply
  } finally {
    clearTimeout(timer)
  }
}
