// The short list and the way to the rest: what each role sees at the start, what it costs, and what it can find.
import { expect, it } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import {
  coreEntranceTools,
  isToolEntranceTool,
  TOOL_ENTRANCE_TOOLS
} from '../../../shared/ztc-bots/pelago-tool-entrance'
import { selectDirectCollabToolsForSession } from '../../pelago-direct/pelago-direct-collab-tool-defs'
import { toolsForDirectMode } from '../../pelago-direct/pelago-direct-tool-policy'
import {
  FIND_TOOLS_DEFINITION,
  findToolsText,
  missingArguments,
  shortInList,
  USE_TOOL_DEFINITION
} from './tool-entrance-find'
import type { EntranceMcpTool } from './tool-entrance-mcp'

const ROLES = ['member', 'lead', 'chief'] as const

function toolsOf(role: (typeof ROLES)[number], isScheduledRun = false): EntranceMcpTool[] {
  const bot = { id: role, name: role, agent: 'codex', org: { role } } as unknown as Bot
  const collab = selectDirectCollabToolsForSession({
    bot,
    isBotHomeSession: true,
    actsForOwner: true,
    hasCollabServices: true,
    policy: 'balanced',
    readOnlyMode: null,
    interactionMode: 'default',
    hasChatApp: true,
    hasSubordinates: role !== 'member',
    isAutomationRunSession: isScheduledRun
  })
  return toolsForDirectMode(null, 'default', [], collab, true, true, true)
    .filter(({ name }) => isToolEntranceTool(name))
    .map(({ name, description, inputSchema }) => ({
      name,
      description: description ?? '',
      inputSchema: inputSchema as Record<string, unknown>,
      annotations: { readOnlyHint: false }
    }))
}

const listOf = (mine: readonly EntranceMcpTool[]) => [
  ...coreEntranceTools(mine).map(shortInList),
  FIND_TOOLS_DEFINITION,
  USE_TOOL_DEFINITION
]
const foundBy = (query: string, mine: readonly EntranceMcpTool[]): string[] =>
  [...findToolsText(query, mine).matchAll(/^## (\S+)/gm)].map(([, name]) => name!)

it.each(ROLES.flatMap((role) => [false, true].map((isRun) => [role, isRun] as const)))(
  'the list of a %s stays short (scheduled run: %s)',
  (role, isRun) => {
    const mine = toolsOf(role, isRun)
    const size = JSON.stringify(listOf(mine)).length
    expect(size).toBeLessThan(JSON.stringify(mine).length / 4)
    // In short words, with every parameter; `find_tools` explains the same tool in full.
    for (const tool of coreEntranceTools(mine)) {
      const short = shortInList(tool)
      expect(Object.keys(short.inputSchema.properties ?? {})).toEqual(Object.keys(tool.inputSchema.properties ?? {}))
      expect(short.inputSchema.required).toEqual(tool.inputSchema.required)
      expect(findToolsText(tool.name, mine)).toContain(tool.description)
    }
  }
)

it('ends a task with the report and a scheduled run with its result', () => {
  const names = (isRun: boolean) => coreEntranceTools(toolsOf('member', isRun)).map(({ name }) => name)
  expect(names(false)).toEqual(expect.arrayContaining(['delegation_report', 'delegation_ask', 'read_file']))
  expect(names(false)).not.toContain('run_result')
  expect(names(true)).toContain('run_result')
  expect(names(true)).not.toContain('delegation_report')
})

it('every tool of a role is in its list or found by its name, and no other is found or named', () => {
  for (const role of ROLES) {
    const mine = toolsOf(role)
    const own = new Set(mine.map(({ name }) => name))
    for (const name of TOOL_ENTRANCE_TOOLS) {
      const text = findToolsText(name, mine)
      expect(foundBy(name, mine), `${role} ${name}`).toEqual(own.has(name) ? [name] : [])
      if (!own.has(name)) {
        expect(text).toBe(`Not available to you in this chat: ${name}.`)
      }
    }
  }
})

it('names no tool of a role in the text that all employees share', () => {
  const member = new Set(toolsOf('member').map(({ name }) => name))
  const described = JSON.stringify(FIND_TOOLS_DEFINITION)
  for (const name of TOOL_ENTRANCE_TOOLS.filter((tool) => !member.has(tool))) {
    expect(described).not.toContain(name)
  }
})

it.each([
  ['undo file', 'undo_file_change'],
  ['\u64a4\u9500', 'undo_file_change'],
  ['\u53d1\u90ae\u4ef6', 'draft_email'],
  ['\u5b9a\u65f6\u4efb\u52a1', 'automation_create'],
  ['schedule', 'automation_create'],
  ['excel table', 'create_spreadsheet'],
  ['\u505a\u5e7b\u706f\u7247', 'generate_presentation'],
  ['\u5ba1\u6279', 'approval_request'],
  ['browser', 'browser_open'],
  ['\u4e0a\u4f20\u5230\u670d\u52a1\u5668', 'server_copy'],
  ['\u95ee\u540c\u4e8b', 'teammate_send']
])('finds by "%s": %s, at most five, with all it takes', (query, tool) => {
  const mine = toolsOf('member')
  const found = foundBy(query, mine)
  expect(found).toContain(tool)
  expect(found.length).toBeLessThanOrEqual(5)
  const { description, inputSchema } = mine.find(({ name }) => name === tool)!
  const text = findToolsText(query, mine)
  expect(text).toContain(description)
  expect(text).toContain(JSON.stringify(inputSchema))
})

it('says what there is when nothing fits, and what is missing in a call', () => {
  const mine = toolsOf('member')
  expect(findToolsText('zzz', mine)).toContain('undo_file_change')
  expect(findToolsText('', mine)).toContain('undo_file_change')
  const undo = mine.find(({ name }) => name === 'undo_file_change')!
  expect(missingArguments(undo, {})).toMatch(/^Nothing was done: .*path.*Parameters: \{/)
  expect(missingArguments(undo, { path: 'a.docx' })).toBeNull()
})
