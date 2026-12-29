// Generates a single-model Codex catalog JSON (`model_catalog_json`) for a Model Routing Center model.
import { createHash } from 'node:crypto'
import { PELAGO_ROUTE_GROUP_PROVIDER_ID } from '../../../../shared/model-fabric/model-fabric-schemas'
import type { ModelFabricRuntimeService } from '../../../model-fabric/model-fabric-runtime-service'
import { resolveDirectContextWindowTokens } from '../../../pelago-direct/pelago-direct-context-usage'
import { resolveDirectModelSupportsVision } from '../../../pelago-direct/pelago-direct-vision-gate'
import { buildCodexManagedModelInstructions } from './codex-managed-model-instructions'

export type CodexManagedReasoningLevelOption = {
  effort: string
  description: string
}

export type CodexManagedModelCatalogEntry = {
  slug: string
  display_name: string
  description: string
  default_reasoning_level: string | null
  supported_reasoning_levels: CodexManagedReasoningLevelOption[]
  shell_type: 'default' | 'unified_exec' | 'local' | 'shell_command'
  visibility: 'list' | 'hide' | 'none'
  supported_in_api: boolean
  priority: number
  availability_nux: null
  upgrade: null
  base_instructions: string
  supports_reasoning_summaries: boolean
  default_reasoning_summary: 'auto' | 'concise' | 'detailed' | 'none'
  support_verbosity: boolean
  default_verbosity: string | null
  apply_patch_tool_type: 'freeform' | 'function'
  web_search_tool_type: 'text' | 'text_and_image'
  truncation_policy: {
    mode: 'tokens' | 'bytes'
    limit: number
  }
  supports_parallel_tool_calls: boolean
  supports_image_detail_original: boolean
  context_window: number
  max_context_window: number
  auto_compact_token_limit: number | null
  effective_context_window_percent: number
  experimental_supported_tools: string[]
  input_modalities: ('text' | 'image')[]
}

export type CodexManagedModelCatalogDocument = {
  models: [CodexManagedModelCatalogEntry]
}

export type CodexManagedModelCatalogInput = {
  modelId: string
  displayName?: string
  contextWindow: number
  supportsVision: boolean
}

export type CodexManagedModelStore = Pick<ModelFabricRuntimeService['store'], 'listProviders'>

const MIN_CONTEXT_WINDOW_TOKENS = 1_024
const DEFAULT_TRUNCATION_TOKEN_LIMIT = 10_000
const DEFAULT_EFFECTIVE_CONTEXT_WINDOW_PERCENT = 95

/** Resolves owner-visible name, context window, and vision capability from Model Routing Center state. */
export async function resolveCodexManagedModelCatalogInput(params: {
  providerId?: string
  modelId: string
  store?: CodexManagedModelStore
}): Promise<CodexManagedModelCatalogInput> {
  const providerId = params.providerId?.trim() ?? ''
  const modelId = params.modelId.trim()
  const [contextWindow, supportsVision, displayName] = await Promise.all([
    resolveDirectContextWindowTokens(providerId, modelId, params.store),
    resolveDirectModelSupportsVision(
      providerId ? { providerId, modelId } : { providerId: '', modelId },
      params.store
    ),
    resolveOwnerVisibleModelName(providerId, modelId, params.store)
  ])
  return {
    modelId,
    displayName,
    contextWindow,
    supportsVision
  }
}

async function resolveOwnerVisibleModelName(
  providerId: string,
  modelId: string,
  store?: CodexManagedModelStore
): Promise<string> {
  if (!store || !providerId) {
    return modelId
  }
  try {
    const snapshot = await store.listProviders()
    if (providerId === PELAGO_ROUTE_GROUP_PROVIDER_ID) {
      const group = snapshot.routeGroups?.find((entry) => entry.id === modelId)
      return group?.label?.trim() || modelId
    }
    const provider = snapshot.providers.find((entry) => entry.id === providerId)
    const lower = modelId.toLowerCase()
    const model = provider?.models.find((entry) => entry.id.trim().toLowerCase() === lower)
    return model?.displayName?.trim() || modelId
  } catch {
    return modelId
  }
}

/**
 * Builds a complete Codex `model_catalog_json` document matching Codex fallback behavior
 * except for enabling freeform `apply_patch`, accurate context window, vision modalities,
 * and Pelago-owned model identity and base instructions.
 */
export function buildCodexManagedModelCatalog(
  input: CodexManagedModelCatalogInput
): CodexManagedModelCatalogDocument {
  const slug = input.modelId.trim()
  const displayName = input.displayName?.trim() || slug
  const contextWindow =
    Number.isFinite(input.contextWindow) && input.contextWindow >= MIN_CONTEXT_WINDOW_TOKENS
      ? Math.floor(input.contextWindow)
      : MIN_CONTEXT_WINDOW_TOKENS

  return {
    models: [
      {
        slug,
        display_name: displayName,
        description: `${displayName} via Pelago Model Routing Center.`,
        default_reasoning_level: null,
        supported_reasoning_levels: [],
        // `default` yields the same exec_command/write_stdin pair on Codex 0.180 and stays
        // compatible with older Codex releases.
        shell_type: 'default',
        visibility: 'list',
        supported_in_api: true,
        priority: 1,
        availability_nux: null,
        upgrade: null,
        base_instructions: buildCodexManagedModelInstructions({ modelId: slug, displayName }),
        supports_reasoning_summaries: false,
        default_reasoning_summary: 'auto',
        support_verbosity: false,
        default_verbosity: null,
        apply_patch_tool_type: 'freeform',
        web_search_tool_type: 'text',
        truncation_policy: {
          mode: 'tokens',
          limit: DEFAULT_TRUNCATION_TOKEN_LIMIT
        },
        supports_parallel_tool_calls: true,
        supports_image_detail_original: false,
        context_window: contextWindow,
        max_context_window: contextWindow,
        auto_compact_token_limit: null,
        effective_context_window_percent: DEFAULT_EFFECTIVE_CONTEXT_WINDOW_PERCENT,
        experimental_supported_tools: [],
        input_modalities: input.supportsVision ? ['text', 'image'] : ['text']
      }
    ]
  }
}

export function serializeCodexManagedModelCatalog(doc: CodexManagedModelCatalogDocument): {
  json: string
  contentHash: string
} {
  const json = JSON.stringify(doc)
  const contentHash = createHash('sha256').update(json, 'utf8').digest('hex')
  return { json, contentHash }
}
