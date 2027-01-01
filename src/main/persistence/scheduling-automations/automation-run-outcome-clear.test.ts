// Regression test for D123:
// Passing null/empty values for outcome, outcomeSummary, outcomeNeeds, or deliverables in
// updateAutomationRun must clear previously stored values rather than leaving them behind.
import { describe, expect, it } from 'vitest'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import type { PersistedState } from '../../../shared/orca-profiles/persisted-state-types'
import { updateAutomationRun, type AutomationRunOperations } from './automation-run-operations'

function runWithOutcome(): AutomationRun {
  return {
    id: 'run-clear-1',
    automationId: 'auto-1',
    title: 'Daily digest',
    scheduledFor: 1_000,
    status: 'dispatched',
    trigger: 'scheduled',
    workspaceId: 'ws-1',
    sessionKind: 'chat',
    chatSessionId: 'sess-1',
    terminalSessionId: null,
    terminalPaneKey: null,
    terminalPtyId: null,
    outputSnapshot: null,
    precheckResult: null,
    usage: null,
    error: null,
    startedAt: 1_000,
    dispatchedAt: 1_000,
    createdAt: 1_000,
    outcome: 'needs_owner',
    outcomeSummary: 'Waiting on owner approval',
    outcomeNeeds: 'Approve deployment window',
    deliverables: [{ name: 'Report', path: '/tmp/report.md' }]
  }
}

describe('updateAutomationRun clears outcome fields when explicitly nulled (D123)', () => {
  it('preserves outcome fields when omitted and clears them when explicitly set to null', () => {
    const operations: AutomationRunOperations = {
      state: { automations: [], automationRuns: [runWithOutcome()] } as unknown as PersistedState,
      flush: () => {},
      recordManualRun: () => {},
      getWorkspaceDisplayName: () => null
    }

    // Omitting outcome fields keeps previously stored values.
    const preserved = updateAutomationRun(operations, {
      runId: 'run-clear-1',
      status: 'dispatched'
    })
    expect(preserved.outcome).toBe('needs_owner')
    expect(preserved.outcomeSummary).toBe('Waiting on owner approval')
    expect(preserved.outcomeNeeds).toBe('Approve deployment window')
    expect(preserved.deliverables).toEqual([{ name: 'Report', path: '/tmp/report.md' }])

    // Explicitly passing null clears every nullable outcome field.
    const cleared = updateAutomationRun(operations, {
      runId: 'run-clear-1',
      status: 'completed',
      outcome: null,
      outcomeSummary: null,
      outcomeNeeds: null,
      deliverables: null
    })
    expect(cleared.outcome).toBeUndefined()
    expect(cleared.outcomeSummary).toBeUndefined()
    expect(cleared.outcomeNeeds).toBeUndefined()
    expect(cleared.deliverables).toBeUndefined()
  })
})
