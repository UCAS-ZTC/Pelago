import { describe, expect, it, vi } from 'vitest'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { automationRunErrorText, turnFailureOwner, turnFailureResult } from './ztc-event-failure-facts'
import { emitLocalGitChangedToZtcEvents } from './ztc-event-producers'

const runtimeWith = (...runs: Partial<AutomationRun>[]) => ({
  listAutomationRuns: () => runs as AutomationRun[]
})

describe('failure facts', () => {
  it('always gives a reason or says where to look', () => {
    expect(turnFailureResult(false, { sessionId: 's' })).toEqual({})
    expect(turnFailureResult(true, { sessionId: 's', assistantText: ' HTTP 502 ' }).error).toBe('HTTP 502')
    expect(turnFailureResult(true, { sessionId: 's', assistantText: '' }).error).toContain('chat s')
  })

  it('leaves a failed delegation or routine to its own event', () => {
    const base = { sessionId: 's', failed: true, delegated: false, homeChatId: 'home' }
    expect(turnFailureOwner(runtimeWith(), { ...base, delegated: true })).toEqual({ delegationHandled: true })
    const failedRun = { chatSessionId: 's', status: 'dispatch_failed' as const }
    expect(turnFailureOwner(runtimeWith(failedRun), base)).toEqual({ automationHandled: true })
    // An old failed run in the Home Chat says nothing about the turn that failed there now.
    expect(turnFailureOwner(runtimeWith(failedRun), { ...base, homeChatId: 's' })).toEqual({})
    const liveRun = { chatSessionId: 's', status: 'dispatched' as const }
    expect(turnFailureOwner(runtimeWith(liveRun), { ...base, homeChatId: 's' })).toEqual({ automationHandled: true })
    expect(turnFailureOwner(runtimeWith(), base)).toEqual({})
  })

  it('names the product in a stored run error', () => {
    expect(automationRunErrorText({ error: 'Orca stopped before this run could launch.' })).toBe(
      'Pelago stopped before this run could launch.'
    )
    expect(automationRunErrorText({ error: null })).toBeNull()
  })
})

describe('local.git.changed', () => {
  it('says nothing when no known checkout changed', () => {
    vi.useFakeTimers()
    try {
      const emitPassiveEvent = vi.fn()
      const repo = { id: 'r-quiet', displayName: 'r', path: '/r' }
      emitLocalGitChangedToZtcEvents({ emitPassiveEvent }, repo, [])
      vi.advanceTimersByTime(60_000)
      expect(emitPassiveEvent).not.toHaveBeenCalled()
      emitLocalGitChangedToZtcEvents({ emitPassiveEvent }, repo, null)
      vi.advanceTimersByTime(60_000)
      expect(emitPassiveEvent).toHaveBeenCalledTimes(1)
      expect(emitPassiveEvent.mock.calls[0]![1]().result).not.toHaveProperty('changedWorktrees')
    } finally {
      vi.useRealTimers()
    }
  })
})
