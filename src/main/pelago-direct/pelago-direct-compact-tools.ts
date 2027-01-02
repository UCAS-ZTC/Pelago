// Monotonic append-only compact tool loading & seamless direct invocation for Prompt Cache stability (W1-02).
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import {
  buildCompactIrTool,
  classifyCompactToolCategory,
  COMPACT_CATEGORY_SYNONYMS,
  type CompactToolCategory
} from './pelago-direct-compact-tool-catalog'

import { matchesDirectToolKeyword } from './pelago-direct-compact-tool-keywords'

export { buildCompactIrTool, classifyCompactToolCategory, type CompactToolCategory }

export const ENABLE_TOOLS_TOOL_NAME = 'enable_tools'
const MAX_EXPAND_PER_CALL = 12
/** The owner's own tools reach the company's real data. This many stand there from the start, as they do on every
 *  other engine: an employee who cannot see one says that there is no data. */
const MAX_OWN_TOOLS_AT_START = 8
const MAX_OWN_TOOLS_DESCRIBED = 20

/** What a tool makes necessary is there from its first use on, without a step to fetch it: whoever has handed work out has
 *  to pass changes on. Added behind all others once, while the chat is short, so what is cached before stays. */
const COMPANIONS: Readonly<Record<string, readonly string[]>> = { delegation_dispatch: ['delegation_progress'] }
export const withItsCompanions = (toolName: string): string[] => [toolName, ...(COMPANIONS[toolName] ?? [])]

const LOADED_TOOLS_RE = /^Enabled \d+ tool\(s\) for subsequent steps: ([\w-]+(?:, [\w-]+)*)\./
/** The tools that an earlier answer of `enable_tools` said are there from now on. */
export function toolsNamedAsLoaded(answer: string): string[] {
  return LOADED_TOOLS_RE.exec(answer)?.[1]?.split(', ') ?? []
}

const firstWords = (text: string | undefined): string =>
  (text ?? '').replace(/\s+/g, ' ').trim().slice(0, 80)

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
  getAuthorizedTools: () => readonly ModelFabricIrTool[]
  getInitialDeferredCategories: () => CompactToolCategory[]
  getDeferredCategories: () => CompactToolCategory[]
  isAuthorized: (toolName: string) => boolean
  isActive: (toolName: string) => boolean
  expand: (args: Record<string, unknown>) => CompactToolExpansionResult
  autoActivateIfAuthorized: (toolName: string) => boolean
  /** Tools of a server that became ready after the turn began. */
  admit: (tools: readonly ModelFabricIrTool[]) => void
}

