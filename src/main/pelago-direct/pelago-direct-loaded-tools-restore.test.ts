import { describe, expect, it, vi } from 'vitest'
import type { ModelFabricIrTool } from '../model-fabric/model-fabric-ir-types'
import { createCompactToolController, ENABLE_TOOLS_TOOL_NAME } from './pelago-direct-compact-tools'
import { restoreLoadedTools } from './pelago-direct-loaded-tools-restore'

const tool = (name: string): ModelFabricIrTool => ({ name, description: name, inputSchema: { type: 'object' } })
const TOOLS = ['read_file', 'run_shell', 'shared_memory_write', 'teammate_send', 'delete_file', 'vault_http_request'].map(tool)

type Row = { sequence: number; name: string; answer?: string; helper?: boolean }

function chat(rows: readonly Row[], floor: { epoch: string; sequence: number } | null = null) {
  const visitItems = vi.fn(async (_filter: unknown, visit: (...args: unknown[]) => void) => {
    for (const { sequence, name, answer, helper } of rows) {
      const body = { kind: 'tool-call', name, state: 'completed', output: { head: answer ?? 'ok' } }
      visit(`item-${sequence}`, sequence, body, null, {
        itemId: `item-${sequence}`,
        sequence,
        body,
        ...(helper ? { agentId: 'helper-1', producer: { kind: 'agent', agentId: 'helper-1' } } : {})
      })
    }
  })
  const reads = { cursor: async () => ({ epoch: 'e1', sequence: 99 }), contextFloor: async () => floor, visitItems }
  return { reads: reads as never, visitItems }
}

const shown = (loaded: Set<string>): string[] =>
  createCompactToolController(TOOLS, loaded)
    .getActiveTools()
    .map(({ name }) => name)

describe('handing work out', () => {
  const all = [...TOOLS, tool('delegation_dispatch'), tool('delegation_progress'), tool('delegation_list')]
  const names = (loaded: Set<string>): string[] =>
    createCompactToolController(all, loaded).getActiveTools().map(({ name }) => name)

  it('puts the tool for passing changes on behind all that is there, once, and it stays after a restart', async () => {
    const loaded = new Set<string>()
    const live = createCompactToolController(all, loaded)
    const before = live.getActiveTools().map(({ name }) => name)
    expect(before).toContain('delegation_dispatch')
    expect(before).not.toContain('delegation_progress')
    live.autoActivateIfAuthorized('delegation_dispatch')
    live.autoActivateIfAuthorized('delegation_dispatch')
    expect(live.getActiveTools().map(({ name }) => name)).toEqual([...before, 'delegation_progress'])
    expect(names(loaded)).toEqual([...before, 'delegation_progress'])
    const after = new Set<string>()
    await restoreLoadedTools(after, chat([{ sequence: 4, name: 'delegation_dispatch' }]).reads)
    expect(names(after)).toEqual([...before, 'delegation_progress'])
  })
})

describe('tools that a chat had loaded before Pelago was restarted', () => {
  const answer = createCompactToolController(TOOLS, new Set()).expand({ categories: ['collaboration'] }).text

  it('are there again, in the order in which they came', async () => {
    const before = new Set<string>()
    const live = createCompactToolController(TOOLS, before)
    live.autoActivateIfAuthorized('delete_file')
    live.expand({ categories: ['collaboration'] })
    const after = new Set<string>()
    // The record may hand its rows over in any order.
    const { reads } = chat([
      { sequence: 9, name: ENABLE_TOOLS_TOOL_NAME, answer },
      { sequence: 4, name: 'delete_file' },
      { sequence: 6, name: 'read_file' }
    ])
    await restoreLoadedTools(after, reads)
    expect(shown(after)).toEqual(shown(before))
    expect(shown(after)).toContain('shared_memory_write')
    expect(shown(after)).not.toContain('vault_http_request')
  })

  it('stay away when the chat was cleared since, when a helper loaded them, or when they are not allowed any more', async () => {
    const cleared = new Set<string>()
    await restoreLoadedTools(cleared, chat([{ sequence: 3, name: ENABLE_TOOLS_TOOL_NAME, answer }], { epoch: 'e1', sequence: 5 }).reads)
    expect(shown(cleared)).not.toContain('shared_memory_write')
    const olderMark = new Set<string>()
    await restoreLoadedTools(olderMark, chat([{ sequence: 3, name: ENABLE_TOOLS_TOOL_NAME, answer }], { epoch: 'e0', sequence: 5 }).reads)
    expect(shown(olderMark)).toContain('shared_memory_write')
    const helpers = new Set<string>()
    await restoreLoadedTools(helpers, chat([{ sequence: 3, name: ENABLE_TOOLS_TOOL_NAME, answer, helper: true }]).reads)
    expect(shown(helpers)).not.toContain('shared_memory_write')
    const gone = new Set<string>()
    await restoreLoadedTools(gone, chat([{ sequence: 3, name: 'browser_open' }]).reads)
    expect(shown(gone)).not.toContain('browser_open')
  })

  it('are looked up once for a chat, and again only when the record could not be read', async () => {
    const loaded = new Set<string>()
    const visit = vi.fn().mockRejectedValue(new Error('locked'))
    const broken = { cursor: async () => null, contextFloor: async () => null, visitItems: visit }
    await expect(restoreLoadedTools(loaded, broken as never)).rejects.toThrow('locked')
    const { reads, visitItems } = chat([{ sequence: 3, name: ENABLE_TOOLS_TOOL_NAME, answer }])
    await restoreLoadedTools(loaded, reads)
    await restoreLoadedTools(loaded, reads)
    expect(visitItems).toHaveBeenCalledTimes(1)
    expect(loaded).toContain('teammate_send')
  })
})
