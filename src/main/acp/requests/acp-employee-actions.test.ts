import { expect, it, vi } from 'vitest'
import type { EmployeeActionDesk } from '../../employee-actions/employee-action'
import type { AcpDialect } from '../acp-dialects/acp-dialect'
import type { SessionUpdate } from '../generated/acp-protocol.generated'
import type { AcpSessionEvent } from '../protocol/acp-session-events'
import { createAcpRefusalContinuation } from '../turns/acp-refusal-continuation'
import { AcpEmployeeActions } from './acp-employee-actions'

const event = (update: SessionUpdate): AcpSessionEvent =>
  ({ kind: 'known', notification: { sessionId: 's', update } }) as AcpSessionEvent

it('tells the model what was put right after a step, also when it has already said that it is done', () => {
  const told = createAcpRefusalContinuation({ dialect: {} as AcpDialect, mode: 'chat' })
  const ended = vi.fn<EmployeeActionDesk['ended']>()
  const desk = { covers: () => true, answer: vi.fn(), ended } as unknown as EmployeeActionDesk
  const actions = new AcpEmployeeActions(desk, 's', '/h', told.noteRefusal)
  told.beginTurn('m1')
  const call = { toolCallId: 'c1', kind: 'execute', title: 'python over.py' } as const
  actions.observe(event({ sessionUpdate: 'tool_call', ...call, status: 'in_progress' }))
  actions.observe(
    event({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed' })
  )
  ended.mock.calls[0]![0].tell!('Its earlier content was put back.')
  told.noteRefusal({ toolCallId: 'c2', reason: 'Another step.' })
  told.observeEvent(
    event({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'All done.' } })
  )
  const next = told.takeContinuation('m1')
  expect(next).toContain('This step ran.')
  expect(next).toContain('Its earlier content was put back.')
  expect(next).not.toContain('Another step.')
  expect(told.takeContinuation('m1')).toBeNull()
})
