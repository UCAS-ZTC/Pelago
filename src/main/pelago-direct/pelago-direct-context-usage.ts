// Reasoning effort parser, model capability/context-window resolver & usage calibration for Pelago Direct.
import type { AgentSessionContextUsage } from '../../shared/agent-session/conversation-context/agent-session-context-usage'
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from '../../shared/model-fabric/model-fabric-schemas'
import {
  hasAnyIrUsage,
  type ModelFabricIrReasoningEffort,
  type ModelFabricIrUsage
} from '../model-fabric/model-fabric-ir-types'
import { isLikelyOllamaEndpoint } from '../model-fabric/model-fabric-ollama-probe'
import type { ModelFabricRuntimeService } from '../model-fabric/model-fabric-runtime-service'
import { isLocalModelFabricProvider } from '../model-fabric/model-fabric-usage-costing'

export {
  clearSessionCalibrationState,
  createInitialCalibrationState,
  decideDirectAutoCompaction,
  estimateCalibratedContextTokens,
  getSessionCalibrationState,
  invalidateMeasuredAnchorAfterL1Clearing,
  isCrossModelFamily,
  markCompactionExecuted,
  modelTokenizerFamily,
  recordMeasuredUsageCalibration,
  resetSessionCalibrationStatesForTests,
  setSessionCalibrationState,
  thrashReArmGrowthTokens,
  thrashReArmThresholdTokens,
  wireToEstimateRatio,
  type DirectCalibratedTokenEstimate,
  type DirectCompactionDecision,
  type DirectCompactionDecisionReason,
  type DirectCompactionThrashPhase,
  type DirectUsageCalibrationState
} from './pelago-direct-usage-calibration'

/** Threshold (inclusive) at or below which Pelago Direct switches to compact on-demand tool loading. */
export const COMPACT_TOOLS_CONTEXT_THRESHOLD_TOKENS = 32_768

/** Authorized tool count above which Pelago Direct auto-enables compact mode regardless of context window. */
export const COMPACT_TOOLS_COUNT_THRESHOLD = 28

/** Returns whether compact on-demand tool loading should be active for this turn. */
export function shouldEnableCompactToolsMode(
  contextProfile: Pick<DirectModelContextProfile, 'compactToolsMode'>,
  authorizedToolCount: number
): boolean {
  return (
    authorizedToolCount > 0 &&
    (contextProfile.compactToolsMode || authorizedToolCount > COMPACT_TOOLS_COUNT_THRESHOLD)
  )
}

const VALID_REASONING_EFFORTS = new Set<ModelFabricIrReasoningEffort>([
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max'
])

const LOCAL_MODEL_ID_HINT_RE =
  /(?:^|\/)(?:ollama|lmstudio|local)\/|:local$|(?:^|[/:_-])(?:llama2|llama3(?:\.[123])?|llama4|qwen2(?:\.5)?|qwen3|qwq|deepseek-r1|deepseek-coder|gemma2?|gemma3|phi3|phi4|mistral|mixtral|codellama|tinyllama|smollm|starcoder|yi|vicuna|orca-mini|nomic):/i
const TINY_LOCAL_PARAM_RE = /:(?:0\.5|1|1\.5|1\.7|2|3|4)b(?:[-_]|$)/i
const LOCAL_8K_FAMILY_RE =
  /(?:^|[/:_-])(?:llama2|llama3(?!\.[123])|gemma(?!3)|gemma2|phi3|codellama|tinyllama|smollm|mistral(?!-nemo|-large|-small))/i
const LOCAL_32K_FAMILY_RE =
  /(?:^|[/:_-])(?:qwen2\.5|qwen3|deepseek-r1|mistral-nemo|gemma3|phi4|llama3\.[123])/i

