// Steps of employees on other programs: counted from the rows of their chat where each call leaves one.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const chat = vi.hoisted((): { rows: unknown[] } => ({ rows: [] }))
vi.mock('../bot-structured-host', () => ({
  requireStructuredHost: async () => ({
    journalReads: async () => ({
      visitItems: async (_what: unknown, visit: (id: string, sequence: number, item: unknown) => void) =>
        chat.rows.forEach((row, index) => visit(`i${index}`, index, row))
    })
  })
}))

import { recordToolCallsFromChat } from './pelago-pipeline-journal-tool-uses'
import { unusedTools } from './pelago-pipeline-must-use'
import { callsOfStep, openStepSession } from './pelago-pipeline-tool-record'

const row = (name: string, state: string, more: object = {}) => ({ kind: 'tool-call', name, input: {}, state, ...more })
const count = async (agent: string) => {
  const stepExecId = `step-${agent}-${Math.random()}`
  openStepSession(`chat-${stepExecId}`, { stepExecId, runId: 'r', nodeId: 'n', botId: 'b' })
  await recordToolCallsFromChat({ runtime: {} as never, agent: agent as never, sessionId: 's', stepExecId, vaultSecrets: [] })
  return callsOfStep(stepExecId).toolUses
}
const mustUse = { mustUseTools: [{ kind: 'mcp' as const, name: 'my.shop', operations: ['list_orders'] }] }

describe('what an employee on another program called', () => {
  beforeEach(() => {
    chat.rows = [
      row('mcp__my_shop__list_orders', 'completed'),
      row('mcp__my_shop__list_orders', 'failed', { output: { head: 'no\n connection' } }),
      row('call', 'completed', { mcpIdentity: { server: 'my.shop', tool: 'add_record' } }),
      row('Bash', 'completed'),
      row('Read', 'running')
    ]
  })

  it('is read from the chat for Claude and Codex', async () => {
    const uses = await count('claude')
    expect(uses).toEqual([
      expect.objectContaining({ kind: 'mcp', name: 'my_shop', operation: 'list_orders', calls: 2, failed: 1, lastError: 'no connection' }),
      expect.objectContaining({ kind: 'mcp', name: 'my.shop', operation: 'add_record', calls: 1, failed: 0 }),
      expect.objectContaining({ kind: 'built_in', name: 'Bash', calls: 1 })
    ])
    // The program's own spelling of the server's name is the same tool.
    expect(unusedTools(mustUse, uses)).toEqual([])
    expect(unusedTools(mustUse, [])).toHaveLength(1)
  })

  it('is read for Antigravity from what the calls name, failures included', async () => {
    const call = (tool: string) => ({ input: { ServerName: 'my.shop', ToolName: tool, Arguments: {} } })
    chat.rows = [
      row('execute', 'completed', call('list_orders')),
      row('execute', 'failed', { ...call('add_record'), output: { head: 'closed' } }),
      row('execute', 'completed', { input: { command: 'python x.py' } }),
      row('search_web', 'completed')
    ]
    const uses = await count('antigravity')
    expect(uses).toEqual([
      expect.objectContaining({ kind: 'mcp', name: 'my.shop', operation: 'list_orders', calls: 1, failed: 0 }),
      expect.objectContaining({ kind: 'mcp', name: 'my.shop', operation: 'add_record', failed: 1, lastError: 'closed' }),
      expect.objectContaining({ kind: 'built_in', name: 'execute', calls: 1 }),
      expect.objectContaining({ kind: 'built_in', name: 'search_web', calls: 1 })
    ])
    expect(unusedTools(mustUse, uses)).toEqual([])
    expect(unusedTools({ mustUseTools: [{ ...mustUse.mustUseTools[0]!, operations: ['add_record'] }] }, uses)).toHaveLength(1)
  })

  it('is unknown for the others, and nobody is sent back on a guess', async () => {
    const uses = await count('grok')
    expect(uses).toBeNull()
    expect(unusedTools(mustUse, uses)).toEqual([])
  })
})
