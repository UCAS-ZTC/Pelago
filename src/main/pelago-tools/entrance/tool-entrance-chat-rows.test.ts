// A call at the tool entrance reads in the chat like the same tool of Pelago Direct, whichever engine made it.
import { describe, expect, it } from 'vitest'
import { ANTIGRAVITY_ACP_DIALECT } from '../../acp/acp-dialects/antigravity-dialect'
import { AcpTimelineTranslator } from '../../acp/timeline/acp-timeline-translator'
import { codexItemBody } from '../../codex/structured/items/codex-structured-item-translation'

const args = { query: '国庆放假' }

const codex = (server: string, tool: string) =>
  codexItemBody({ id: 'c1', type: 'mcpToolCall', server, tool, arguments: args, status: 'completed' })

describe('rows of the tool entrance', () => {
  it('Codex: the tool itself, not a tool server’s', () => {
    expect(codex('pelago', 'web_search')).toMatchObject({ name: 'web_search', input: args })
    expect(codex('pelago', 'web_search')).not.toHaveProperty('mcpIdentity')
  })

  it('a tool called through `use_tool` is that tool on both engines', () => {
    const use = { name: 'undo_file_change', arguments: { path: 'a.docx' } }
    const row = codexItemBody({ id: 'c1', type: 'mcpToolCall', server: 'pelago', tool: 'use_tool', arguments: use, status: 'completed' })
    expect(row).toMatchObject({ name: 'undo_file_change', input: { path: 'a.docx' } })
    expect(row).not.toHaveProperty('mcpIdentity')
    const given = { ServerName: 'pelago', ToolName: 'use_tool', Arguments: use }
    expect(ANTIGRAVITY_ACP_DIALECT.pelagoToolCall?.(given)).toEqual({ tool: 'undo_file_change', args: { path: 'a.docx' } })
  })

  it.each([
    ['shop-orders', 'web_search'],
    ['pelago', 'something_else']
  ])('Codex: %s / %s stays a tool server’s', (server, tool) => {
    expect(codex(server, tool)).toMatchObject({ name: `${server}/${tool}`, mcpIdentity: { server, tool } })
  })

  it('Antigravity: the tool and its arguments, also when it ends without repeating them', () => {
    const given = { ServerName: 'pelago', ToolName: 'web_search', Arguments: args }
    expect(ANTIGRAVITY_ACP_DIALECT.pelagoToolCall?.(given)).toEqual({ tool: 'web_search', args })
    expect(ANTIGRAVITY_ACP_DIALECT.pelagoToolCall?.({ ...given, ServerName: 'shop' })).toBeNull()
    expect(ANTIGRAVITY_ACP_DIALECT.pelagoToolCall?.({ command: 'pelago bot list' })).toBeNull()
    expect(ANTIGRAVITY_ACP_DIALECT.pelagoToolCall?.(undefined)).toBeNull()

    const translator = new AcpTimelineTranslator({ sessionId: 's', dialect: ANTIGRAVITY_ACP_DIALECT })
    translator.openPrompt('m', 1)
    const rows = (update: Record<string, unknown>) =>
      translator
        .notification('session/update', { sessionId: 's', update }, 2)
        .flatMap((event) => ('body' in event && event.body?.kind === 'tool-call' ? [event.body] : []))
    const start = { sessionUpdate: 'tool_call', toolCallId: 't1', kind: 'execute', title: 'MCP Tool web_search' }
    expect(rows({ ...start, status: 'in_progress', rawInput: given })).toMatchObject([
      { name: 'web_search', input: args, state: 'running' }
    ])
    const end = { sessionUpdate: 'tool_call_update', toolCallId: 't1', name: 'execute', status: 'completed' }
    expect(rows(end)).toMatchObject([{ name: 'web_search', input: args, state: 'completed' }])
  })
})
