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
  'create_document',
  'edit_document',
  'create_spreadsheet',
  'edit_spreadsheet',
  'web_search',
  'delegation_report',
  'teammate_reply',
  'run_result',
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
  if (!tool.description) {
    return tool
  }
  const codePoints = Array.from(tool.description)
  if (codePoints.length <= MAX_COMPACTED_OVERFLOW_DESC_CHARS) {
    return tool
  }
  return {
    ...tool,
    description: `${codePoints.slice(0, MAX_COMPACTED_OVERFLOW_DESC_CHARS - 1).join('').trimEnd()}\u2026`
  }
}

function collectForcedToolChoiceNames(toolChoice: ModelFabricIrRequest['toolChoice']): Set<string> {
  const forced = new Set<string>()
  if (!toolChoice) {
    return forced
  }
  if (toolChoice.kind === 'tool' && toolChoice.name) {
    forced.add(toolChoice.name)
  } else if (toolChoice.kind === 'allowed_tools' && Array.isArray(toolChoice.names)) {
    for (const name of toolChoice.names) {
      if (name) {
        forced.add(name)
      }
    }
  }
  return forced
}

/**
 * Guards outbound IR tool catalogs against silent runaway prompt bloat and provider tool-count rejections:
 * - `> 60` tools: emits a structured warning log.
 * - `> 120` tools: applies a hard ceiling preserving `ir.toolChoice`-referenced tools first, then
 *   core tools + `enable_tools`, then built-in tools, then remaining MCP/extension tools up to the cap.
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

  const forcedNames = collectForcedToolChoiceNames(ir.toolChoice)
  const seen = new Set<string>()
  const forcedBucket: ModelFabricIrTool[] = []
  const coreBucket: ModelFabricIrTool[] = []
  const builtinBucket: ModelFabricIrTool[] = []
  const externalBucket: ModelFabricIrTool[] = []

  for (const tool of tools) {
    if (seen.has(tool.name)) {
      continue
    }
    seen.add(tool.name)
    if (forcedNames.has(tool.name)) {
      forcedBucket.push(tool)
    } else if (PRIORITY_CORE_TOOL_NAMES.has(tool.name)) {
      coreBucket.push(tool)
    } else if (!tool.name.startsWith('mcp__')) {
      builtinBucket.push(compactOverflowTool(tool))
    } else {
      externalBucket.push(compactOverflowTool(tool))
    }
  }

  const guardedTools = [...forcedBucket, ...coreBucket, ...builtinBucket, ...externalBucket].slice(
    0,
    MODEL_FABRIC_TOOL_COUNT_HARD_LIMIT
  )

  logger.warn(
    '[model-fabric] outbound tool catalog exceeded hard ceiling; truncated while preserving core tools',
    {
      ...baseLog,
      effectiveToolCount: guardedTools.length,
      droppedToolCount: originalToolCount - guardedTools.length,
      preservedForcedToolCount: Math.min(forcedBucket.length, guardedTools.length),
      preservedCoreToolCount: Math.min(coreBucket.length, Math.max(0, guardedTools.length - forcedBucket.length))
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
