// Compact tool category classification, bilingual search synonyms, and concise IR schema builder (R3-4).
import { mergeOrderedNames, mergeOrderedRecord } from '../../shared/pelago-tools'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import { cardCompactCoreDescriptionEntries, cardCompactCoreToolNames } from '../pelago-tools'
import { defaultDirectToolRegistry } from './pelago-direct-tool-registry'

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

export const HANDWRITTEN_COMPACT_CORE_TOOL_NAMES = [
  'list_files',
  'grep',
  'write_file',
  'edit_file',
  'run_shell',
  'delegation_report',
  // Who does not see it hands in a guess or a placeholder instead of asking.
  'delegation_ask',
  'teammate_reply'
] as const

const COMPACT_CORE_TOOL_NAMES = new Set<string>(
  mergeOrderedNames({
    tableName: 'COMPACT_CORE_TOOL_NAMES',
    generated: cardCompactCoreToolNames(),
    handwritten: HANDWRITTEN_COMPACT_CORE_TOOL_NAMES,
    insertBefore: {
      read_file: 'list_files',
      undo_file_change: 'run_shell',
      create_document: 'delegation_report',
      edit_document: 'delegation_report',
      create_spreadsheet: 'delegation_report',
      edit_spreadsheet: 'delegation_report',
      web_search: 'delegation_report'
    }
  })
)

export const HANDWRITTEN_COMPACT_CORE_DESCRIPTIONS: Readonly<Record<string, string>> = {
  list_files: 'List workspace files (optional path, query, max_results).',
  grep: 'Search text or regex in workspace files.',
  write_file: 'Create or overwrite a UTF-8 file in workspace or shared deliverables.',
  edit_file:
    'Edit an existing file via exact old_text/new_text OR content-anchored hashline_edits (replace/insert_after/delete using LINE#HASH from read_file).',
  run_shell: 'Run a shell command inside the workspace directory.',
  delegation_report: 'Submit your task progress or final deliverable summary to your manager.',
  delegation_ask:
    'Ask whoever gave you this task when something is missing or unclear; never hand in a guess or a placeholder.',
  teammate_reply: 'Reply directly in-process to an incoming teammate orchestration message by message_id.'
}

const COMPACT_CORE_DESCRIPTIONS: Readonly<Record<string, string>> = mergeOrderedRecord({
  tableName: 'COMPACT_CORE_DESCRIPTIONS',
  generated: cardCompactCoreDescriptionEntries(),
  handwritten: Object.entries(HANDWRITTEN_COMPACT_CORE_DESCRIPTIONS),
  insertBefore: {
    read_file: 'list_files',
    undo_file_change: 'run_shell',
    create_document: 'delegation_report',
    edit_document: 'delegation_report',
    create_spreadsheet: 'delegation_report',
    edit_spreadsheet: 'delegation_report',
    web_search: 'delegation_report'
  }
})

export function classifyCompactToolCategory(toolName: string): CompactToolCategory {
  const registered = defaultDirectToolRegistry.get(toolName)
  if (registered) {
    return registered.compactCategory
  }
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

export const COMPACT_CATEGORY_SYNONYMS: Readonly<Record<CompactToolCategory, string>> = {
  core: 'file read write edit search undo revert restore rollback 文件 读取 写入 搜索 撤销 恢复 还原 终端',
  browser: 'browser web page click screenshot form 浏览器 网页 点击 填表 截图',
  vault: 'vault credential secret api proxy http server ssh vps 凭据 密钥 代理 接口 服务器',
  web_research: 'web fetch research grounded extract 联网 网页 抓取 检索 核验 原文',
  files_extra: 'delete question 删除 提问 澄清',
  pipelines: 'pipeline sop workflow 流水线 产线 蓝图 流程 工作流程',
  a2a: 'a2a peer partner external team cross-team delegate 跨团队 外部团队 外部伙伴 伙伴团队 协作团队 外部协作',
  dev_code: 'workspace repo git branch code diff artifact 代码 仓库 分支 工作区 改动 证据',
  collaboration: 'delegation memory card im send reply teammate overview status briefing checkup approval skip subtask model 委派 汇报 回复 同事 记忆 简报 卡片 飞书 电报 现状 总览 晨会 体检 审批 跳过 借用 子任务',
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
  const ownCompact = Object.hasOwn(COMPACT_CORE_DESCRIPTIONS, tool.name)
    ? COMPACT_CORE_DESCRIPTIONS[tool.name]
    : undefined
  const shortDesc =
    ownCompact ??
    (tool.description ? tool.description.split(/(?<=[.!?\u3002])\s+/u)[0]?.slice(0, 120) : undefined)
  return {
    ...tool,
    ...(shortDesc ? { description: shortDesc } : {}),
    inputSchema: compactSchemaObject(tool.inputSchema, 0)
  }
}
