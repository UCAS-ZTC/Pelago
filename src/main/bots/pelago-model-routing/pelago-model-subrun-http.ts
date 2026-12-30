// Zero-CLI in-process Model Fabric HTTP fast paths for `--no-tools` subruns & Tier 3 checkpoints.
import {
  buildEmptyAnswerErrorText,
  EMPTY_ANSWER_CONTINUATION_PROMPT,
  hasVisibleAnswerText
} from '../../../shared/agent-session/lifecycle/empty-answer-guard'
import { randomUUID } from 'node:crypto'
import type { ModelFabricSelection } from '../../../shared/model-fabric/model-fabric-schemas'
import { inlineUntrusted } from '../../../shared/quoted-text-fence'
import { sliceAtCodeUnitLimit } from '../../../shared/text/surrogate-safe-text-slice'
import { resolveModelClassification } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import {
  compareRoutableTiers,
  isFailClosedLocked
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import {
  PELAGO_ROUTABLE_TIERS,
  type PelagoRoutableTier
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { getHostModelFabricService } from '../../model-fabric/model-fabric-runtime-service'
import { isLocalModelFabricProvider } from '../../model-fabric/model-fabric-usage-costing'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { isBotBudgetHardLocked } from './pelago-model-budget'
import {
  readCompanyModelPolicy,
  readModelCatalogOverrides
} from './pelago-model-registry-store'
import type { ModelRouteResolution } from './pelago-model-router'
import { sanitizeUntrustedSubrunText } from './pelago-model-subrun-io'
import type { BotModelSubrunInput } from './pelago-model-subrun-slots'

export function formatSubrunModelTag(
  decision: Pick<ModelRouteResolution, 'agent' | 'providerId' | 'model'>
): string {
  const scope = decision.providerId ? `${decision.agent}@${decision.providerId}` : decision.agent
  return `${scope}${decision.model ? `/${decision.model}` : ''}`
}

export async function settleSubrunAttempt(args: {
  runtime: OrcaRuntimeService
  input: BotModelSubrunInput
  decision: ModelRouteResolution
  contextBlock: string | null
  sessionId: string
  timeoutMs: number
  signal?: AbortSignal
  routingSource?: 'user' | 'bot-self' | 'fallback' | 'escalation'
  launchSession?: () => Promise<void>
  waitAndStop: () => Promise<{
    status: 'completed' | 'failed' | 'timeout' | 'canceled'
    summary: string
    modifiedFiles: string[]
  }>
}): Promise<{
  status: 'completed' | 'failed' | 'timeout' | 'canceled'
  summary: string
  modifiedFiles: string[]
}> {
  if (args.signal?.aborted) {
    return { status: 'canceled', summary: 'Canceled by caller.', modifiedFiles: [] }
  }
  if (isDirectHttpSubrunEligible(args.input, args.decision)) {
    return runDirectHttpSubrun({
      runtime: args.runtime,
      input: args.input,
      decision: args.decision,
      contextBlock: args.contextBlock,
      sessionId: args.sessionId,
      timeoutMs: args.timeoutMs,
      signal: args.signal,
      routingSource: args.routingSource
    })
  }
  if (args.launchSession) {
    await args.launchSession()
  }
  return args.waitAndStop()
}

export function isDirectHttpSubrunEligible(
  input: Pick<BotModelSubrunInput, 'requiresTools'>,
  decision: Pick<ModelRouteResolution, 'providerId' | 'model'>
): decision is Pick<ModelRouteResolution, 'providerId' | 'model'> & {
  providerId: string
  model: string
} {
  return input.requiresTools === false && Boolean(decision.providerId && decision.model)
}

export async function runDirectHttpSubrun(args: {
  runtime: OrcaRuntimeService
  input: BotModelSubrunInput
  decision: ModelRouteResolution & { providerId: string; model: string }
  contextBlock: string | null
  sessionId: string
  timeoutMs: number
  signal?: AbortSignal
  routingSource?: 'user' | 'bot-self' | 'fallback' | 'escalation'
}): Promise<{ status: 'completed' | 'failed' | 'timeout' | 'canceled'; summary: string; modifiedFiles: [] }> {
  const { runtime, input, decision, contextBlock, sessionId, timeoutMs } = args
  const safeCwd = input.cwd?.trim()
  const parts = [
    contextBlock,
    safeCwd ? `[Requested working directory: ${inlineUntrusted(safeCwd, 300)}]` : null,
    input.prompt
  ].filter((v): v is string => Boolean(v))

  const controller = new AbortController()
  let timedOut = false
  let canceled = Boolean(args.signal?.aborted)
  const onExternalAbort = (): void => {
    canceled = true
    controller.abort(args.signal?.reason ?? new Error('Canceled by caller.'))
  }
  if (canceled) {
    return { status: 'canceled', summary: 'Canceled by caller.', modifiedFiles: [] }
  }
  args.signal?.addEventListener('abort', onExternalAbort, { once: true })
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new Error('Direct HTTP model subtask timed out.'))
  }, timeoutMs)

  try {
    const svc = getHostModelFabricService()
    svc.setBotResolver((botId) => runtime.bots.list().find((b) => b.id === botId))
    const selection: ModelFabricSelection = {
      providerId: decision.providerId,
      modelId: decision.model
    }
    const basePromptText = parts.join('\n\n')
    let clean = ''
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      const promptParts =
        attempt === 1
          ? [{ kind: 'text' as const, text: basePromptText }]
          : [
              { kind: 'text' as const, text: basePromptText },
              { kind: 'text' as const, text: EMPTY_ANSWER_CONTINUATION_PROMPT }
            ]
      const result = await svc.completeIrText(
        {
          sessionId: attempt === 1 ? sessionId : `${sessionId}:retry`,
          botId: input.bot.id,
          agent: decision.agent,
          selection,
          tier: decision.tier,
          routingSource: args.routingSource ?? (input.isOwner ? 'user' : 'bot-self'),
          explicit: true,
          signal: controller.signal
        },
        {
          model: decision.model,
          system: [],
          messages: [{ role: 'user', parts: promptParts }],
          tools: [],
          stream: false
        }
      )
      clean = sanitizeUntrustedSubrunText(result.text)
      if (hasVisibleAnswerText(clean)) {
        break
      }
    }
    if (!hasVisibleAnswerText(clean)) {
      return { status: 'failed', summary: buildEmptyAnswerErrorText(false), modifiedFiles: [] }
    }
    const summary = clean.length <= 3_500 ? clean : `${sliceAtCodeUnitLimit(clean, 3_500).trim()}…`
    return { status: 'completed', summary, modifiedFiles: [] }
  } catch (error) {
    if (canceled) {
      return { status: 'canceled', summary: 'Canceled by caller.', modifiedFiles: [] }
    }
    if (timedOut) {
      return {
        status: 'timeout',
        summary: 'Direct HTTP model subtask timed out.',
        modifiedFiles: []
      }
    }
    const raw = error instanceof Error ? error.message : 'Direct HTTP model subtask failed.'
    return { status: 'failed', summary: sanitizeUntrustedSubrunText(raw), modifiedFiles: [] }
  } finally {
    clearTimeout(timer)
    args.signal?.removeEventListener('abort', onExternalAbort)
  }
}

