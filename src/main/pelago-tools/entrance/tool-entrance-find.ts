// The tools of the entrance that are not in an employee's list: `find_tools` finds them by words, with the groups and
// words Pelago Direct uses for the same (`enable_tools`), and `use_tool` calls them.
import {
  coreEntranceTools,
  FIND_TOOLS,
  TOOL_ENTRANCE_TOOLS,
  USE_TOOL
} from '../../../shared/ztc-bots/pelago-tool-entrance'
import { TOOL_CARD_BY_NAME, TOOL_CARDS } from '../index'
import {
  buildCompactIrTool,
  classifyCompactToolCategory,
  COMPACT_CATEGORY_SYNONYMS
} from '../../pelago-direct/pelago-direct-compact-tool-catalog'
import { matchesDirectToolKeyword } from '../../pelago-direct/pelago-direct-compact-tool-keywords'
import type { EntranceMcpTool } from './tool-entrance-mcp'

const MAX_FOUND = 5

/** A tool as it stands in the list, which goes along with every call: in the short words Pelago Direct uses for the
 *  same. `find_tools` shows all it takes to whoever needs more. */
export const shortInList = (tool: EntranceMcpTool): EntranceMcpTool => ({
  ...buildCompactIrTool(tool),
  description: buildCompactIrTool(tool).description ?? tool.description,
  annotations: tool.annotations
})

const CHIEF_ONLY = new Set(['company_checkup', 'automation_emergency_stop'])

/** The same text for every employee: Antigravity keeps one file per tool for all of them, so a name that only some may
 *  use would show up with the others. */
const EVERYBODYS = TOOL_CARDS.filter(
  ({ name, descriptor }) => !descriptor.managerOnly && !CHIEF_ONLY.has(name) && name !== 'run_result'
)
const LISTED = new Set<string>(coreEntranceTools(EVERYBODYS).map(({ name }) => name))
const BESIDE = EVERYBODYS.map(({ name }) => name).filter((name) => !LISTED.has(name))

const PAGE_WORDS = ['浏览器', '瀏覽器', '填表', '表单', '表單', '点击', '點擊']

/** What people call a tool that has no Chinese name or keyword of its own. */
const MORE_WORDS: Readonly<Record<string, readonly string[]>> = {
  read_file: ['读', '讀', '打开文件', '打開檔案'],
  generate_presentation: ['ppt', 'pptx', '幻灯', '投影片', '演示', '簡報'],
  edit_presentation: ['ppt', 'pptx', '幻灯', '投影片', '演示', '簡報'],
  verify_presentation: ['ppt', 'pptx', '幻灯', '投影片', '演示', '簡報'],
  browser_open: PAGE_WORDS,
  browser_snapshot: PAGE_WORDS,
  browser_click: PAGE_WORDS,
  browser_type: PAGE_WORDS,
  draft_email: ['mail', 'email', '邮件', '郵件'],
  server_run: ['server', 'ssh', '服务器', '伺服器'],
  server_copy: ['upload', 'download', '服务器', '伺服器', '上传', '上傳', '下载', '下載'],
  delegation_escalate: ['stuck', 'blocked', '上报', '上報', '求助', '卡住'],
  approval_request: ['permission', 'exception', '审批', '審批', '批准', '申请', '申請', '跳过', '跳過'],
  teammate_send: ['colleague', '同事', '交接'],
  teammate_reply: ['同事', '回复', '回覆'],
  shared_memory_read: ['memory', '记忆', '記憶', '公司资料', '公司資料'],
  shared_memory_write: ['memory', '记忆', '記憶', '记住', '記住'],
  dashboard_card_upsert: ['dashboard', '首页', '首頁', '看板', '卡片'],
  company_tool_add: ['connect', '添加工具', '新增工具', '接入'],
  company_overview: ['overview', '总览', '總覽', '现状', '現狀', '公司情况', '公司情況'],
  company_checkup: ['checkup', '体检', '體檢', '检查公司', '檢查公司'],
  subordinate_inspect: ['subordinate', '下属', '下屬'],
  subordinate_write: ['subordinate', '下属', '下屬'],
  governance_matrix: ['permission', '权限', '權限'],
  automation_create: ['schedule', 'reminder', '定时', '定時', '提醒', '每天', '每周', '每週'],
  automation_edit: ['schedule', 'reminder', '定时', '定時', '提醒']
}

export const FIND_TOOLS_DEFINITION: EntranceMcpTool = {
  name: FIND_TOOLS,
  description: `Finds more of your Pelago tools by what you want to do and shows what each takes; call them with \`${USE_TOOL}\`. Look here before you say that you cannot do something, or write a script for it. It also explains a tool of your list in full, by its name. There are, as your role allows: ${BESIDE.join(', ')}; and for those who lead others also overview, check-up, stop all, subordinates and approvals.`,
  inputSchema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'A tool name from the list above, or a few words, such as "undo file", "send email" or "schedule".'
      }
    },
    required: ['query']
  },
  annotations: { readOnlyHint: true }
}

