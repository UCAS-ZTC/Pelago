// The owner added a tool for the shop's orders. Asked for the sales of a month, an employee on Pelago Direct said that
// there was no data: the tool stood behind a switch, as a bare name.
import { describe, expect, it } from 'vitest'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import { createCompactToolController, ENABLE_TOOLS_TOOL_NAME } from './pelago-direct-compact-tools'
import { PELAGO_DIRECT_TOOL_NAMES } from './pelago-direct-tool-definitions'

const tool = (name: string, description = name): ModelFabricIrTool => ({
  name,
  description,
  inputSchema: { type: 'object', properties: { date: { type: 'string', description: 'A day' } } }
})
const own = (count: number) =>
  Array.from({ length: count }, (_, i) => tool(`mcp__shop__tool_${i}`, `Orders of the shop,\n part ${i}`))
const names = (tools: readonly ModelFabricIrTool[]) => tools.map(({ name }) => name)

it('shows a few own tools whole from the start, behind the core ones', () => {
  const controller = createCompactToolController([tool('mcp__shop__list_orders'), tool('read_file'), tool('browser_open')])
  expect(names(controller.getActiveTools())).toEqual(['read_file', 'mcp__shop__list_orders', ENABLE_TOOLS_TOOL_NAME])
  expect(JSON.stringify(controller.getActiveTools()[1])).toContain('A day')
  expect(controller.isActive('mcp__shop__list_orders')).toBe(true)
  expect(controller.getInitialDeferredCategories()).toEqual(['browser'])
})

it('says what many own tools are for, and still opens them on demand', () => {
  const controller = createCompactToolController([tool('read_file'), ...own(25)])
  expect(names(controller.getActiveTools())).toEqual(['read_file', ENABLE_TOOLS_TOOL_NAME])
  const text = controller.getActiveTools()[1]!.description!
  expect(text).toContain('mcp__shop__tool_0: Orders of the shop, part 0')
  expect(text).toContain('before you say that something is missing')
  expect(text).toContain('+5 more')
  controller.expand({ names: ['mcp__shop__tool_3'] })
  expect(names(controller.getActiveTools())).toEqual(['read_file', ENABLE_TOOLS_TOOL_NAME, 'mcp__shop__tool_3'])
})

describe('tools of Pelago that are not loaded yet', () => {
  it('are all named, so that nobody says that a deck cannot be changed', () => {
    const all = PELAGO_DIRECT_TOOL_NAMES.map((name) => tool(name))
    const active = createCompactToolController(all).getActiveTools()
    const loader = active.find(({ name }) => name === ENABLE_TOOLS_TOOL_NAME)!
    const seen = new Set(active.map(({ name }) => name))
    const hidden = all.filter(({ name }) => !seen.has(name) && !loader.description!.includes(name))
    expect(hidden).toEqual([])
    expect(loader.description).toContain('edit_presentation')
    expect(loader.description).toContain('before you say that you cannot do something')
    // One line for the model at every step: names only.
    expect(loader.description!.length).toBeLessThan(2_400)
  })
})
