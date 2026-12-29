import { describe, expect, it, vi } from 'vitest'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import { automationRunErrorText, failedTaskFacts, runNeedsNoAttention, startOfReply, turnFailureOwner, turnFailureResult } from './ztc-event-failure-facts'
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

  it('passes on what was said, never the code for having nothing to say', () => {
    expect(startOfReply('NO_REPLY')).toBe('')
    expect(startOfReply('Checked the inbox.\nNO_REPLY')).toBe('Checked the inbox.')
    expect(startOfReply('x'.repeat(900))).toHaveLength(500)
    expect(startOfReply('Done.\n```orca-result\n{"ok":true}\n```')).toBe('Done.')
  })

  it('says who does a failed task, what it asks for and how it last went', () => {
    const run = (id: string, scheduledFor: number, status: AutomationRun['status'], automationId = 'a1') => ({
      id, automationId, scheduledFor, status
    })
    const runtime = {
      ...runtimeWith(run('r1', 10, 'completed'), run('r2', 20, 'dispatch_failed'), run('r3', 30, 'skipped_missed'),
        run('r4', 40, 'completed'), run('r5', 50, 'completed'), run('x', 60, 'completed', 'a2'), run('now', 70, 'dispatch_failed')),
      bots: { list: () => [{ id: 'b1', name: 'Li' }] }
    }
    const automation = { prompt: 'Sum up sales', bot: { botId: 'b1', runsIn: 'new', resultsTo: 'chat' } } as const
    expect(failedTaskFacts(runtime, automation, { id: 'now', automationId: 'a1' })).toEqual({
      doneBy: 'Li',
      task: 'Sum up sales',
      earlierRuns: [{ at: 50, ok: true }, { at: 40, ok: true }, { at: 20, ok: false }]
    })
    expect(failedTaskFacts(runtime, undefined, { id: 'y', automationId: 'a3' })).toEqual({ earlierRuns: [] })
  })

  it('calls nobody for a run that somebody stopped or that was skipped on purpose', () => {
    const run = (status: AutomationRun['status'], errorCode?: string) => runNeedsNoAttention({ status, errorCode })
    expect(run('dispatch_failed', 'stopped')).toBe(true)
    expect(run('dispatch_failed', 'runCancelled')).toBe(true)
    expect(run('skipped_precheck')).toBe(true)
    expect(run('skipped_missed')).toBe(true)
    expect(run('skipped_unavailable', 'botPaused')).toBe(true)
    // Only the owner can sign in, so they have to hear of it.
    expect(run('skipped_needs_interactive_auth')).toBe(false)
    expect(run('dispatch_failed')).toBe(false)
    expect(run('dispatch_failed', 'agentInterrupted')).toBe(false)
    expect(run('completed')).toBe(false)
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
