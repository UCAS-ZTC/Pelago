// Outbound wire tool-catalog ceiling guard for Model Routing Center in-process IR dispatch (W0-01).
import type { ModelFabricInProcessRequestMeta } from './model-fabric-inprocess-body'
import type { ModelFabricIrRequest, ModelFabricIrTool } from './model-fabric-ir-types'

/** Outbound tool count above which a structured warning is logged for visibility. */
export const MODEL_FABRIC_TOOL_COUNT_WARN_THRESHOLD = 60

/** Hard ceiling on outbound wire tool definitions to prevent upstream failures and runaway token burn. */
export const MODEL_FABRIC_TOOL_COUNT_HARD_LIMIT = 120

const MAX_COMPACTED_OVERFLOW_DESC_CHARS = 160

const PRIORITY_CORE_TOOL_NAMES = new Set<string>([
  'enable_tools',
  'read_file',
  'list_files',
  'grep',
  'write_file',
  'edit_file',
  'run_shell',
  'web_search',
  'delegation_report',
  'teammate_reply',
  'ask_user_question'
])

export type OutboundToolCatalogGuardResult = {
  ir: ModelFabricIrRequest
  originalToolCount: number
  effectiveToolCount: number
  warned: boolean
  truncated: boolean
}

function compactOverflowTool(tool: ModelFabricIrTool): ModelFabricIrTool {
  if (!tool.description || tool.description.length <= MAX_COMPACTED_OVERFLOW_DESC_CHARS) {
    return tool
  }
  return {
    ...tool,
    description: `${tool.description.slice(0, MAX_COMPACTED_OVERFLOW_DESC_CHARS - 1).trimEnd()}…`
  }
}

/**
 * Guards outbound IR tool catalogs against silent runaway prompt bloat and provider tool-count rejections:
 * - `> 60` tools: emits a structured warning log.
 * - `> 120` tools: applies a hard ceiling preserving core tools + `enable_tools` first, then built-in tools,
 *   then remaining MCP/extension tools up to the cap.
 */
export function guardOutboundIrToolCatalog(
  ir: ModelFabricIrRequest,
  meta: Pick<ModelFabricInProcessRequestMeta, 'sessionId' | 'agent' | 'selection'>,
  logger: Pick<Console, 'warn'> = console
): OutboundToolCatalogGuardResult {
  const tools = ir.tools
  const originalToolCount = tools.length
  if (originalToolCount <= MODEL_FABRIC_TOOL_COUNT_WARN_THRESHOLD) {
    return {
      ir,
      originalToolCount,
      effectiveToolCount: originalToolCount,
      warned: false,
      truncated: false
    }
  }

  const baseLog = {
    sessionId: meta.sessionId,
    agent: meta.agent,
    providerId: meta.selection.providerId,
    modelId: meta.selection.modelId,
    toolCount: originalToolCount,
    warnThreshold: MODEL_FABRIC_TOOL_COUNT_WARN_THRESHOLD,
    hardLimit: MODEL_FABRIC_TOOL_COUNT_HARD_LIMIT
  }

  if (originalToolCount <= MODEL_FABRIC_TOOL_COUNT_HARD_LIMIT) {
    logger.warn('[model-fabric] outbound tool catalog exceeded warning threshold', baseLog)
    return {
      ir,
      originalToolCount,
      effectiveToolCount: originalToolCount,
      warned: true,
      truncated: false
    }
  }

  const seen = new Set<string>()
  const coreBucket: ModelFabricIrTool[] = []
  const builtinBucket: ModelFabricIrTool[] = []
  const externalBucket: ModelFabricIrTool[] = []

  for (const tool of tools) {
    if (seen.has(tool.name)) {
      continue
    }
    seen.add(tool.name)
    if (PRIORITY_CORE_TOOL_NAMES.has(tool.name)) {
      coreBucket.push(tool)
    } else if (!tool.name.startsWith('mcp__')) {
      builtinBucket.push(compactOverflowTool(tool))
    } else {
      externalBucket.push(compactOverflowTool(tool))
    }
  }

  const guardedTools = [...coreBucket, ...builtinBucket, ...externalBucket].slice(
    0,
    MODEL_FABRIC_TOOL_COUNT_HARD_LIMIT
  )

  logger.warn(
    '[model-fabric] outbound tool catalog exceeded hard ceiling; truncated while preserving core tools',
    {
      ...baseLog,
      effectiveToolCount: guardedTools.length,
      droppedToolCount: originalToolCount - guardedTools.length,
      preservedCoreToolCount: Math.min(coreBucket.length, guardedTools.length)
    }
  )

  return {
    ir: { ...ir, tools: guardedTools },
    originalToolCount,
    effectiveToolCount: guardedTools.length,
    warned: true,
    truncated: true
  }
}
