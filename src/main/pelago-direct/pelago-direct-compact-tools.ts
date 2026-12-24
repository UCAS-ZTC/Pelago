// Tiered compact tool loading and on-demand `enable_tools` expansion for small-context/local models (R3-4).
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import {
  buildCompactIrTool,
  classifyCompactToolCategory,
  COMPACT_CATEGORY_SYNONYMS,
  type CompactToolCategory
} from './pelago-direct-compact-tool-catalog'

export { buildCompactIrTool, classifyCompactToolCategory, type CompactToolCategory }

export const ENABLE_TOOLS_TOOL_NAME = 'enable_tools'
const MAX_EXPAND_PER_CALL = 12

export type CompactToolExpansionResult = {
  activated: string[]
  alreadyActive: string[]
  remainingCategories: CompactToolCategory[]
  text: string
}

export type PelagoDirectCompactToolController = {
  readonly compactMode: true
  readonly initialToolCount: number
  readonly totalAuthorizedToolCount: number
  getActiveTools: () => ModelFabricIrTool[]
  getDeferredCategories: () => CompactToolCategory[]
  expand: (args: Record<string, unknown>) => CompactToolExpansionResult
  autoActivateIfAuthorized: (toolName: string) => boolean
}

function buildEnableToolsDefinition(
  remainingByCategory: ReadonlyMap<CompactToolCategory, readonly ModelFabricIrTool[]>
): ModelFabricIrTool {
  const categories = [...remainingByCategory.keys()]
  const summary = categories
    .map((cat) => {
      const list = remainingByCategory.get(cat)!
      const sample = list
        .slice(0, 4)
        .map((t) => t.name)
        .join(',')
      return list.length > 4 ? `${cat}(${sample},+${list.length - 4})` : `${cat}(${sample})`
    })
    .join('; ')
  return {
    name: ENABLE_TOOLS_TOOL_NAME,
    description: `Load additional authorized tools on demand. Available categories: ${summary}.`,
    inputSchema: {
      type: 'object',
      properties: {
        categories: {
          type: 'array',
          items: { type: 'string', enum: categories }
        },
        names: {
          type: 'array',
          items: { type: 'string' }
        },
        query: {
          type: 'string'
        }
      }
    }
  }
}

/**
 * Manages compact first-turn tool loading and dynamic in-turn expansion strictly bounded
 * to `allAuthorizedTools` (never bypasses session read-only, plan, RBAC, or MCP gates).
 */
