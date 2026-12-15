// Reasoning effort parser & context-window usage estimator for Pelago Direct turns.
import type { AgentSessionContextUsage } from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import {
  hasAnyIrUsage,
  type ModelFabricIrReasoningEffort,
  type ModelFabricIrUsage
} from '../model-fabric/model-fabric-ir-types'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'

const VALID_REASONING_EFFORTS = new Set<ModelFabricIrReasoningEffort>([
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max'
])

/** Parses a session `effort` option into a canonical Model Fabric `reasoningEffort` value. */
export function parseDirectReasoningEffort(
  raw: string | undefined
): ModelFabricIrReasoningEffort | undefined {
  const normalized = raw?.trim().toLowerCase()
  if (!normalized || !VALID_REASONING_EFFORTS.has(normalized as ModelFabricIrReasoningEffort)) {
    return undefined
  }
  return normalized as ModelFabricIrReasoningEffort
}

/** Sensible context-window fallback when a provider entry does not declare `contextWindow`. */
export function defaultDirectContextWindowTokens(modelId: string): number {
  const lower = modelId.trim().toLowerCase()
  if (/(?:^|[/:_-])gemini-(?:1\.5|2|3)/.test(lower)) {
    return 1_000_000
  }
  if (/(?:^|[/:_-])gpt-4\.1/.test(lower)) {
    return 1_047_576
  }
  if (
    /(?:^|[/:_-])(?:claude-|gpt-5|o1|o3|o4)/.test(lower) ||
    lower.includes('claude-sonnet') ||
    lower.includes('claude-opus') ||
    lower.includes('claude-haiku')
  ) {
    return 200_000
  }
  return 128_000
}

/** Resolves the active model's context window from the Model Fabric store or family defaults. */
export async function resolveDirectContextWindowTokens(
  providerId: string,
  modelId: string,
  store?: Pick<ModelFabricRuntimeService['store'], 'listProviders'>
): Promise<number> {
  if (store) {
    try {
      const snapshot = await store.listProviders()
      const provider = snapshot.providers.find((p) => p.id === providerId)
      const lower = modelId.trim().toLowerCase()
      const entry = provider?.models.find((m) => m.id.trim().toLowerCase() === lower)
      if (entry?.contextWindow && entry.contextWindow > 0) {
        return entry.contextWindow
      }
    } catch {
      // Fall back to family defaults on transient store errors.
    }
  }
  return defaultDirectContextWindowTokens(modelId)
}

/** Converts one iteration's Model Fabric usage into an `AgentSessionContextUsage` estimate. */
export function buildDirectContextUsage(
  usage: ModelFabricIrUsage,
  windowTokens: number,
  capturedAt = Date.now()
): AgentSessionContextUsage | undefined {
  if (!hasAnyIrUsage(usage) || !Number.isFinite(windowTokens) || windowTokens <= 0) {
    return undefined
  }
  return {
    window: { tokens: windowTokens, capturedAt },
    used: {
      kind: 'estimate',
      usage: {
        inputTokens: Math.max(0, usage.inputTokens),
        cacheCreationInputTokens: Math.max(0, usage.cacheCreationTokens),
        cacheReadInputTokens: Math.max(0, usage.cacheReadTokens),
        outputTokens: Math.max(0, usage.outputTokens)
      },
      capturedAt
    }
  }
}
