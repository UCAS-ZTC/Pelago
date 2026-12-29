import { describe, expect, it } from 'vitest'
import type { AutomationRunStatus } from '../../../shared/automations/history/automation-run'
import { scheduledTaskOfChat } from './pelago-unattended-work'

const sources = (status: AutomationRunStatus, chatSessionId = 'run-chat') => ({
  listAutomationRuns: () => [{ automationId: 'a1', chatSessionId, status }],
  requireStore: () => ({ listAutomations: () => [{ id: 'a1', name: 'Morning report' }] }),
  bots: { list: () => [{ id: 'ada', chatSessionId: 'home' }] }
})

describe('work nobody is watching', () => {
  it('is a scheduled task running in a chat of its own', () => {
    expect(scheduledTaskOfChat(sources('dispatched'), 'run-chat', 'ada')).toBe('Morning report')
    expect(scheduledTaskOfChat(sources('dispatched'), 'other', 'ada')).toBeNull()
  })

  it('is over with the run, and never in the main chat, where the owner may be talking', () => {
    expect(scheduledTaskOfChat(sources('completed'), 'run-chat', 'ada')).toBeNull()
    expect(scheduledTaskOfChat(sources('dispatched', 'home'), 'home', 'ada')).toBeNull()
  })
})