function buildEnableToolsDefinition(
  deferredByCategory: ReadonlyMap<CompactToolCategory, readonly ModelFabricIrTool[]>,
  missing: readonly string[]
): ModelFabricIrTool {
  const categories = [...deferredByCategory.keys()]
  const summary = categories
    .map((cat) => {
      const list = deferredByCategory.get(cat)!
      if (cat === 'mcp') {
        const named = list
          .slice(0, MAX_OWN_TOOLS_DESCRIBED)
          .map((t) => `${t.name}: ${firstWords(t.description)}`)
          .join(' | ')
        const more = list.length > MAX_OWN_TOOLS_DESCRIBED ? ` | +${list.length - MAX_OWN_TOOLS_DESCRIBED} more` : ''
        return `mcp, your owner's own tools and data, to look at before you say that something is missing (${named}${more})`
      }
      return `${cat}(${list.map((t) => t.name).join(',')})`
    })
    .join('; ')
  return {
    name: ENABLE_TOOLS_TOOL_NAME,
    // Every name stands here: an employee who saw "generate_presentation,+2" told the owner that a deck cannot be changed.
    description: `Load more of your tools; look here before you say that you cannot do something. Categories: ${summary}.${
      missing.length > 0
        ? ` Your owner's tools ${missing.join(', ')} are not there now: name one in "query" only when the task needs it, to have it tried again or learn why.`
        : ''
    }`,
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
 * Manages monotonic append-only compact tool loading strictly bounded to `allAuthorizedTools`.
 * Prefix order is deterministic and immutable across `expand()` / `autoActivateIfAuthorized()`:
 *   `[...compactCoreTools, immutableEnableToolsDef?, ...appendedUnlockedTools]`
 * so earlier tool definitions NEVER reorder or mutate, preserving upstream Prompt Cache prefixes.
 */
export function createCompactToolController(
  allAuthorizedTools: readonly ModelFabricIrTool[],
  persistedUnlockedNames?: Set<string>,
  /** The owner's tool servers that are not there, by name. */
  missingServers: readonly string[] = []
): PelagoDirectCompactToolController {
  const authorizedByName = new Map<string, ModelFabricIrTool>()
  const authorizedList: ModelFabricIrTool[] = []
  const compactCoreList: ModelFabricIrTool[] = []
  const ownAtStart: ModelFabricIrTool[] = []
  const coreNames = new Set<string>()
  const activeNames = new Set<string>()
  const appendedOrder: string[] = []
  const initialDeferredByCategory = new Map<CompactToolCategory, ModelFabricIrTool[]>()

  const ownTools = allAuthorizedTools.filter((tool) => classifyCompactToolCategory(tool.name) === 'mcp')
  const showsOwnTools = ownTools.length <= MAX_OWN_TOOLS_AT_START
  for (const tool of allAuthorizedTools) {
    if (authorizedByName.has(tool.name)) {
      continue
    }
    authorizedByName.set(tool.name, tool)
    authorizedList.push(tool)
    const cat = classifyCompactToolCategory(tool.name)
    if (cat === 'core') {
      coreNames.add(tool.name)
      activeNames.add(tool.name)
      compactCoreList.push(buildCompactIrTool(tool))
    } else if (cat === 'mcp' && showsOwnTools) {
      coreNames.add(tool.name)
      activeNames.add(tool.name)
      ownAtStart.push(tool)
    } else {
      const list = initialDeferredByCategory.get(cat) ?? []
      list.push(tool)
      initialDeferredByCategory.set(cat, list)
    }
  }

  // Re-append previously unlocked tools strictly in their persisted insertion order (never interleaved with core).
  if (persistedUnlockedNames) {
    for (const unlocked of persistedUnlockedNames) {
      if (authorizedByName.has(unlocked) && !activeNames.has(unlocked)) {
        activeNames.add(unlocked)
        appendedOrder.push(unlocked)
      }
    }
  }

  // Built ONCE from the initial deferrable catalog so its schema/position never mutates and breaks Prompt Cache.
  const fixedEnableToolsDef =
    initialDeferredByCategory.size > 0 || missingServers.length > 0
      ? buildEnableToolsDefinition(initialDeferredByCategory, missingServers)
      : null

  const computeRemainingByCategory = (): Map<CompactToolCategory, ModelFabricIrTool[]> => {
    const map = new Map<CompactToolCategory, ModelFabricIrTool[]>()
    for (const tool of authorizedList) {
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

  const appendAuthorized = (toolName: string): boolean => {
    if (!authorizedByName.has(toolName) || activeNames.has(toolName)) {
      return false
    }
    activeNames.add(toolName)
    appendedOrder.push(toolName)
    persistedUnlockedNames?.add(toolName)
    return true
  }

  const initialToolCount = activeNames.size
  const authorizedLowerNames = new Set(authorizedList.map((tool) => tool.name.toLowerCase()))

  return {
    compactMode: true,
    initialToolCount,
    totalAuthorizedToolCount: authorizedList.length,
    getAuthorizedTools: () => authorizedList,
    isAuthorized: (toolName: string) => authorizedByName.has(toolName),
    isActive: (toolName: string) => activeNames.has(toolName),
    getInitialDeferredCategories: () => [...initialDeferredByCategory.keys()],
    getDeferredCategories: () => [...computeRemainingByCategory().keys()],
    getActiveTools: () => {
      const tools: ModelFabricIrTool[] = [...compactCoreList, ...ownAtStart]
      if (fixedEnableToolsDef) {
        tools.push(fixedEnableToolsDef)
      }
      for (const name of appendedOrder) {
        if (coreNames.has(name)) {
          continue
        }
        const full = authorizedByName.get(name)
        if (full) {
          tools.push(full)
        }
      }
      return tools
    },
    autoActivateIfAuthorized: (toolName: string) => {
      const isNew = appendAuthorized(toolName)
      withItsCompanions(toolName).slice(1).forEach(appendAuthorized)
      return isNew
    },
    admit: (tools) => {
      for (const tool of tools.filter(({ name }) => !authorizedByName.has(name))) {
        authorizedByName.set(tool.name, tool)
        authorizedList.push(tool)
        authorizedLowerNames.add(tool.name.toLowerCase())
      }
      const own = authorizedList.filter(({ name }) => classifyCompactToolCategory(name) === 'mcp')
      if (own.length <= MAX_OWN_TOOLS_AT_START) {
        tools.forEach(({ name }) => appendAuthorized(name))
      }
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

      for (const tool of authorizedList) {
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
              synonyms.split(/\s+/).some((kw) => kw.length >= 2 && query.includes(kw))) ||
            matchesDirectToolKeyword(tool.name, query))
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
        if (appendAuthorized(tool.name)) {
          activated.push(tool.name)
        }
      }

      const remainingCategories = [...computeRemainingByCategory().keys()]
      const lines: string[] = []
      const unknownNames = rawNames.filter((name) => !authorizedLowerNames.has(name))
      if (unknownNames.length > 0) {
        lines.push(`Not available to you: ${unknownNames.join(', ')}.`)
      }
      if (activated.length > 0) {
        const omittedNote =
          omittedCount > 0
            ? ` (${omittedCount} more matching tool(s) omitted due to per-call cap of ${MAX_EXPAND_PER_CALL}; narrow query or pass exact names).`
            : ''
        lines.push(
          `Enabled ${activated.length} tool(s) for subsequent steps: ${activated.join(', ')}.${omittedNote}`
        )
      }
      if (alreadyActive.length > 0) {
        lines.push(`Requested tool(s) are already active: ${alreadyActive.join(', ')}.`)
      } else if (activated.length === 0) {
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
      return { activated, alreadyActive, remainingCategories, text: lines.join('\n') }
    }
  }
}