/**
 * Picks the lightest enabled ready local/cloud Model Fabric model (`economy` -> `balanced` -> `frontier`)
 * that company `maxTier` and the caller's `allowedTiers` both permit. Returns null when none is permitted
 * or the excluded-model overrides cannot be read, so callers keep their zero-token fallback.
 */
export async function tryRunHandoffCheckpointViaModelFabric(
  prompt: string,
  signal: AbortSignal,
  options?: { botId?: string; allowedTiers?: readonly PelagoRoutableTier[] }
): Promise<{ text: string; modelUsed: string } | null> {
  if (signal.aborted) {
    return null
  }
  try {
    const svc = getHostModelFabricService()
    const [snapshot, overrides, companyPolicy] = await Promise.all([
      svc.store.listProviders(),
      readModelCatalogOverrides(),
      readCompanyModelPolicy()
    ])
    const budgetLocked =
      options?.botId && companyPolicy?.budget
        ? await isBotBudgetHardLocked(options.botId, companyPolicy.budget)
        : false
    const companyMaxTier: PelagoRoutableTier =
      budgetLocked || isFailClosedLocked(companyPolicy)
        ? 'economy'
        : (companyPolicy?.maxTier ?? 'frontier')
    const allowedTiers = PELAGO_ROUTABLE_TIERS.filter(
      (tier) =>
        compareRoutableTiers(tier, companyMaxTier) <= 0 &&
        (options?.allowedTiers?.includes(tier) ?? true)
    )
    const readyProviders = snapshot.providers
      .filter(
        (p) =>
          p.enabled &&
          p.models.length > 0 &&
          (p.authHeaderMode === 'none' || p.keys.some((k) => k.enabled))
      )
      .toSorted(
        (a, b) => (isLocalModelFabricProvider(a) ? 0 : 1) - (isLocalModelFabricProvider(b) ? 0 : 1)
      )
    if (readyProviders.length === 0) {
      return null
    }
    const agent = 'pelago-direct' as const
    let chosen: { providerId: string; modelId: string; tier: PelagoRoutableTier } | null = null
    for (const tierPref of allowedTiers) {
      for (const provider of readyProviders) {
        const isLocal = isLocalModelFabricProvider(provider)
        const hit = provider.models.find((m) => {
          if (m.enabled === false || !m.id.trim()) {
            return false
          }
          const resolved = resolveModelClassification(agent, m.id, overrides, provider.id, {
            ...(m.tier ? { tier: m.tier } : {}),
            billingKind: isLocal ? 'local' : 'api'
          })
          return resolved.tier !== 'excluded' && resolved.tier === tierPref
        })
        if (hit) {
          chosen = { providerId: provider.id, modelId: hit.id, tier: tierPref }
          break
        }
      }
      if (chosen) {
        break
      }
    }
    if (!chosen || signal.aborted) {
      return null
    }
    const res = await svc.completeIrText(
      {
        sessionId: `pelago-ckpt:${randomUUID()}`,
        ...(options?.botId ? { botId: options.botId } : {}),
        agent,
        selection: { providerId: chosen.providerId, modelId: chosen.modelId },
        tier: chosen.tier,
        routingSource: 'checkpoint',
        explicit: true,
        signal
      },
      {
        model: chosen.modelId,
        system: [],
        messages: [{ role: 'user', parts: [{ kind: 'text', text: prompt }] }],
        tools: [],
        stream: false
      }
    )
    const text = res.text.trim()
    return text ? { text, modelUsed: `${res.providerId}/${res.modelId}` } : null
  } catch {
    return null
  }
}
