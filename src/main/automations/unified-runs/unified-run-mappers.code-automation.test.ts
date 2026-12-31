import { describe, expect, it } from 'vitest'
import type { Automation } from '../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { mapAutomationRunToUnified } from './unified-run-mappers'

function makeCompletedRun(id: string, automationId: string): AutomationRun {
  const now = Date.parse('2026-12-30T10:00:00Z')
  return {
    id,
    automationId,
    title: 'Nightly build',
    scheduledFor: now,
    status: 'completed',
    trigger: 'scheduled',
    workspaceId: 'ws-1',
    workspaceDisplayName: 'App',
    sessionKind: 'chat',
    chatSessionId: 'sess-1',
    terminalSessionId: null,
    terminalPaneKey: null,
    terminalPtyId: null,
    outputSnapshot: { format: 'plain_text', content: 'ok', capturedAt: now + 1_000, truncated: false },
    precheckResult: null,
    usage: null,
    error: null,
    startedAt: now,
    dispatchedAt: now,
    createdAt: now
  }
}

describe('mapAutomationRunToUnified code automation completion outcome', () => {
  it('maps completed code/workspace automations without explicit outcome to done so filtering by Successful/Done includes them', () => {
    const codeAuto = {
      id: 'auto-code',
      name: 'Nightly Lint',
      enabled: true,
      timezone: 'UTC',
      createdAt: 1_000,
      updatedAt: 1_000,
      repoId: 'repo-1'
    } as unknown as Automation

    const mapped = mapAutomationRunToUnified({
      run: makeCompletedRun('run-code-1', 'auto-code'),
      automation: codeAuto,
      botNameById: new Map(),
      now: Date.parse('2026-12-30T10:05:00Z'),
      scrub: (s) => s
    })

    expect(mapped.outcome).toBe('done')
  })

  it('claims nothing about a run whose automation was deleted', () => {
    const mapped = mapAutomationRunToUnified({
      run: makeCompletedRun('run-gone-1', 'auto-gone'),
      automation: undefined,
      botNameById: new Map(),
      now: Date.parse('2026-12-30T10:05:00Z'),
      scrub: (s) => s
    })
    expect(mapped.outcome).toBe('unspecified')
  })

  it('keeps completed bot automations without explicit outcome as unspecified', () => {
    const botAuto = {
      id: 'auto-bot',
      name: 'Bot Check',
      enabled: true,
      timezone: 'UTC',
      createdAt: 1_000,
      updatedAt: 1_000,
      bot: { botId: 'bot-1' }
    } as unknown as Automation

    const mapped = mapAutomationRunToUnified({
      run: makeCompletedRun('run-bot-1', 'auto-bot'),
      automation: botAuto,
      botNameById: new Map([['bot-1', 'Alice']]),
      now: Date.parse('2026-12-30T10:05:00Z'),
      scrub: (s) => s
    })

    expect(mapped.outcome).toBe('unspecified')
  })
})
