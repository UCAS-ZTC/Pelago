import { describe, expect, it, vi } from 'vitest'
import type { AutomationRun } from '../../../shared/automations/history/automation-run'
import {
  automationRunErrorText,
  failedTaskFacts,
  isTransientModelFailureError,
  runNeedsNoAttention,
  startOfReply,
  TRANSIENT_CHAT_FAILURE_WINDOW_MS,
  TransientChatFailureTracker,
  turnFailureOwner,
  turnFailureResult
} from './ztc-event-failure-facts'
import {
  emitLocalGitChangedToZtcEvents,
  isUserInitiatedTurnInSnapshot,
  startFailureReason
} from './ztc-event-producers'

const runtimeWith = (...runs: Partial<AutomationRun>[]) => ({
  listAutomationRuns: () => runs as AutomationRun[]
})

describe('failure facts', () => {
  it('says why a program never started, as its row in the chat has it', async () => {
    // The keys as they stood in a real chat.
    const body = {
      kind: 'status' as const,
      text: "Pelago couldn't prepare Codex to start.",
      failure: { kind: 'launchPreparationFailed', detail: { text: 'Model "big" is disabled.', audience: 'log' } }
    }
    const asked: string[] = []
    const reads = {
      itemDetail: async (itemId: string) => {
        asked.push(itemId)
        return itemId.endsWith('1798598911548-14e0') ? ({ body } as never) : null
      }
    }
    expect(await startFailureReason(reads, 'orca:1798598911548-14e0')).toBe(
      'Pelago couldn\'t prepare Codex to start. Model "big" is disabled.'
    )
    expect(asked).toEqual(['orca:start-failure%3A1798598911548-14e0'])
    expect(await startFailureReason(reads, 'orca:another')).toBeUndefined()
    expect(await startFailureReason(reads, '019-codex-turn')).toBeUndefined()
  })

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

  it('recognizes transient model network and busy-service errors without catching auth, billing, or local errors', () => {
    for (const transient of [
      'upstream_stream_reset: Upstream connection closed unexpectedly mid-stream.',
      'upstream_network_error: connect ECONNREFUSED 127.0.0.1:11434',
      'upstream_timeout: Upstream connection timed out after 30000ms.',
      'HTTP 429 Too Many Requests',
      '[HTTP 429] Rate limit reached',
      'Upstream request failed with HTTP 502.',
      '[HTTP 503] Service Unavailable',
      'HTTP 504 Gateway Timeout',
      '[HTTP 529] Overloaded',
      'Upstream connection timed out after 30000ms.',
      'fetch failed'
    ]) {
      expect(isTransientModelFailureError(transient)).toBe(true)
    }

    for (const nonTransient of [
      '',
      null,
      undefined,
      'HTTP 401 Unauthorized',
      'HTTP 403 Forbidden',
      'HTTP 500 Internal Server Error',
      '[HTTP 429] insufficient_quota: You exceeded your current quota',
      'upstream_html_response: Upstream returned an HTML page instead of API JSON.',
      'The disk is full'
    ]) {
      expect(isTransientModelFailureError(nonTransient)).toBe(false)
    }
  })

  it('suppresses triage for user-initiated transient chat failures until a bot hits 3 within 30 minutes', () => {
    const tracker = new TransientChatFailureTracker()
    const base = {
      sessionId: 'chat-1',
      failed: true,
      delegated: false,
      homeChatId: 'chat-1',
      botId: 'writer',
      error: 'upstream_stream_reset: socket closed',
      userInitiated: true,
      transientTracker: tracker
    }
    const t0 = 1_000_000

    // 1st and 2nd transient errors in 30 min are marked transientHandled.
    expect(turnFailureOwner(runtimeWith(), { ...base, now: t0 })).toEqual({ transientHandled: true })
    expect(turnFailureOwner(runtimeWith(), { ...base, now: t0 + 5 * 60_000 })).toEqual({
      transientHandled: true
    })
    // Another bot has an independent counter.
    expect(turnFailureOwner(runtimeWith(), { ...base, botId: 'other', now: t0 + 6 * 60_000 })).toEqual({
      transientHandled: true
    })
    // 3rd transient error for the same bot within 30 min escalates normally (no transientHandled).
    expect(turnFailureOwner(runtimeWith(), { ...base, now: t0 + 10 * 60_000 })).toEqual({})

    // Once earlier timestamps age past 30 min, suppression resumes until 3 occur in the new window.
    const later = t0 + TRANSIENT_CHAT_FAILURE_WINDOW_MS + 11 * 60_000
    expect(turnFailureOwner(runtimeWith(), { ...base, now: later })).toEqual({
      transientHandled: true
    })

    // Non-user-initiated turns, non-transient errors, delegations, and automations keep existing behavior.
    expect(turnFailureOwner(runtimeWith(), { ...base, userInitiated: false, now: later + 1 })).toEqual(
      {}
    )
    expect(
      turnFailureOwner(runtimeWith(), { ...base, error: 'HTTP 401 Unauthorized', now: later + 2 })
    ).toEqual({})
    expect(
      turnFailureOwner(runtimeWith(), { ...base, delegated: true, now: later + 3 })
    ).toEqual({ delegationHandled: true })
    expect(
      turnFailureOwner(runtimeWith({ chatSessionId: 'chat-1', status: 'dispatched' }), {
        ...base,
        now: later + 4
      })
    ).toEqual({ automationHandled: true })
  })

  it('distinguishes user-typed chat turns from connector wakes and host-originated turns', () => {
    const turnItem = {
      itemId: 'turn-row-1',
      revision: 1,
      sequence: 2,
      observedAt: 2000,
      body: {
        kind: 'turn' as const,
        turnId: 't1',
        state: 'completed' as const,
        outcome: 'failure' as const,
        userItemId: 'orca:msg-1',
        startedAt: 1000,
        completedAt: 2000
      }
    }
    const baseUserMsg = {
      itemId: 'orca:msg-1',
      revision: 1,
      sequence: 1,
      observedAt: 1000,
      body: {
        kind: 'message' as const,
        role: 'user' as const,
        state: 'completed' as const,
        blocks: [{ type: 'text' as const, text: 'hello' }]
      }
    }
    const clientSend = {
      clientMessageId: 'msg-1',
      origin: 'client' as const,
      source: { kind: 'user' as const }
    }
    expect(
      isUserInitiatedTurnInSnapshot(
        { items: [baseUserMsg, turnItem] as never, submissions: [clientSend] as never },
        't1'
      )
    ).toBe(true)
    // Event wake stamped origin: 'connector' is not user-initiated.
    expect(
      isUserInitiatedTurnInSnapshot(
        {
          items: [
            { ...baseUserMsg, body: { ...baseUserMsg.body, origin: 'connector' } },
            turnItem
          ] as never,
          submissions: [clientSend] as never
        },
        't1'
      )
    ).toBe(false)
    // Host-originated send is not user-initiated.
    expect(
      isUserInitiatedTurnInSnapshot(
        {
          items: [baseUserMsg, turnItem] as never,
          submissions: [{ clientMessageId: 'msg-1', origin: 'host' }] as never
        },
        't1'
      )
    ).toBe(false)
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
