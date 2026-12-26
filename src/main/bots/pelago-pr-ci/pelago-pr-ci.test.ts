import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ProcessSpec } from '@orca/process-host/process-spec'
import type { Bot } from '../../../shared/bot-types'
import { parsePelagoCodeDeliverySummary } from '../../../shared/ztc-bots/pelago-code-delivery-contract'
import {
  attachPullRequestStateToDelivery,
  formatCodeDeliveryPromptLines
} from '../pelago-org/pelago-code-delivery-summary'
import { evaluateLayeredBotBudgetStatus } from '../pelago-model-routing/pelago-layered-budget'
import type { PelagoModelLedgerRemote } from '../db-worker/pelago-model-ledger-ops'
import {
  computePrPollDelayMs,
  createPelagoPrGhClient,
  evaluatePrLifecycleTransition,
  extractPullRequestUrls,
  MAX_CI_FIX_ATTEMPTS,
  parseGhPrViewJson,
  PelagoPrCiSupervisor,
  PR_POLL_CHECKS_FAST_MS,
  PR_POLL_CI_FAILED_MS,
  PR_POLL_IDLE_BASE_MS,
  PR_POLL_IDLE_MAX_MS,
  type PelagoPrEscalationEvent,
  type PelagoPrGhClient,
  type PelagoPrSnapshot,
  type PelagoPrStateChangeEvent,
  type PelagoPrTrackRecord
} from './index'

function makeSnapshot(overrides: Partial<PelagoPrSnapshot> = {}): PelagoPrSnapshot {
  return {
    number: 42,
    url: 'https://github.com/pelago-ai/pelago/pull/42',
    title: 'Fix deterministic PR lifecycle',
    state: 'OPEN',
    isDraft: false,
    autoMergeEnabled: false,
    mergeable: 'MERGEABLE',
    hasReviewActivity: false,
    headRefOid: 'aaa111122223333',
    headRefName: 'feat/pr-ci',
    baseRefName: 'main',
    checksState: 'none',
    checksOver: true,
    failedChecks: [],
    updatedAtMs: 1_700_000_000_000,
    ...overrides
  }
}