export type DirectModelContextProfile = {
  contextWindowTokens: number
  source: 'configured' | 'family-default' | 'local-default'
  isLocalProvider: boolean
  isOllamaEndpoint: boolean
  /** `false` means explicitly configured/probed chat-only; `true` confirmed; `'unknown'` try tools with fallback. */
  supportsTools: boolean | 'unknown'
  compactToolsMode: boolean
}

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
export function defaultDirectContextWindowTokens(
  modelId: string,
  options: { isLocalProvider?: boolean } = {}
): number {
  const lower = modelId.trim().toLowerCase()
  const localHint = options.isLocalProvider === true || LOCAL_MODEL_ID_HINT_RE.test(lower)
  if (!localHint) {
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
  if (LOCAL_8K_FAMILY_RE.test(lower)) {
    return 8_192
  }
  if (LOCAL_32K_FAMILY_RE.test(lower)) {
    return TINY_LOCAL_PARAM_RE.test(lower) ? 16_384 : 32_768
  }
  return TINY_LOCAL_PARAM_RE.test(lower) ? 8_192 : 16_384
}

/** Resolves the active model's context window, locality, tool capability & compact-tool profile. */
export async function resolveDirectContextProfile(
  providerId: string,
  modelId: string,
  store?: Pick<ModelFabricRuntimeService['store'], 'listProviders'>
): Promise<DirectModelContextProfile> {
  if (store) {
    try {
      const snapshot = await store.listProviders()
      if (providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
        const group = snapshot.routeGroups.find((g) => g.id === modelId)
        if (group && group.targets.length > 0) {
          const memberProfiles: DirectModelContextProfile[] = []
          for (const target of group.targets) {
            if (target.enabled === false) {
              continue
            }
            const prov = snapshot.providers.find((p) => p.id === target.providerId && p.enabled)
            if (!prov) {
              continue
            }
            const isLocal = isLocalModelFabricProvider(prov)
            const isOllama = isLikelyOllamaEndpoint(prov)
            const lower = target.modelId.trim().toLowerCase()
            const entry = prov.models.find((m) => m.id.trim().toLowerCase() === lower)
            const configured = entry?.contextWindow && entry.contextWindow > 0 ? entry.contextWindow : null
            const contextWindowTokens =
              configured ?? defaultDirectContextWindowTokens(target.modelId, { isLocalProvider: isLocal })
            memberProfiles.push({
              contextWindowTokens,
              source: configured ? 'configured' : isLocal ? 'local-default' : 'family-default',
              isLocalProvider: isLocal,
              isOllamaEndpoint: isOllama,
              supportsTools: entry?.supportsTools ?? 'unknown',
              compactToolsMode: contextWindowTokens <= COMPACT_TOOLS_CONTEXT_THRESHOLD_TOKENS
            })
          }
          if (memberProfiles.length > 0) {
            const minWindow = Math.min(...memberProfiles.map((p) => p.contextWindowTokens))
            const allNoTools = memberProfiles.every((p) => p.supportsTools === false)
            const allTools = memberProfiles.every((p) => p.supportsTools === true)
            const anyLocal = memberProfiles.some((p) => p.isLocalProvider)
            const anyOllama = memberProfiles.some((p) => p.isOllamaEndpoint)
            return {
              contextWindowTokens: minWindow,
              source: memberProfiles.some((p) => p.source === 'configured')
                ? 'configured'
                : anyLocal
                  ? 'local-default'
                  : 'family-default',
              isLocalProvider: anyLocal,
              isOllamaEndpoint: anyOllama,
              supportsTools: allNoTools ? false : allTools ? true : 'unknown',
              compactToolsMode: minWindow <= COMPACT_TOOLS_CONTEXT_THRESHOLD_TOKENS
            }
          }
        }
      }
      const provider = snapshot.providers.find((p) => p.id === providerId)
      if (provider) {
        const isLocal = isLocalModelFabricProvider(provider)
        const isOllama = isLikelyOllamaEndpoint(provider)
        const lower = modelId.trim().toLowerCase()
        const entry = provider.models.find((m) => m.id.trim().toLowerCase() === lower)
        const configured = entry?.contextWindow && entry.contextWindow > 0 ? entry.contextWindow : null
        const contextWindowTokens =
          configured ?? defaultDirectContextWindowTokens(modelId, { isLocalProvider: isLocal })
        return {
          contextWindowTokens,
          source: configured ? 'configured' : isLocal ? 'local-default' : 'family-default',
          isLocalProvider: isLocal,
          isOllamaEndpoint: isOllama,
          supportsTools: entry?.supportsTools ?? 'unknown',
          compactToolsMode: contextWindowTokens <= COMPACT_TOOLS_CONTEXT_THRESHOLD_TOKENS
        }
      }
    } catch {
      // Fall back to family defaults on transient store errors.
    }
  }
  const localHint = LOCAL_MODEL_ID_HINT_RE.test(modelId.trim().toLowerCase())
  const contextWindowTokens = defaultDirectContextWindowTokens(modelId, {
    isLocalProvider: localHint
  })
  return {
    contextWindowTokens,
    source: localHint ? 'local-default' : 'family-default',
    isLocalProvider: localHint,
    isOllamaEndpoint: false,
    supportsTools: 'unknown',
    compactToolsMode: contextWindowTokens <= COMPACT_TOOLS_CONTEXT_THRESHOLD_TOKENS
  }
}

/** Resolves the active model's context window from the Model Fabric store or family defaults. */
export async function resolveDirectContextWindowTokens(
  providerId: string,
  modelId: string,
  store?: Pick<ModelFabricRuntimeService['store'], 'listProviders'>
): Promise<number> {
  return (await resolveDirectContextProfile(providerId, modelId, store)).contextWindowTokens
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
