import { expect, it, vi } from 'vitest'
import type { CodexSession } from '../session-lifecycle/codex-structured-session-state'
import { CodexEmployeeActions } from './codex-employee-actions'

// As codex-cli 0.180 reports it.
const said = (status: string) => ({
  threadId: 't1',
  name: 'shop-orders',
  environmentId: null,
  status,
  durationMs: 106,
  error: status === 'failed' ? 'MCP client for `shop-orders` failed to start' : null,
  failureReason: null
})

it('tells Pelago of a tool server that did not start for an employee', () => {
  const toolServerFailed = vi.fn()
  const desk = { covers: (id: string) => id === 'employee', answer: vi.fn(), ended: vi.fn(), toolServerFailed }
  const actions = new CodexEmployeeActions(() => desk)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: not read for this message.
  const session = {} as CodexSession
  actions.observe('employee', session, 'mcpServer/startupStatus/updated', said('starting'))
  actions.observe('employee', session, 'mcpServer/startupStatus/updated', said('ready'))
  actions.observe('somebody', session, 'mcpServer/startupStatus/updated', said('failed'))
  expect(toolServerFailed).not.toHaveBeenCalled()
  actions.observe('employee', session, 'mcpServer/startupStatus/updated', said('failed'))
  expect(toolServerFailed.mock.calls).toEqual([['shop-orders']])
})
