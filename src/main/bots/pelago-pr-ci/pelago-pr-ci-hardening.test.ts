import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProcessSpec } from '@orca/process-host/process-spec'
import type { Bot } from '../../../shared/bot-types'
import { parsePelagoCodeDeliverySummary } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import type { OrcaRuntimeService } from '../../runtime/orca-runtime'
import { setStructuredAgentSessionHost } from '../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  createPelagoPrGhClient,
  createRuntimePelagoPrCi,
  evaluatePrLifecycleTransition,
  PelagoPrCiSupervisor,
  PR_FIX_PENDING_HANG_MS,
  validateGhPrRef,
  validateGhRunId,
  type PelagoPrEscalationEvent,
  type PelagoPrSnapshot
} from './index'

function makeSnapshot(overrides: Partial<PelagoPrSnapshot> = {}): PelagoPrSnapshot {
  return {
    number: 42,
    url: 'https://github.com/pelago-ai/pelago/pull/42',
    title: 'Fix PR CI hardening',
    state: 'OPEN',
    isDraft: false,
    autoMergeEnabled: false,
    mergeable: 'MERGEABLE',
    hasReviewActivity: false,
    headRefOid: 'sha-head-1',
    headRefName: 'feat/pr-hardening',
    baseRefName: 'main',
    checksState: 'none',
    checksOver: true,
    failedChecks: [],
    updatedAtMs: 1_700_000_000_000,
    ...overrides
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('P0-14: Live PelagoPrCiRuntimeService wiring & 30m pending-hang budget hard lock', () => {
  it('wires PR URL extraction, delivery state attachment, session/bot untrack, and dispose into runtime lifecycle', async () => {
    const events: unknown[] = []
    const notifyCalls: unknown[] = []
    const mockRuntime = {
      bots: { list: () => [{ id: 'bot-1', name: 'Engineer', paused: false } as unknown as Bot] },
      pelagoOrg: { listDepartments: async () => [] },
      showManagedWorktree: async (selector: string) =>
        selector === 'id:wt-7' ? { id: 'wt-7', path: '/tmp/wt-7' } : null,
      ztcEvents: { engine: { emit: async (ev: unknown) => events.push(ev) } },
      notifyBotsChanged: (scope: unknown) => notifyCalls.push(scope)
    } as unknown as OrcaRuntimeService

    const service = createRuntimePelagoPrCi(mockRuntime, {
      ghClient: {
        viewPullRequest: async () => makeSnapshot({ checksState: 'pending', checksOver: false }),
        fetchFailedCheckLogs: async (_repo, checks) => [...checks]
      },
      canSpend: async () => ({ allowed: true })
    })

    const baseDelivery = parsePelagoCodeDeliverySummary({
      worktreeId: 'wt-7',
      repoName: 'pelago',
      branch: 'feat/pr-hardening',
      baseRef: 'main',
      changedFileCount: 2,
      addedLines: 40,
      removedLines: 5,
      files: [{ path: 'src/a.ts', status: 'modified', addedLines: 40, removedLines: 5 }],
      checks: [],
      collectedAt: '2026-12-26T12:00:00.000Z'
    })!

    const tracked = await service.trackDeliveryPullRequests({
      text: 'Opened https://www.github.com/pelago-ai/pelago/pull/42 for review.',
      deliveries: [baseDelivery],
      botId: 'bot-1',
      sessionId: 'sess-del-1'
    })

    expect(tracked.trackedRecords).toHaveLength(1)
    expect(tracked.trackedRecords[0]?.prUrl).toBe('https://github.com/pelago-ai/pelago/pull/42')
    expect(tracked.trackedRecords[0]?.prNumber).toBe(42)
    expect(tracked.deliveries[0]?.pullRequest).toEqual({
      url: 'https://github.com/pelago-ai/pelago/pull/42',
      number: 42,
      state: 'open'
    })
    expect(service.listTracked()).toHaveLength(1)

    // Session cancel cleanly untracks PRs bound to that session
    expect(service.untrackForSession('sess-del-1')).toBe(1)
    expect(service.listTracked()).toHaveLength(0)

    // Re-track with fallbackRepoPath and verify bot removal + dispose cleanup
    await service.trackDeliveryPullRequests({
      text: 'Second PR https://github.com/pelago-ai/pelago/pull/43',
      fallbackRepoPath: '/tmp/wt-8',
      botId: 'bot-1',
      sessionId: 'sess-del-2'
    })
    expect(service.listTracked()).toHaveLength(1)
    expect(service.untrackForBot('bot-1')).toBe(1)
    expect(service.listTracked()).toHaveLength(0)

    service.dispose()
    expect(service.supervisor.isDisposed()).toBe(true)
    const afterDispose = await service.trackDeliveryPullRequests({
      text: 'https://github.com/pelago-ai/pelago/pull/44',
      fallbackRepoPath: '/tmp/wt-9'
    })
    expect(afterDispose.trackedRecords).toEqual([])
  })

  it('enforces Model Routing Center budget hard lock on the 30m pending-hang (!checksOver) path', async () => {
    const failedAtMs = 1_700_000_000_000
    const nowMs = failedAtMs + PR_FIX_PENDING_HANG_MS + 1_000
    let canSpendCalls = 0
    const dispatches: number[] = []
    const escalations: PelagoPrEscalationEvent[] = []

    const supervisor = new PelagoPrCiSupervisor({
      ghClient: {
        viewPullRequest: async () =>
          makeSnapshot({
            checksState: 'failure',
            checksOver: false,
            failedAtMs,
            failedChecks: [{ name: 'unit', runId: '101', conclusion: 'FAILURE' }]
          }),
        fetchFailedCheckLogs: async (_repo, checks) => [...checks]
      },
      now: () => nowMs,
      canSpend: async () => {
        canSpendCalls += 1
        return { allowed: false, reason: 'Company daily USD hard cap reached.' }
      },
      dispatchCiFix: async ({ attempt }) => {
        dispatches.push(attempt)
      },
      notifyFounder: (ev) => {
        escalations.push(ev)
      }
    })

    const rec = supervisor.trackPullRequest({
      prUrl: 'https://github.com/pelago-ai/pelago/pull/42',
      repoPath: '/repo'
    })
    const result = await supervisor.pollNow(rec.id)

    expect(canSpendCalls).toBe(1)
    expect(dispatches).toEqual([])
    expect(result?.lifecycleState).toBe('escalated')
    expect(result?.escalationReason).toBe('budget_exhausted')
    expect(escalations).toHaveLength(1)

    // Defense-in-depth: pure state machine fails closed when requireBudgetGate=true and budgetGate is omitted
    const failClosed = evaluatePrLifecycleTransition(
      rec,
      makeSnapshot({ checksState: 'failure', checksOver: false, failedAtMs }),
      { nowMs, autoFixEnabled: true, requireBudgetGate: true }
    )
    expect(failClosed.action).toBe('escalate')
    expect(failClosed.escalationReason).toBe('budget_exhausted')
    supervisor.dispose()
  })
})

describe('P0-15: gh CLI argument & flag injection defense', () => {
  it('strictly validates prRef & runId and inserts -- before positional arguments', async () => {
    const adversarialPrRefs = [
      '--jq=.title',
      '--repo=evil/repo',
      '-R',
      '-h',
      '--json=url',
      'http://github.com/org/repo/pull/42',
      'https://user:pass@github.com/org/repo/pull/42',
      'https://github.com/org/repo/pull/42?foo=1',
      'https://github.com/org/repo/pull/42#hash',
      'feat/bad branch',
      'feat/bad\n--jq=.title',
      'feat/../escape',
      'feat/-flag',
      '0',
      ''
    ]
    for (const bad of adversarialPrRefs) {
      expect(validateGhPrRef(bad), `should reject prRef "${bad}"`).toBeNull()
    }

    expect(validateGhPrRef('https://github.com/pelago-ai/pelago/pull/42')).toBe(
      'https://github.com/pelago-ai/pelago/pull/42'
    )
    expect(validateGhPrRef('42')).toBe('42')
    expect(validateGhPrRef('feat/w1-07_ci.fix')).toBe('feat/w1-07_ci.fix')

    const adversarialRunIds = ['--log', '-R', '--repo=evil/repo', '123 --jq=.', '123\n456', '-1', 'abc', '']
    for (const bad of adversarialRunIds) {
      expect(validateGhRunId(bad), `should reject runId "${bad}"`).toBeNull()
    }
    expect(validateGhRunId('987654321')).toBe('987654321')

    const invoked: ProcessSpec[] = []
    const client = createPelagoPrGhClient({
      runner: async (spec) => {
        invoked.push(spec)
        return {
          code: 0,
          signal: null,
          timedOut: false,
          stderr: '',
          stdout:
            spec.args?.[0] === 'pr'
              ? JSON.stringify({
                  number: 42,
                  url: 'https://github.com/pelago-ai/pelago/pull/42',
                  title: 'Safe',
                  state: 'OPEN',
                  isDraft: false,
                  autoMergeRequest: null,
                  mergeable: 'MERGEABLE',
                  headRefOid: 'abc123',
                  statusCheckRollup: []
                })
              : 'failed log line'
        }
      }
    })

    // Adversarial inputs never spawn gh
    for (const bad of ['--jq=.title', '--repo=evil/repo', '-R']) {
      expect(await client.viewPullRequest('/repo', bad)).toBeNull()
    }
    expect(invoked).toHaveLength(0)

    await client.fetchFailedCheckLogs('/repo', [
      { name: 'bad1', runId: '--repo=evil/repo', conclusion: 'FAILURE' },
      { name: 'bad2', runId: '-R', conclusion: 'FAILURE' },
      { name: 'bad3', runId: '123 --jq=.', conclusion: 'FAILURE' }
    ])
    expect(invoked).toHaveLength(0)

    // Valid inputs pass `--` before positional arguments
    const snap = await client.viewPullRequest('/repo', 'https://github.com/pelago-ai/pelago/pull/42')
    expect(snap?.number).toBe(42)
    await client.fetchFailedCheckLogs('/repo', [{ name: 'ok', runId: '555666', conclusion: 'FAILURE' }])

    expect(invoked[0]?.args).toEqual([
      'pr',
      'view',
      '--json',
      expect.any(String),
      '--',
      'https://github.com/pelago-ai/pelago/pull/42'
    ])
    expect(invoked[1]?.args).toEqual(['run', 'view', '--log-failed', '--', '555666'])

    // Supervisor rejects tracking flag-like prUrl up front
    const supervisor = new PelagoPrCiSupervisor({ ghClient: client })
    expect(() =>
      supervisor.trackPullRequest({ prUrl: '--repo=evil/repo', repoPath: '/repo' })
    ).toThrow(/Invalid pull request reference/)
    supervisor.dispose()
  })
})

describe('P1-20: Auto-CI-Fix in-flight grace, same-SHA anti-race, and safe timer callbacks', () => {
  it('does not prematurely escalate no_progress_after_fix while Attempt 1 is still actively running', async () => {
    let clock = 1_700_000_000_000
    let fixRunning = false
    const dispatches: number[] = []
    const escalations: PelagoPrEscalationEvent[] = []

    const supervisor = new PelagoPrCiSupervisor({
      ghClient: {
        viewPullRequest: async () =>
          makeSnapshot({
            headRefOid: 'sha-slow-fix',
            checksState: 'failure',
            checksOver: true,
            failedAtMs: 1_699_999_999_000,
            failedChecks: [{ name: 'build', runId: '111', conclusion: 'FAILURE' }]
          }),
        fetchFailedCheckLogs: async (_repo, checks) => [...checks]
      },
      now: () => clock,
      fixQuietWindowMs: 45_000,
      canSpend: async () => ({ allowed: true }),
      dispatchCiFix: async ({ attempt }) => {
        dispatches.push(attempt)
        fixRunning = true
      },
      isFixRunning: () => fixRunning,
      notifyFounder: (ev) => {
        escalations.push(ev)
      }
    })

    const rec = supervisor.trackPullRequest({
      prUrl: 'https://github.com/pelago-ai/pelago/pull/42',
      repoPath: '/repo'
    })
    await supervisor.pollNow(rec.id)
    expect(dispatches).toEqual([1])

    // 60s and 120s later, Attempt 1 is STILL running -> must NOT escalate or re-dispatch!
    clock += 60_000
    const poll2 = await supervisor.pollNow(rec.id)
    expect(poll2?.lifecycleState).toBe('ci_failed')
    expect(escalations).toHaveLength(0)

    clock += 60_000
    const poll3 = await supervisor.pollNow(rec.id)
    expect(poll3?.lifecycleState).toBe('ci_failed')
    expect(dispatches).toEqual([1])
    expect(escalations).toHaveLength(0)

    // Attempt 1 finishes at t+120s without pushing a new commit -> quiet window starts at t+120s
    fixRunning = false
    clock += 10_000 // Poll detects completion at t+130s -> records lastFixCompletedAtMs=t+130s
    const poll4 = await supervisor.pollNow(rec.id)
    expect(poll4?.lifecycleState).toBe('ci_failed')
    expect(escalations).toHaveLength(0)

    // 50s after completion with still no new commit -> now escalates cleanly
    clock += 50_000
    const poll5 = await supervisor.pollNow(rec.id)
    expect(poll5?.lifecycleState).toBe('escalated')
    expect(poll5?.escalationReason).toBe('no_progress_after_fix')
    expect(dispatches).toEqual([1])
    expect(escalations).toHaveLength(1)
    supervisor.dispose()
  })

  it('prevents a 2nd failing CI job on the SAME commit SHA from dispatching concurrent Attempt 2', async () => {
    let clock = 1_700_000_000_000
    let failedAtMs = clock - 1_000
    const dispatches: number[] = []

    const supervisor = new PelagoPrCiSupervisor({
      ghClient: {
        viewPullRequest: async () =>
          makeSnapshot({
            headRefOid: 'sha-same-commit',
            checksState: 'failure',
            checksOver: true,
            failedAtMs,
            failedChecks: [{ name: 'job-2', runId: '222', conclusion: 'FAILURE' }]
          }),
        fetchFailedCheckLogs: async (_repo, checks) => [...checks]
      },
      now: () => clock,
      fixQuietWindowMs: 120_000,
      canSpend: async () => ({ allowed: true }),
      dispatchCiFix: async ({ attempt }) => {
        dispatches.push(attempt)
      }
    })

    const rec = supervisor.trackPullRequest({
      prUrl: 'https://github.com/pelago-ai/pelago/pull/42',
      repoPath: '/repo'
    })
    await supervisor.pollNow(rec.id)
    expect(dispatches).toEqual([1])

    // 2nd CI job on the EXACT SAME commit SHA fails 25s AFTER Attempt 1 was dispatched!
    clock += 25_000
    failedAtMs = clock
    const afterSecondJob = await supervisor.pollNow(rec.id)
    expect(afterSecondJob?.lifecycleState).toBe('ci_failed')
    expect(afterSecondJob?.fixAttempts).toBe(1)
    expect(dispatches).toEqual([1])
    supervisor.dispose()
  })

  it('catches throwing/rejecting notifyFounder and onStateChange callbacks inside scheduled timer polls without unhandled rejections', async () => {
    vi.useFakeTimers()
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const supervisor = new PelagoPrCiSupervisor({
        ghClient: {
          viewPullRequest: async () => makeSnapshot({ mergeable: 'CONFLICTING' }),
          fetchFailedCheckLogs: async (_repo, checks) => [...checks]
        },
        pollDelays: { idleBaseMs: 50 },
        onStateChange: async () => {
          throw new Error('onStateChange exploded')
        },
        notifyFounder: async () => {
          throw new Error('notifyFounder exploded')
        }
      })

      const rec = supervisor.trackPullRequest({
        prUrl: 'https://github.com/pelago-ai/pelago/pull/42',
        repoPath: '/repo'
      })

      await vi.advanceTimersByTimeAsync(100)
      await Promise.resolve()

      expect(supervisor.getRecord(rec.id)?.lifecycleState).toBe('escalated')
      expect(unhandled).toEqual([])
      expect(warnSpy).toHaveBeenCalled()
      warnSpy.mockRestore()
      supervisor.dispose()
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })

  it('[P2-3] checks fallback bot.chatSessionId in isFixRunning when subordinate record.sessionId is idle or absent', async () => {
    let clock = 1_700_000_000_000
    let homeChatStatus: 'working' | 'idle' = 'working'
    const dispatches: number[] = []
    const escalations: PelagoPrEscalationEvent[] = []
    const mockRuntime = {
      bots: {
        list: () => [
          { id: 'bot-home-1', name: 'CI Engineer', paused: false, chatSessionId: 'sess-home-chat' } as unknown as Bot
        ]
      },
      pelagoOrg: { listDepartments: async () => [] },
      ztcEvents: { engine: { emit: async () => {} } },
      notifyBotsChanged: () => {}
    } as unknown as OrcaRuntimeService

    setStructuredAgentSessionHost({
      readStatusSummary: (sid: string) =>
        sid === 'sess-home-chat' ? { status: homeChatStatus } : { status: 'idle' }
    } as never)

    const service = createRuntimePelagoPrCi(mockRuntime, {
      ghClient: {
        viewPullRequest: async () =>
          makeSnapshot({
            headRefOid: 'sha-fallback-home',
            checksState: 'failure',
            checksOver: true,
            failedAtMs: 1_699_999_999_000,
            failedChecks: [{ name: 'ci', runId: '333', conclusion: 'FAILURE' }]
          }),
        fetchFailedCheckLogs: async (_repo, checks) => [...checks]
      },
      now: () => clock,
      fixQuietWindowMs: 45_000,
      canSpend: async () => ({ allowed: true }),
      dispatchCiFix: async ({ attempt }) => {
        dispatches.push(attempt)
      },
      notifyFounder: (ev) => {
        escalations.push(ev)
      }
    })
    try {
      const rec = service.supervisor.trackPullRequest({
        prUrl: 'https://github.com/pelago-ai/pelago/pull/42',
        repoPath: '/repo',
        botId: 'bot-home-1',
        sessionId: 'sess-closed-subordinate'
      })
      await service.supervisor.pollNow(rec.id)
      expect(dispatches).toEqual([1])

      // 90s later, subordinate session is idle, but fallback Home Chat (`bot.chatSessionId`) is STILL working -> must NOT escalate!
      clock += 90_000
      const stillWorking = await service.supervisor.pollNow(rec.id)
      expect(stillWorking?.lifecycleState).toBe('ci_failed')
      expect(escalations).toHaveLength(0)

      // Once Home Chat finishes and quiet window elapses, escalation triggers cleanly.
      homeChatStatus = 'idle'
      clock += 10_000
      await service.supervisor.pollNow(rec.id)
      clock += 50_000
      const escalated = await service.supervisor.pollNow(rec.id)
      expect(escalated?.lifecycleState).toBe('escalated')
      expect(escalated?.escalationReason).toBe('no_progress_after_fix')
    } finally {
      service.dispose()
      setStructuredAgentSessionHost(null)
    }
  })
})
