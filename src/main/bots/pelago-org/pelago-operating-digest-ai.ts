// AI executive summary execution helper for host-side Pelago Operating Digests (policy-gated, fenced, scrubbed, metered).
import { randomUUID } from 'node:crypto'
import type { Bot } from '../../../shared/bot-types'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import { resolveEffectiveModelPolicy } from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import type {
  PelagoDigestPeriod,
  PelagoOperatingDigestResult
} from '../../../shared/ztc-bots/pelago-operating-digest'
import type {
  PelagoDigestFallbackReason,
  PelagoDigestLocale
} from '../../../shared/ztc-bots/pelago-operating-digest-rpc'
import { resolveActiveOrgOperatorBot } from '../../../shared/ztc-bots/pelago-org-tree'
import { getHostModelFabricProviderStore } from '../../model-fabric/model-fabric-provider-store'
import { getHostModelFabricService } from '../../model-fabric/model-fabric-runtime-service'
import {
  computeProviderModelCostUsd,
  hasExplicitModelPricing,
  isLocalModelFabricProvider
} from '../../model-fabric/model-fabric-usage-costing'
import { scrubDirectToolText } from '../../pelago-direct/pelago-direct-output-sanitizer'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { evaluateLayeredBotBudgetStatus } from '../pelago-model-routing/pelago-layered-budget'
import { buildPelagoModelCatalog } from '../pelago-model-routing/pelago-model-catalog-aggregator'
import { readCompanyModelPolicy } from '../pelago-model-routing/pelago-model-registry-store'
import { resolveModelRoute } from '../pelago-model-routing/pelago-model-router'
import {
  loadEffectiveModelPolicyForBot,
  resolveBotModelRouteRuntime
} from '../pelago-model-routing/pelago-model-router-runtime'
import { sanitizeUntrustedSubrunText } from '../pelago-model-routing/pelago-model-subrun-io'
import { recordSubrunModelUsageSafe } from '../pelago-model-routing/pelago-model-usage-recorder'
import { buildPelagoPipelineDirectSystemPrompt } from '../pelago-pipelines/pelago-pipeline-direct-persona'
import type { HostOperatingDigestSnapshot } from './pelago-operating-digest-context'
import { buildOperatingDigestPromptPacket } from './pelago-operating-digest-prompt'

const AI_DIGEST_TIMEOUT_MS = 60_000
const AI_DIGEST_MAX_TOKENS = 4_096
const MAX_AI_DIGEST_ATTEMPTS = 2
const MAX_AI_NARRATIVE_CHARS = 2_400
const BIDI_OR_INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g
const MD_IMAGE_RE = /!\[([^\]]*)\]\([^)]*\)/g
const MD_LINK_RE = /\[([^\]]+)\]\([^)]*\)/g
const HTML_TAG_RE = /<[^>]+>/g

export type DigestAiSynthesisResult =
  | { ok: true; narrative: string; authorBot: Bot | null; modelLabel: string }
  | { ok: false; reason: PelagoDigestFallbackReason; authorBot: Bot | null }

/** Strips markdown images, disguised links, raw HTML/Feishu tags, and invisible BiDi control chars from AI output. */
export function sanitizeDigestMarkdown(raw: string, secrets: readonly string[]): string {
  const scrubbed = scrubDirectToolText(sanitizeUntrustedSubrunText(raw), secrets)
  return sliceAtCodeUnitLimit(
    scrubbed
      .replace(BIDI_OR_INVISIBLE_RE, '')
      .replace(MD_IMAGE_RE, '$1')
      .replace(MD_LINK_RE, '$1')
      .replace(HTML_TAG_RE, '')
      .trim(),
    MAX_AI_NARRATIVE_CHARS
  )
}

function mapDecisionToRoute(decision: {
  cappedByBudget?: boolean
  providerId?: string
  model?: string
  agent: Bot['agent']
  tier: 'economy' | 'balanced' | 'frontier'
}):
  | { ok: true; providerId: string; modelId: string; agent: Bot['agent']; tier: 'economy' | 'balanced' | 'frontier' }
  | { ok: false; reason: PelagoDigestFallbackReason } {
  if (decision.cappedByBudget) {
    return { ok: false, reason: 'budget_locked' }
  }
  if (decision.providerId && decision.model) {
    return { ok: true, providerId: decision.providerId, modelId: decision.model, agent: decision.agent, tier: decision.tier }
  }
  return { ok: false, reason: 'no_model' }
}

const DIGEST_ROUTE_REQUEST = {
  taskKind: 'report_upward' as const,
  specialty: 'writing' as const,
  requiresTools: false,
  allowHttpDirect: true,
  actsForOwner: true,
  budgetHardLocked: false
}

async function resolvePolicyGatedDigestRoute(runtime: OrcaRuntimeService, authorBot: Bot | null) {
  if (authorBot) {
    const policy = await loadEffectiveModelPolicyForBot(runtime, authorBot).catch(() => null)
    if (!policy || policy.departmentsUnavailable) {
      return { ok: false as const, reason: 'budget_locked' as const }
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
      return { ok: false as const, reason: 'budget_locked' as const }
    }
    try {
      const route = await resolveBotModelRouteRuntime(runtime, authorBot, DIGEST_ROUTE_REQUEST)
      return mapDecisionToRoute(route.decision)
    } catch {
      return { ok: false as const, reason: 'no_model' as const }
    }
  }

  // No active bots yet: still strictly enforce Company Model Policy (maxTier, excluded, allowedAgents, budget).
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
      return { ok: false as const, reason: 'budget_locked' as const }
    }
    const entries = fullCatalog.entries.filter((e) => e.tier !== 'excluded')
    return mapDecisionToRoute(
      resolveModelRoute({ ...DIGEST_ROUTE_REQUEST, fallbackAgent: 'pelago-direct' }, effective, entries)
    )
  } catch {
    return { ok: false as const, reason: 'no_model' as const }
  }
}

