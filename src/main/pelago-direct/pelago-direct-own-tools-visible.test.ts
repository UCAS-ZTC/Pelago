// The owner added a tool for the shop's orders. Asked for the sales of a month, an employee on Pelago Direct said that
// there was no data: the tool stood behind a switch, as a bare name.
import { expect, it } from 'vitest'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import { createCompactToolController, ENABLE_TOOLS_TOOL_NAME } from './pelago-direct-compact-tools'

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