export function createCompactToolController(
  allAuthorizedTools: readonly ModelFabricIrTool[],
  persistedUnlockedNames?: Set<string>
): PelagoDirectCompactToolController {
  const authorizedByName = new Map<string, ModelFabricIrTool>()
  const compactCoreByName = new Map<string, ModelFabricIrTool>()
  const activeNames = new Set<string>()
  const expandedNames = new Set<string>()

  for (const tool of allAuthorizedTools) {
    if (authorizedByName.has(tool.name)) {
      continue
    }
    authorizedByName.set(tool.name, tool)
    if (classifyCompactToolCategory(tool.name) === 'core') {
      activeNames.add(tool.name)
      compactCoreByName.set(tool.name, buildCompactIrTool(tool))
    } else if (persistedUnlockedNames?.has(tool.name)) {
      activeNames.add(tool.name)
      expandedNames.add(tool.name)
    }
  }

  const computeRemainingByCategory = (): Map<CompactToolCategory, ModelFabricIrTool[]> => {
    const map = new Map<CompactToolCategory, ModelFabricIrTool[]>()
    for (const tool of authorizedByName.values()) {
      if (activeNames.has(tool.name)) {
        continue
      }
      const cat = classifyCompactToolCategory(tool.name)
      const list = map.get(cat) ?? []
      list.push(tool)
      map.set(cat, list)
    }
    return map
  }

  return {
    compactMode: true,
    initialToolCount: activeNames.size,
    totalAuthorizedToolCount: authorizedByName.size,
    getDeferredCategories: () => [...computeRemainingByCategory().keys()],
    getActiveTools: () => {
      const tools: ModelFabricIrTool[] = []
      for (const name of activeNames) {
        if (expandedNames.has(name)) {
          const full = authorizedByName.get(name)
          if (full) {
            tools.push(full)
          }
        } else {
          const compact = compactCoreByName.get(name) ?? authorizedByName.get(name)
          if (compact) {
            tools.push(compact)
          }
        }
      }
      const remaining = computeRemainingByCategory()
      if (remaining.size > 0) {
        tools.push(buildEnableToolsDefinition(remaining))
      }
      return tools
    },
    autoActivateIfAuthorized: (toolName: string) => {
      if (!authorizedByName.has(toolName) || activeNames.has(toolName)) {
        return false
      }
      activeNames.add(toolName)
      expandedNames.add(toolName)
      persistedUnlockedNames?.add(toolName)
      return true
    },
    expand: (args: Record<string, unknown>): CompactToolExpansionResult => {
      const rawCats = Array.isArray(args.categories)
        ? args.categories
            .filter((c): c is string => typeof c === 'string')
            .map((c) => c.trim().toLowerCase())
        : []
      const rawNames = Array.isArray(args.names)
        ? args.names
            .filter((n): n is string => typeof n === 'string')
            .map((n) => n.trim().toLowerCase())
        : []
      const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : ''

      const catSet = new Set(rawCats)
      const nameSet = new Set(rawNames)
      const queryTokens = query ? query.split(/[\s,/_-]+/).filter(Boolean) : []

      const activated: string[] = []
      const alreadyActive: string[] = []
      let omittedCount = 0

      for (const tool of authorizedByName.values()) {
        const lowerName = tool.name.toLowerCase()
        const cat = classifyCompactToolCategory(tool.name)
        const matchesName = nameSet.has(lowerName)
        const matchesCat = catSet.has(cat)
        const synonyms = COMPACT_CATEGORY_SYNONYMS[cat] ?? ''
        const haystack = `${lowerName} ${cat} ${synonyms} ${(tool.description ?? '').toLowerCase()}`
        const matchesQuery =
          queryTokens.length > 0 &&
          (queryTokens.every((tok) => haystack.includes(tok)) ||
            (queryTokens.length === 1 &&
              synonyms.split(/\s+/).some((kw) => kw.length >= 2 && query.includes(kw))))
        if (!matchesName && !matchesCat && !matchesQuery) {
          continue
        }
        if (activeNames.has(tool.name)) {
          alreadyActive.push(tool.name)
          continue
        }
        if (activated.length >= MAX_EXPAND_PER_CALL) {
          omittedCount += 1
          continue
        }
        activeNames.add(tool.name)
        expandedNames.add(tool.name)
        persistedUnlockedNames?.add(tool.name)
        activated.push(tool.name)
      }

      const remainingCategories = [...computeRemainingByCategory().keys()]
      const lines: string[] = []
      if (activated.length > 0) {
        const omittedNote =
          omittedCount > 0
            ? ` (${omittedCount} more matching tool(s) omitted due to per-call cap of ${MAX_EXPAND_PER_CALL}; narrow query or pass exact names).`
            : ''
        lines.push(
          `Enabled ${activated.length} tool(s) for subsequent steps: ${activated.join(', ')}.${omittedNote}`
        )
      } else if (alreadyActive.length > 0) {
        lines.push(`Requested tool(s) are already active: ${alreadyActive.join(', ')}.`)
      } else {
        const available = [...computeRemainingByCategory().entries()]
          .map(([cat, list]) => {
            const sample = list
              .slice(0, 4)
              .map((t) => t.name)
              .join(', ')
            return list.length > 4 ? `${cat}: ${sample}, +${list.length - 4}` : `${cat}: ${sample}`
          })
          .join(' | ')
        lines.push(
          available
            ? `No matching deferred tools found. Remaining categories — ${available}`
            : 'All authorized tools are already active.'
        )
      }
      if (remainingCategories.length > 0 && activated.length > 0) {
        lines.push(`Remaining deferred categories: ${remainingCategories.join(', ')}.`)
      }
      return {
        activated,
        alreadyActive,
        remainingCategories,
        text: lines.join('\n')
      }
    }
  }
}