export const USE_TOOL_DEFINITION: EntranceMcpTool = {
  name: USE_TOOL,
  description: `Calls any of your Pelago tools by name, also one that is not in your tool list. \`${FIND_TOOLS}\` shows what a tool takes.`,
  inputSchema: {
    type: 'object',
    properties: {
      name: { type: 'string', description: 'The name of the tool, such as "undo_file_change".' },
      arguments: {
        type: 'object',
        description: 'What the tool takes, as one object, such as {"path": "report.docx"}.'
      }
    },
    required: ['name', 'arguments']
  },
  annotations: { readOnlyHint: false }
}

const isLatin = (word: string): boolean => /^[\x20-\x7e]+$/.test(word)

/** Latin words as they stand; of other scripts, which put no space between words, every two characters. */
function wordsOf(query: string): string[] {
  const parts = query.toLowerCase().split(/[\s,./_\-:;"'()\u3001\u3002\uff0c\uff1a\uff1b]+/).filter(Boolean)
  const words = parts.flatMap((part) =>
    isLatin(part)
      ? part.length > 1 ? [part] : []
      : [...part].length < 3
        ? [part]
        : [...part].slice(0, -1).map((char, index) => char + [...part][index + 1])
  )
  return [...new Set(words)]
}

function scoreOf(tool: EntranceMcpTool, query: string, words: readonly string[]): number {
  const names = query.split(/[^a-z0-9_]+/)
  if (names.includes(tool.name)) {
    return 1_000
  }
  const own = TOOL_CARD_BY_NAME.get(tool.name)?.toolWordsTranslations
  const title = [tool.name, own?.en, own?.zh, own?.['zh-Hant']].join(' ').toLowerCase()
  const group = classifyCompactToolCategory(tool.name)
  const groupWords = `${group} ${COMPACT_CATEGORY_SYNONYMS[group]}`.toLowerCase()
  const text = tool.description.toLowerCase()
  const hits = words.reduce(
    (sum, word) =>
      sum + (title.includes(word) ? 6 : 0) + (text.includes(word) ? 2 : 0) + (groupWords.includes(word) ? 1 : 0),
    0
  )
  const more = Object.hasOwn(MORE_WORDS, tool.name) ? MORE_WORDS[tool.name]! : []
  const isCalledSo =
    matchesDirectToolKeyword(tool.name, query) ||
    more.some((word) => (isLatin(word) ? words.includes(word) : query.includes(word)))
  return hits + (isCalledSo ? 12 : 0)
}

const takes = (tool: EntranceMcpTool): string => `Parameters: ${JSON.stringify(tool.inputSchema)}`

/** `mine`: what this employee may use in this chat. Nothing else is found or named. */
export function findToolsText(query: string, mine: readonly EntranceMcpTool[]): string {
  const asked = query.trim().toLowerCase().slice(0, 400)
  const words = wordsOf(asked)
  const ranked = mine
    .map((tool) => ({ tool, score: scoreOf(tool, asked, words) }))
    .filter(({ score }) => score > 0)
    .toSorted((a, b) => b.score - a.score)
  const best = ranked[0]?.score ?? 0
  // One named outright needs no neighbours that only share a word with it.
  const named = ranked.filter(({ score }) => score >= 1_000)
  const own = new Set(mine.map(({ name }) => name))
  const notOwn = TOOL_ENTRANCE_TOOLS.filter((name) => !own.has(name) && asked.split(/[^a-z0-9_]+/).includes(name))
  if (named.length === 0 && notOwn.length > 0) {
    return `Not available to you in this chat: ${notOwn.join(', ')}.`
  }
  const found = (named.length > 0 ? named : ranked.filter(({ score }) => score * 3 >= best))
    .slice(0, MAX_FOUND)
    .map(({ tool }) => tool)
  if (found.length === 0) {
    return `None of your tools fits these words. You have: ${mine.map(({ name }) => name).join(', ')}.`
  }
  return [
    `Call one with \`${USE_TOOL}\`: {"name": "${found[0]!.name}", "arguments": {...}}.`,
    ...found.map((tool) => `## ${tool.name}\n${tool.description}\n${takes(tool)}`)
  ].join('\n\n')
}

/** What is missing in a call to a tool whose parameters the employee may never have seen; null when nothing is. */
export function missingArguments(tool: EntranceMcpTool, args: Record<string, unknown>): string | null {
  const required = Array.isArray(tool.inputSchema.required) ? tool.inputSchema.required : []
  const missing = required.filter((name) => typeof name === 'string' && args[name] === undefined)
  return missing.length > 0
    ? `Nothing was done: ${tool.name} also needs ${missing.join(', ')}. Give \`arguments\` as one object, or as its JSON text. ${takes(tool)}`
    : null
}