export async function synthesizeExecutiveDigestNarrative(args: {
  runtime: OrcaRuntimeService
  period: PelagoDigestPeriod
  locale: PelagoDigestLocale
  snapshot: HostOperatingDigestSnapshot
  digest: Pick<PelagoOperatingDigestResult, 'stats' | 'problems'>
}): Promise<DigestAiSynthesisResult> {
  const { runtime, period, locale, snapshot, digest } = args
  // Graceful fallback: active Chief -> active Dept Head/Lead -> active Employee -> Charter (ONLY for 0-bot workspaces).
  // Refuse AI spend whenever bots exist and ALL of them are paused.
  const operator = resolveActiveOrgOperatorBot(snapshot.bots, snapshot.departments)
  if (operator.roleKind === 'all_paused') {
    return { ok: false, reason: 'chief_paused', authorBot: null }
  }
  const authorBot = operator.bot
  const route = await resolvePolicyGatedDigestRoute(runtime, authorBot)
  if (!route.ok) {
    return { ok: false, reason: route.reason, authorBot }
  }

  const prompt = buildOperatingDigestPromptPacket({ period, locale, snapshot, digest })
  const systemPrompt = authorBot
    ? await buildPelagoPipelineDirectSystemPrompt({
        run: {
          provenance: 'owner',
          actsForOwner: true,
          triggerKind: 'owner',
          cursor: { completedNodeIds: [], loopIterations: {}, totalStepExecutions: 0 },
          initiatedByBotId: null
        },
        node: {
          personaMode: 'inherit',
          outputMode: 'text',
          title: period === 'daily' ? 'Daily briefing' : 'Weekly briefing'
        },
        bot: authorBot,
        departments: snapshot.departments,
        vaultSecrets: snapshot.secrets
      })
    : ['You are the Chief of Staff of a company of AI employees. Write short, factual briefings in plain words.']

  const svc = getHostModelFabricService()
  svc.setBotResolver((id) => runtime.bots.list().find((b) => b.id === id))
  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(new Error('Operating digest AI generation timed out')),
    AI_DIGEST_TIMEOUT_MS
  )
  timer.unref?.()
  const syntheticSessionId = `digest-${period}-${randomUUID().slice(0, 12)}`
  try {
    let result: Awaited<ReturnType<typeof svc.completeIrText>> | null = null
    let cleanText = ''
    let lastError: unknown = null
    for (let attempt = 1; attempt <= MAX_AI_DIGEST_ATTEMPTS; attempt += 1) {
      if (controller.signal.aborted) {
        break
      }
      try {
        const candidate = await svc.completeIrText(
          {
            sessionId: syntheticSessionId,
            ...(authorBot ? { botId: authorBot.id } : {}),
            agent: route.agent,
            selection: { providerId: route.providerId, modelId: route.modelId },
            tier: route.tier,
            routingSource: 'policy',
            taskKind: 'report_upward',
            routingReason: `Operating digest (${period})`,
            explicit: false,
            signal: controller.signal
          },
          {
            model: route.modelId,
            system: systemPrompt,
            messages: [{ role: 'user', parts: [{ kind: 'text', text: prompt }] }],
            tools: [],
            maxTokens: AI_DIGEST_MAX_TOKENS,
            stream: false
          }
        )
        const cleaned = sanitizeDigestMarkdown(candidate.text, snapshot.secrets)
        result = candidate
        cleanText = cleaned
        if (cleaned.length >= 16) {
          break
        }
      } catch (err) {
        lastError = err
        const errMsg = err instanceof Error ? err.message : String(err)
        if (controller.signal.aborted || /budget/i.test(errMsg)) {
          throw err
        }
        if (attempt >= MAX_AI_DIGEST_ATTEMPTS) {
          throw err
        }
      }
    }
    if (!result) {
      throw lastError ?? new Error('Operating digest AI generation failed.')
    }
    const resolvedProviderId = result.providerId || route.providerId
    const resolvedModelId = result.modelId || route.modelId
    const provider = await getHostModelFabricProviderStore()
      .getProvider(resolvedProviderId)
      .catch(() => null)
    const entry = provider?.models.find((m) => m.id.toLowerCase() === resolvedModelId.toLowerCase())
    const isFreeLocal = isLocalModelFabricProvider(provider) && !hasExplicitModelPricing(entry)
    const usage = result.usage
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
      fallbackBotId: '__pelago_digest__',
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
      inputChars: prompt.length,
      outputChars: cleanText.length,
      isOwner: true,
      routingSource: 'policy',
      taskKind: 'report_upward'
    }).catch(() => undefined)
    if (cleanText.length < 16) {
      return { ok: false, reason: 'llm_error', authorBot }
    }
    return {
      ok: true,
      narrative: cleanText,
      authorBot,
      modelLabel: `${resolvedProviderId}/${resolvedModelId}`
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (controller.signal.aborted || /timed out|abort/i.test(msg)) {
      return { ok: false, reason: 'timeout', authorBot }
    }
    if (/budget/i.test(msg)) {
      return { ok: false, reason: 'budget_locked', authorBot }
    }
    return { ok: false, reason: 'llm_error', authorBot }
  } finally {
    clearTimeout(timer)
  }
}
