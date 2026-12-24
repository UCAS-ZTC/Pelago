// Tiered compact tool loading and on-demand `enable_tools` expansion for small-context/local models (R3-4).
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'

export const ENABLE_TOOLS_TOOL_NAME = 'enable_tools'
const MAX_EXPAND_PER_CALL = 12

export type CompactToolCategory =
  | 'core'
  | 'files_extra'
  | 'web_research'
  | 'browser'
  | 'vault'
  | 'collaboration'
  | 'pipelines'
  | 'dev_code'
  | 'a2a'
  | 'mcp'

const COMPACT_CORE_TOOL_NAMES = new Set([
  'read_file',
  'list_files',
  'grep',
  'write_file',
  'edit_file',
  'run_shell',
  'web_search',
  'delegation_report'
])

const COMPACT_CORE_DESCRIPTIONS: Readonly<Record<string, string>> = {
  read_file: 'Read a file or document (supports start_line/end_line, start_page/end_page, sheet_name, outline_only).',
  list_files: 'List workspace files (optional path, query, max_results).',
  grep: 'Search text or regex in workspace files.',
  write_file: 'Create or overwrite a UTF-8 file in workspace or shared deliverables.',
  edit_file: 'Replace exact text in an existing file.',
  run_shell: 'Run a shell command inside the workspace directory.',
  web_search: 'Search public web sources and return cited snippets.',
  delegation_report: 'Submit your task progress or final deliverable summary to your manager.'
}

export function classifyCompactToolCategory(toolName: string): CompactToolCategory {
  if (COMPACT_CORE_TOOL_NAMES.has(toolName)) {
    return 'core'
  }
  if (toolName.startsWith('mcp__')) {
    return 'mcp'
  }
  if (toolName.startsWith('browser_')) {
    return 'browser'
  }
  if (toolName.startsWith('vault_')) {
    return 'vault'
  }
  if (toolName === 'web_fetch' || toolName === 'extract_grounded') {
    return 'web_research'
  }
  if (toolName === 'delete_file' || toolName === 'ask_user_question') {
    return 'files_extra'
  }
  if (toolName.startsWith('pipeline_')) {
    return 'pipelines'
  }
  if (toolName.startsWith('a2a_')) {
    return 'a2a'
  }
  if (
    toolName === 'workspace_list' ||
    toolName.startsWith('code_task_') ||
    toolName === 'code_branch_inspect' ||
    toolName === 'artifact_inspect'
  ) {
    return 'dev_code'
  }
  return 'collaboration'
}

const COMPACT_CATEGORY_SYNONYMS: Readonly<Record<CompactToolCategory, string>> = {
  core: 'file read write edit search 文件 读取 写入 搜索 终端',
  browser: 'browser web page click screenshot form 浏览器 网页 点击 填表 截图',
  vault: 'vault credential secret api proxy http 凭据 密钥 代理 接口',
  web_research: 'web fetch research grounded extract 联网 网页 抓取 检索 核验 原文',
  files_extra: 'delete question 删除 提问 澄清',
  pipelines: 'pipeline sop workflow 流水线 产线 蓝图',
  a2a: 'a2a peer partner external team cross-team delegate 跨团队 外部团队 外部伙伴 伙伴团队 协作团队 外部协作',
  dev_code: 'workspace repo git branch code diff artifact 代码 仓库 分支 工作区 改动 证据',
  collaboration: 'delegation memory card im send 委派 汇报 记忆 简报 卡片 飞书 电报',
  mcp: 'mcp plugin integration external tool 外部工具 插件 集成'
}

function compactSchemaObject(schema: Record<string, unknown>, depth = 0): Record<string, unknown> {
  if (depth > 3) {
    return schema
  }
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'description' && depth > 0) {
      // Strip verbose property descriptions in compact initial schemas while preserving exact types & enums.
      continue
    }
    if (key === 'properties' && value && typeof value === 'object' && !Array.isArray(value)) {
      const nextProps: Record<string, unknown> = {}
      for (const [propName, propVal] of Object.entries(value as Record<string, unknown>)) {
        nextProps[propName] =
          propVal && typeof propVal === 'object' && !Array.isArray(propVal)
            ? compactSchemaObject(propVal as Record<string, unknown>, depth + 1)
            : propVal
      }
      out.properties = nextProps
      continue
    }
    if (key === 'items' && value && typeof value === 'object' && !Array.isArray(value)) {
      out.items = compactSchemaObject(value as Record<string, unknown>, depth + 1)
      continue
    }
    out[key] = value
  }
  return out
}

/** Produces a concise schema copy of a tool while preserving 100% of parameter contracts. */
export function buildCompactIrTool(tool: ModelFabricIrTool): ModelFabricIrTool {
  const shortDesc =
    COMPACT_CORE_DESCRIPTIONS[tool.name] ??
    (tool.description ? tool.description.split(/(?<=[.!?。])\s+/u)[0]?.slice(0, 120) : undefined)
  return {
    ...tool,
    ...(shortDesc ? { description: shortDesc } : {}),
    inputSchema: compactSchemaObject(tool.inputSchema, 0)
  }
}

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
        ? args.categories.filter((c): c is string => typeof c === 'string').map((c) => c.trim().toLowerCase())
        : []
      const rawNames = Array.isArray(args.names)
        ? args.names.filter((n): n is string => typeof n === 'string').map((n) => n.trim().toLowerCase())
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
        lines.push(`Enabled ${activated.length} tool(s) for subsequent steps: ${activated.join(', ')}.${omittedNote}`)
      } else if (alreadyActive.length > 0) {
        lines.push(`Requested tool(s) are already active: ${alreadyActive.join(', ')}.`)
      } else {
        const available = [...computeRemainingByCategory().entries()]
          .map(([cat, list]) => {
            const sample = list.slice(0, 4).map((t) => t.name).join(', ')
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