function makeRecord(overrides: Partial<PelagoPrTrackRecord> = {}): PelagoPrTrackRecord {
  return {
    id: 'https://github.com/pelago-ai/pelago/pull/42',
    prUrl: 'https://github.com/pelago-ai/pelago/pull/42',
    prNumber: 42,
    repoPath: '/tmp/repo',
    worktreeId: 'wt-42',
    branch: 'feat/pr-ci',
    botId: 'bot-eng-1',
    sessionId: 'sess-42',
    lifecycleState: 'open',
    fixAttempts: 0,
    idlePollCount: 0,
    createdAtMs: 1_700_000_000_000,
    updatedAtMs: 1_700_000_000_000,
    ...overrides
  }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('pelago-pr-ci-state-machine', () => {
  it('transitions deterministically across all 8 lifecycle states', () => {
    const nowMs = 1_700_000_100_000
    const base = makeRecord()

    const draft = evaluatePrLifecycleTransition(base, makeSnapshot({ isDraft: true }), {
      nowMs,
      autoFixEnabled: true
    })
    expect(draft.nextState).toBe('draft')

    const open = evaluatePrLifecycleTransition(
      draft.nextRecord,
      makeSnapshot({ isDraft: false, checksState: 'none', hasReviewActivity: false }),
      { nowMs, autoFixEnabled: true }
    )
    expect(open.nextState).toBe('open')

    const pending = evaluatePrLifecycleTransition(
      open.nextRecord,
      makeSnapshot({ checksState: 'pending', checksOver: false }),
      { nowMs, autoFixEnabled: true }
    )
    expect(pending.nextState).toBe('checks_pending')

    const ciFailed = evaluatePrLifecycleTransition(
      pending.nextRecord,
      makeSnapshot({
        checksState: 'failure',
        checksOver: true,
        failedAtMs: nowMs - 1_000,
        failedChecks: [{ name: 'unit', runId: '9001', conclusion: 'FAILURE' }]
      }),
      { nowMs, autoFixEnabled: true, budgetGate: { allowed: true } }
    )
    expect(ciFailed.nextState).toBe('ci_failed')
    expect(ciFailed.action).toBe('dispatch_ci_fix')
    expect(ciFailed.nextRecord.fixAttempts).toBe(1)

    const review = evaluatePrLifecycleTransition(
      ciFailed.nextRecord,
      makeSnapshot({ checksState: 'success', checksOver: true, hasReviewActivity: true }),
      { nowMs: nowMs + 60_000, autoFixEnabled: true }
    )
    expect(review.nextState).toBe('review')
    expect(review.action).toBe('reset_fix_counter')
    expect(review.nextRecord.fixAttempts).toBe(0)

    const merging = evaluatePrLifecycleTransition(
      review.nextRecord,
      makeSnapshot({ checksState: 'success', checksOver: true, autoMergeEnabled: true }),
      { nowMs: nowMs + 120_000, autoFixEnabled: true }
    )
    expect(merging.nextState).toBe('merging')

    const settled = evaluatePrLifecycleTransition(
      merging.nextRecord,
      makeSnapshot({ state: 'MERGED', checksState: 'success' }),
      { nowMs: nowMs + 180_000, autoFixEnabled: true }
    )
    expect(settled.nextState).toBe('settled')

    const escalated = evaluatePrLifecycleTransition(
      open.nextRecord,
      makeSnapshot({ mergeable: 'CONFLICTING' }),
      { nowMs: nowMs + 240_000, autoFixEnabled: true }
    )
    expect(escalated.nextState).toBe('escalated')
    expect(escalated.escalationReason).toBe('merge_conflict')
  })

  it('applies tiered backoff polling schedule and stops on terminal states', () => {
    expect(computePrPollDelayMs('checks_pending', 5)).toBe(PR_POLL_CHECKS_FAST_MS)
    expect(computePrPollDelayMs('merging', 5)).toBe(PR_POLL_CHECKS_FAST_MS)
    expect(computePrPollDelayMs('ci_failed', 5)).toBe(PR_POLL_CI_FAILED_MS)

    expect(computePrPollDelayMs('open', 0)).toBe(PR_POLL_IDLE_BASE_MS)
    expect(computePrPollDelayMs('review', 1)).toBe(PR_POLL_IDLE_BASE_MS * 2)
    expect(computePrPollDelayMs('draft', 2)).toBe(PR_POLL_IDLE_BASE_MS * 4)
    expect(computePrPollDelayMs('review', 5)).toBe(PR_POLL_IDLE_MAX_MS)

    expect(computePrPollDelayMs('settled', 0)).toBeNull()
    expect(computePrPollDelayMs('escalated', 0)).toBeNull()
  })

  it('extracts canonical deduplicated PR URLs', () => {
    const urls = extractPullRequestUrls(
      'Opened https://www.github.com/org/repo/pull/12 and https://github.com/org/repo/pull/12 and https://github.com/org/repo/pull/13.'
    )
    expect(urls).toEqual([
      'https://github.com/org/repo/pull/12',
      'https://github.com/org/repo/pull/13'
    ])
  })
})

describe('pelago-pr-ci-gh-client', () => {
  it('parses gh pr view JSON and scrubs synthetic secrets from failed run logs via @orca/process-host runner', async () => {
    const syntheticToken = ['sk', 'proj', 'pelagoPrCiTestSecret9876543210'].join('-')
    const invokedSpecs: ProcessSpec[] = []
    const client = createPelagoPrGhClient({
      vaultSecrets: [syntheticToken],
      runner: async (spec) => {
        invokedSpecs.push(spec)
        if (spec.args?.[0] === 'pr') {
          return {
            code: 0,
            signal: null,
            timedOut: false,
            stderr: '',
            stdout: JSON.stringify({
              number: 99,
              url: 'https://github.com/pelago/app/pull/99',
              title: 'Add PR supervisor',
              state: 'OPEN',
              isDraft: false,
              autoMergeRequest: null,
              mergeable: 'MERGEABLE',
              reviewDecision: '',
              reviewRequests: [{ login: 'reviewer' }],
              headRefOid: 'deadbeef1234',
              headRefName: 'feat/w1-07',
              baseRefName: 'main',
              updatedAt: '2026-12-26T10:00:00Z',
              statusCheckRollup: [
                {
                  name: 'vitest',
                  status: 'COMPLETED',
                  conclusion: 'FAILURE',
                  detailsUrl: 'https://github.com/pelago/app/actions/runs/778899/job/1',
                  completedAt: '2026-12-26T10:01:00Z'
                }
              ]
            })
          }
        }
        return {
          code: 0,
          signal: null,
          timedOut: false,
          stderr: '',
          stdout: `FAIL test.ts\nleaked=${syntheticToken}\nAssertionError: expected 1 to be 2`
        }
      }
    })

    const snap = await client.viewPullRequest('/repo', 'https://github.com/pelago/app/pull/99')
    expect(snap).not.toBeNull()
    expect(snap!.checksState).toBe('failure')
    expect(snap!.checksOver).toBe(true)
    expect(snap!.hasReviewActivity).toBe(true)
    expect(snap!.failedChecks[0]?.runId).toBe('778899')

    const withLogs = await client.fetchFailedCheckLogs('/repo', snap!.failedChecks)
    expect(withLogs[0]?.logExcerpt).toContain('AssertionError')
    expect(withLogs[0]?.logExcerpt).not.toContain(syntheticToken)
    expect(invokedSpecs.map((s) => s.program)).toEqual(['gh', 'gh'])
    expect(parseGhPrViewJson('not-json')).toBeNull()
  })
})

describe('PelagoPrCiSupervisor', () => {
  it('enforces MAX_CI_FIX_ATTEMPTS = 3 hard cap and escalates to founder on attempt > 3', async () => {
    let clock = 1_700_000_000_000
    let currentSha = 'sha-1'
    let failTime = clock
    const dispatches: number[] = []
    const escalations: PelagoPrEscalationEvent[] = []
    const transitions: PelagoPrStateChangeEvent[] = []

    const ghClient: PelagoPrGhClient = {
      viewPullRequest: async () =>
        makeSnapshot({
          headRefOid: currentSha,
          checksState: 'failure',
          checksOver: true,
          failedAtMs: failTime,
          failedChecks: [{ name: 'typecheck', runId: `run-${currentSha}`, conclusion: 'FAILURE' }]
        }),
      fetchFailedCheckLogs: async (_repo, checks) =>
        checks.map((c) => ({ ...c, logExcerpt: `error in ${c.name}` }))
    }

    const supervisor = new PelagoPrCiSupervisor({
      ghClient,
      now: () => clock,
      canSpend: async () => ({ allowed: true }),
      dispatchCiFix: async ({ attempt, prompt }) => {
        dispatches.push(attempt)
        expect(prompt).toContain(`attempt ${attempt}/${MAX_CI_FIX_ATTEMPTS}`)
        expect(prompt).toContain('error in typecheck')
      },
      notifyFounder: (event) => {
        escalations.push(event)
      },
      onStateChange: (event) => {
        transitions.push(event)
      }
    })

    const rec = supervisor.trackPullRequest({
      prUrl: 'https://github.com/pelago-ai/pelago/pull/42',
      repoPath: '/repo'
    })

    for (let attempt = 1; attempt <= MAX_CI_FIX_ATTEMPTS; attempt += 1) {
      currentSha = `sha-${attempt}`
      clock += 60_000
      failTime = clock
      const updated = await supervisor.pollNow(rec.id)
      expect(updated?.lifecycleState).toBe('ci_failed')
      expect(updated?.fixAttempts).toBe(attempt)
    }
    expect(dispatches).toEqual([1, 2, 3])
    expect(escalations).toHaveLength(0)

    // 4th failure on new commit exceeds MAX_CI_FIX_ATTEMPTS -> immediate escalation!
    currentSha = 'sha-4'
    clock += 60_000
    failTime = clock
    const finalRecord = await supervisor.pollNow(rec.id)
    expect(finalRecord?.lifecycleState).toBe('escalated')
    expect(finalRecord?.escalationReason).toBe('max_attempts_exceeded')
    expect(dispatches).toEqual([1, 2, 3])
    expect(escalations).toHaveLength(1)
    expect(escalations[0]?.reason).toBe('max_attempts_exceeded')
    expect(transitions.some((t) => t.nextState === 'escalated')).toBe(true)

    supervisor.dispose()
  })

  it('escalates immediately without dispatching when Model Routing Center 3-tier budget lock is exhausted', async () => {
    const nowMs = 1_700_000_000_000
    const mockBot = {
      id: 'bot-dev-1',
      name: 'Dev Bot',
      modelPolicy: { budget: { dailyHardUsd: 5 } }
    } as unknown as Bot
    const exhaustedLedger = {
      readAllSpendTotalsSnapshot: async () => ({
        company: { dailyUsd: 6, weeklyUsd: 6, dailyQuotaUnits: 10 },
        byBot: { 'bot-dev-1': { dailyUsd: 5.5, weeklyUsd: 5.5, dailyQuotaUnits: 10 } },
        byDepartment: {}
      }),
      readBotSpendTotals: async () => ({ dailyUsd: 5.5, weeklyUsd: 5.5, dailyQuotaUnits: 10 }),
      readDepartmentSpendTotals: async () => ({ dailyUsd: 5.5, weeklyUsd: 5.5, dailyQuotaUnits: 10 }),
      readCompanySpendTotals: async () => ({ dailyUsd: 6, weeklyUsd: 6, dailyQuotaUnits: 10 })
    } as unknown as PelagoModelLedgerRemote

    const dispatches: number[] = []
    const escalations: PelagoPrEscalationEvent[] = []
    const supervisor = new PelagoPrCiSupervisor({
      ghClient: {
        viewPullRequest: async () =>
          makeSnapshot({
            checksState: 'failure',
            checksOver: true,
            failedAtMs: nowMs - 1_000,
            failedChecks: [{ name: 'lint', runId: '555', conclusion: 'FAILURE' }]
          }),
        fetchFailedCheckLogs: async (_repo, checks) => [...checks]
      },
      now: () => nowMs,
      canSpend: async () => {
        const status = await evaluateLayeredBotBudgetStatus({
          bot: mockBot,
          ledger: exhaustedLedger,
          now: nowMs
        })
        return status.hardLocked
          ? { allowed: false, reason: status.reasons.join('; ') }
          : { allowed: true }
      },
      dispatchCiFix: async ({ attempt }) => {
        dispatches.push(attempt)
      },
      notifyFounder: (event) => {
        escalations.push(event)
      }
    })

    const rec = supervisor.trackPullRequest({
      prUrl: 'https://github.com/pelago-ai/pelago/pull/42',
      repoPath: '/repo',
      botId: mockBot.id
    })
    const result = await supervisor.pollNow(rec.id)
    expect(result?.lifecycleState).toBe('escalated')
    expect(result?.escalationReason).toBe('budget_exhausted')
    expect(dispatches).toEqual([])
    expect(escalations).toHaveLength(1)
    expect(escalations[0]?.message).toContain('hard cap')
    supervisor.dispose()
  })

  it('escalates on non-fixable merge conflict and integrates cleanly with code delivery summary', async () => {
    const escalations: PelagoPrEscalationEvent[] = []
    const supervisor = new PelagoPrCiSupervisor({
      ghClient: {
        viewPullRequest: async () => makeSnapshot({ mergeable: 'CONFLICTING' }),
        fetchFailedCheckLogs: async (_repo, checks) => [...checks]
      },
      notifyFounder: (event) => {
        escalations.push(event)
      }
    })

    const baseSummary = parsePelagoCodeDeliverySummary({
      worktreeId: 'wt-conflict',
      repoName: 'pelago',
      branch: 'feat/conflict',
      baseRef: 'main',
      changedFileCount: 1,
      addedLines: 10,
      removedLines: 2,
      files: [{ path: 'src/index.ts', status: 'modified', addedLines: 10, removedLines: 2 }],
      checks: [],
      collectedAt: '2026-12-26T12:00:00.000Z'
    })!

    const rec = supervisor.trackFromCodeDelivery(baseSummary, {
      prUrl: 'https://github.com/pelago-ai/pelago/pull/42',
      repoPath: '/repo'
    })
    const afterPoll = await supervisor.pollNow(rec.id)
    expect(afterPoll?.lifecycleState).toBe('escalated')
    expect(afterPoll?.escalationReason).toBe('merge_conflict')
    expect(escalations).toHaveLength(1)

    const enriched = attachPullRequestStateToDelivery(baseSummary, afterPoll!)
    const reparsed = parsePelagoCodeDeliverySummary(enriched)
    expect(reparsed?.pullRequest).toEqual({
      url: 'https://github.com/pelago-ai/pelago/pull/42',
      number: 42,
      state: 'escalated',
      escalationReason: 'merge_conflict'
    })
    const formatted = formatCodeDeliveryPromptLines(reparsed!).join('\n')
    expect(formatted).toContain('PR #42 [escalated]')
    expect(formatted).toContain('escalated=merge_conflict')
    supervisor.dispose()
  })

  it('escalates when an auto-fix attempt stops without pushing a new commit after quiet window', async () => {
    let clock = 1_700_000_000_000
    const escalations: PelagoPrEscalationEvent[] = []
    const dispatches: number[] = []
    const supervisor = new PelagoPrCiSupervisor({
      ghClient: {
        viewPullRequest: async () =>
          makeSnapshot({
            headRefOid: 'same-sha',
            checksState: 'failure',
            checksOver: true,
            failedAtMs: 1_699_999_999_000,
            failedChecks: [{ name: 'test', conclusion: 'FAILURE' }]
          }),
        fetchFailedCheckLogs: async (_repo, checks) => [...checks]
      },
      now: () => clock,
      fixQuietWindowMs: 45_000,
      canSpend: async () => ({ allowed: true }),
      dispatchCiFix: async ({ attempt }) => {
        dispatches.push(attempt)
      },
      notifyFounder: (e) => {
        escalations.push(e)
      }
    })

    const rec = supervisor.trackPullRequest({
      prUrl: 'https://github.com/pelago-ai/pelago/pull/42',
      repoPath: '/repo'
    })
    await supervisor.pollNow(rec.id)
    expect(dispatches).toEqual([1])

    // Within quiet window: wait without escalating
    clock += 20_000
    const mid = await supervisor.pollNow(rec.id)
    expect(mid?.lifecycleState).toBe('ci_failed')
    expect(escalations).toHaveLength(0)

    // Past quiet window with no new commit -> escalate
    clock += 30_000
    const afterQuiet = await supervisor.pollNow(rec.id)
    expect(afterQuiet?.lifecycleState).toBe('escalated')
    expect(afterQuiet?.escalationReason).toBe('no_progress_after_fix')
    expect(dispatches).toEqual([1])
    expect(escalations).toHaveLength(1)
    supervisor.dispose()
  })

  it('cleans up scheduled timers and stops polling cleanly on dispose()', async () => {
    vi.useFakeTimers()
    let pollCalls = 0
    const supervisor = new PelagoPrCiSupervisor({
      ghClient: {
        viewPullRequest: async () => {
          pollCalls += 1
          return makeSnapshot({ checksState: 'pending', checksOver: false })
        },
        fetchFailedCheckLogs: async (_repo, checks) => [...checks]
      },
      pollDelays: { checksFastMs: 1_000 }
    })

    const rec = supervisor.trackPullRequest({
      prUrl: 'https://github.com/pelago-ai/pelago/pull/42',
      repoPath: '/repo'
    })
    await supervisor.pollNow(rec.id)
    expect(pollCalls).toBe(1)

    supervisor.dispose()
    expect(supervisor.isDisposed()).toBe(true)

    await vi.advanceTimersByTimeAsync(10_000)
    expect(pollCalls).toBe(1)
    expect(await supervisor.pollNow(rec.id)).toBeNull()
  })
})
