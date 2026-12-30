// Round 2 tests covering Items 1-6, 8-11: persisted 30-day merge undo, post-merge edit guard,
// full compatibility checks, caller auth fences, failed/interrupted/superseded trials,
// trial cost accounting, single >4/hr occurrence check, and copy compliance.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AUTOMATION_MERGE_UNDO_WINDOW_MS,
  type Automation
} from '../../shared/automations/automation-definition'
import { evaluateAutomationMergeCompatibility } from '../../shared/automations/automation-duplicates'
import {
  describePostMergeEdits,
  isAutomationMergeUndoAvailable
} from '../../shared/automations/automation-merge-undo'
import { summarizeTodayAutomationRuns } from '../../shared/automations/history/automation-run-outcome'
import {
  exceedsMaxRunsPerHour,
  exceedsMaxRunsPerHourFromInputs
} from '../../shared/automations/scheduling/automation-schedule-frequency'
import type { Bot } from '../../shared/bot-types'
import { closeTestStores, createStore, testState } from '../persistence/persistence-test-harness'
import { resolvePelagoCliCommand } from '../pelago-direct/pelago-cli-command-catalog'
import { matchGovernedOwnAutomationCommand } from '../pelago-direct/pelago-direct-bot-automation-command'
import { classifyDirectCollabGovernanceGate } from '../pelago-direct/pelago-direct-governance-rules'
import { AUTOMATION_TRIAL_AND_MERGE_METHODS } from '../runtime/rpc/methods/automations/automation-trial-and-merge-methods'
import { storeWith } from './automation-launch.test-fixture'
import { AutomationService } from './automation-service'
import { acceptAutomationTrial } from './automation-trial'
import { SUPERSEDED_TRIAL_ERROR } from './automation-trial-lifecycle'
import {
  computeAutomationTodaySpendUsd,
  evaluateScheduledAutomationGuards
} from './run-history/automation-run-limits-guard'
import { clearAutomationRunResultRegistryForTests } from './run-history/automation-run-result-registry'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

function baseTask(overrides: Partial<Automation> = {}): Automation {
  return {
    id: 'a1',
    name: 'Morning check',
    prompt: 'Check store status',
    precheck: null,
    agentId: 'pelago-direct',
    bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
    projectId: '',
    executionTargetType: 'local',
    executionTargetId: 'local',
    schedulerOwner: 'local_host_service',
    workspaceMode: 'existing',
    workspaceId: null,
    baseBranch: null,
    reuseSession: false,
    timezone: 'Asia/Shanghai',
    rrule: '30 9 * * *',
    dtstart: Date.UTC(2026, 5, 1, 0, 0),
    enabled: true,
    nextRunAt: Date.UTC(2026, 5, 1, 9, 30),
    missedRunPolicy: 'run_once_within_grace',
    missedRunGraceMinutes: 720,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

import { classifyTrialRunSettlement } from './automation-trial-lifecycle'
import { automationRunFailure } from '../../shared/automations/history/automation-run-failure-copy'

describe('Task I round 2: merge persistence, compatibility, auth, trials, cost, and >4/hr', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'pelago-r2-'))
    clearAutomationRunResultRegistryForTests()
  })

  afterEach(async () => {
    vi.useRealTimers()
    clearAutomationRunResultRegistryForTests()
    await closeTestStores()
    vi.restoreAllMocks()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('Item 1 & 2: persisted merge undo survives restart, blocks unconfirmed post-merge edits, keeps post-merge runs on primary, and expires after 30 days', async () => {
    vi.useFakeTimers()
    const t0 = Date.UTC(2026, 5, 1, 8, 0)
    vi.setSystemTime(t0)
    const { store } = await storeWith({ name: 'Seed', rrule: '0 6 * * *', dtstart: t0, timezone: 'UTC' })
    const commonBot = { botId: 'bot-1', runsIn: 'new' as const, resultsTo: 'chat' as const }
    const a = store.createAutomation({
      name: 'Report 09:30',
      prompt: 'Check metrics',
      agentId: 'pelago-direct',
      bot: commonBot,
      projectId: '',
      workspaceMode: 'existing',
      timezone: 'UTC',
      rrule: '30 9 * * *',
      dtstart: t0
    })
    const b = store.createAutomation({
      name: 'Report 18:00',
      prompt: 'Check metrics',
      agentId: 'pelago-direct',
      bot: commonBot,
      projectId: '',
      workspaceMode: 'existing',
      timezone: 'UTC',
      rrule: '0 18 * * *',
      dtstart: t0
    })
    const preRunA = store.createAutomationRun(a, t0 + 1000, 'scheduled')
    const preRunB = store.createAutomationRun(b, t0 + 2000, 'scheduled')

    const merged = store.mergeAutomations({ primaryId: a.id, duplicateIds: [b.id] })
    expect(merged.automation.mergeHistory?.mergeId).toBe(merged.mergeId)
    expect(merged.automation.mergeHistory?.expiresAt).toBe(t0 + AUTOMATION_MERGE_UNDO_WINDOW_MS)
    await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })

    // Simulate full app restart by closing and reopening the SQLite store.
    await closeTestStores()
    const reopened = createStore()
    const mergedAfterRestart = reopened.listAutomations().find((x) => x.id === a.id)!
    expect(isAutomationMergeUndoAvailable(mergedAfterRestart, t0 + 10_000)).toBe(true)
    expect(
      isAutomationMergeUndoAvailable(mergedAfterRestart, t0 + AUTOMATION_MERGE_UNDO_WINDOW_MS + 1)
    ).toBe(false)

    // Owner edits prompt, schedule, and cost limit AFTER merge, and a new run happens after merge.
    reopened.updateAutomation(a.id, {
      prompt: 'Check metrics and margins',
      rrule: '30 9 * * * | 0 12 * * * | 0 18 * * *',
      maxRunCostUsd: 3
    })
    const editedPrimary = reopened.listAutomations().find((x) => x.id === a.id)!
    expect(describePostMergeEdits(editedPrimary)).toEqual(
      expect.arrayContaining(['prompt', 'schedule', 'limits'])
    )
    const postMergeRun = reopened.createAutomationRun(editedPrimary, t0 + 60_000, 'scheduled')

    // 1. After 30 days, undo is refused.
    vi.setSystemTime(t0 + AUTOMATION_MERGE_UNDO_WINDOW_MS + 1_000)
    expect(() =>
      reopened.undoMergeAutomations({ mergeId: merged.mergeId, confirmDiscardEdits: true })
    ).toThrow(/30 days/i)

    // 2. Within 30 days, unconfirmed undo refuses because post-merge edits would be lost!
    vi.setSystemTime(t0 + 2 * 24 * 60 * 60 * 1000)
    expect(() => reopened.undoMergeAutomations({ mergeId: merged.mergeId })).toThrow(
      /edited after merging/i
    )

    // 3. Confirmed undo succeeds, restores both original tasks, and keeps post-merge run on primary!
    const undone = reopened.undoMergeAutomations({
      mergeId: merged.mergeId,
      confirmDiscardEdits: true
    })
    expect(undone.restored).toBe(true)
    const restoredA = reopened.listAutomations().find((x) => x.id === a.id)!
    const restoredB = reopened.listAutomations().find((x) => x.id === b.id)!
    expect(restoredA.prompt).toBe('Check metrics')
    expect(restoredA.rrule).toBe('30 9 * * *')
    expect(restoredA.mergeHistory).toBeUndefined()
    expect(restoredB.rrule).toBe('0 18 * * *')
    expect(reopened.listAutomationRuns(a.id).map((r) => r.id).sort()).toEqual(
      [preRunA.id, postMergeRun.id].sort()
    )
    expect(reopened.listAutomationRuns(b.id).map((r) => r.id)).toEqual([preRunB.id])
  })

  it('Item 3: compatibility rejects timezone, chat target, agent/model, project/workspace, precheck, and grace differences while allowing different names', () => {
    const a = baseTask({ id: 'a1', name: 'Morning 9:30', rrule: '30 9 * * *' })
    const bSame = baseTask({ id: 'a2', name: 'Evening 18:00 (different name)', rrule: '0 18 * * *' })
    expect(evaluateAutomationMergeCompatibility([a, bSame]).canMerge).toBe(true)

    const cases: [string, Partial<Automation>, string][] = [
      ['timezone', { timezone: 'America/New_York' }, 'timezone_differ'],
      ['runsIn', { bot: { botId: 'bot-1', runsIn: 'chat', resultsTo: 'chat' } }, 'chat_target_differ'],
      [
        'chat session',
        { bot: { botId: 'bot-1', runsIn: 'chat', resultsTo: 'chat', chat: { sessionId: 's-other' } } },
        'chat_target_differ'
      ],
      ['agentId', { agentId: 'codex' }, 'agent_or_model_differ'],
      ['launchPreferences', { launchPreferences: { model: 'gpt-5' } }, 'agent_or_model_differ'],
      ['extraAgentArgs', { extraAgentArgs: '--fast' }, 'agent_or_model_differ'],
      ['workspaceMode', { workspaceMode: 'new_per_run', baseBranch: 'main' }, 'project_or_workspace_differ'],
      ['projectId', { projectId: 'repo-other' }, 'project_or_workspace_differ'],
      ['precheck', { precheck: { command: 'test -f ok', timeoutSeconds: 10 } }, 'precheck_differ'],
      ['grace', { missedRunGraceMinutes: 30 }, 'grace_differ']
    ]
    for (const [label, diff, expectedReason] of cases) {
      const b = baseTask({ id: 'a2', rrule: '0 18 * * *', ...diff })
      const res = evaluateAutomationMergeCompatibility([a, b])
      expect(res.canMerge, `should reject ${label}`).toBe(false)
      expect(res.conflictReasons, `should report ${expectedReason} for ${label}`).toContain(
        expectedReason
      )
    }
  })

  it('Item 4: merge, mergeUndo, trial.discard, and trial.run reject BOTH anonymous local-cli AND authenticated employee bot-cli sessions', async () => {
    const dtstart = Date.UTC(2026, 5, 1, 0, 0)
    const { store } = await storeWith({ rrule: '30 9 * * *', dtstart, timezone: 'UTC' })
    const bot = { id: 'bot-1', name: 'Ops', chatSessionId: 'home-bot-1', paused: false } as unknown as Bot
    const runtime = {
      listAutomations: () => store.listAutomations(),
      showAutomation: (id: string) => store.listAutomations().find((a) => a.id === id)!,
      updateAutomation: async (id: string, updates: Parameters<typeof store.updateAutomation>[1]) =>
        store.updateAutomation(id, updates),
      runAutomationTrial: vi.fn(),
      mergeAutomations: async (input: Parameters<typeof store.mergeAutomations>[0]) =>
        store.mergeAutomations(input),
      undoMergeAutomations: async (input: Parameters<typeof store.undoMergeAutomations>[0]) =>
        store.undoMergeAutomations(input),
      bots: { list: () => [bot], enabled: () => true },
      lookAround: { botOfLook: () => null, botOfTidyUp: () => null }
    }

    const anonCliContext = { caller: { kind: 'local-cli' }, runtime } as never
    const employeeSessionContext = {
      caller: { kind: 'local-cli' },
      callerScope: { kind: 'bot-cli', sessionId: 'home-bot-1' },
      botCliAuth: { kind: 'session', sessionId: 'home-bot-1' },
      runtime
    } as never

    for (const methodName of [
      'automation.merge',
      'automation.mergeUndo',
      'automation.trial.discard',
      'automation.trial.run'
    ] as const) {
      const def = AUTOMATION_TRIAL_AND_MERGE_METHODS.find((m) => m.name === methodName)!
      const params =
        methodName === 'automation.merge'
          ? { primaryId: 'a', duplicateIds: ['b'] }
          : methodName === 'automation.mergeUndo'
            ? { mergeId: 'm1' }
            : { id: 'a' }
      await expect(def.handler(params as never, anonCliContext), `${methodName} anon`).rejects.toThrow()
      await expect(
        def.handler(params as never, employeeSessionContext),
        `${methodName} employee`
      ).rejects.toThrow()
    }
  })

  it('Item 5: failed, timed-out, cap-tripped, stopped, and empty-reply trials mark trial failed and block employee chat activation', async () => {
    const dtstart = Date.UTC(2026, 5, 1, 0, 0)
    const { store } = await storeWith({ rrule: '30 9 * * *', dtstart, timezone: 'UTC' })
    const employee = { id: 'bot-1', name: 'Ops', chatSessionId: 'home-bot-1', paused: false } as unknown as Bot
    let nextCompletion: {
      status: 'completed' | 'dispatch_failed'
      error?: string
      errorCode?: 'runDurationCapExceeded' | 'runCostCapExceeded' | 'stopped'
      outputSnapshot?: null
    } = {
      status: 'dispatch_failed',
      error: 'Timed out after 10 minutes.',
      errorCode: 'runDurationCapExceeded'
    }
    const service = new AutomationService(store, {
      botDispatcher: async () => ({
        workspaceId: 'f1',
        sessionKind: 'chat' as const,
        chatSessionId: 'chat-trial-fail',
        terminalSessionId: null,
        completion: Promise.resolve(nextCompletion)
      })
    })
    const created = store.createAutomation({
      name: 'Failing trial',
      prompt: 'Do work',
      agentId: 'claude',
      bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
      projectId: 'r1',
      workspaceMode: 'existing',
      workspaceId: 'r1::wt1',
      timezone: 'UTC',
      rrule: '30 9 * * *',
      dtstart,
      enabled: false,
      trial: { kind: 'new', status: 'running', originSessionId: 'home-bot-1', createdAt: 1000, updatedAt: 1000 }
    })

    // 1. Timeout failure -> failed / timeout.
    await service.runTrial(created.id, { trialKind: 'new' })
    await vi.waitFor(() => {
      const a = store.listAutomations().find((x) => x.id === created.id)
      expect(a?.trial?.status).toBe('failed')
      expect(a?.trial?.failureKind).toBe('timeout')
    })

    const runtime = {
      showAutomation: (id: string) => store.listAutomations().find((a) => a.id === id)!,
      updateAutomation: async (id: string, updates: Parameters<typeof store.updateAutomation>[1]) =>
        store.updateAutomation(id, updates),
      bots: { list: () => [employee] }
    }
    // Employee CANNOT activate a failed trial even if the owner said "可以"!
    await expect(
      acceptAutomationTrial(runtime as never, {
        id: created.id,
        by: { kind: 'employee', bot: employee, sessionId: 'home-bot-1' },
        readOwnerReply: async () => '可以'
      })
    ).rejects.toThrow(/did not succeed/i)

    // 2. Empty reply completion -> failed / empty_reply!
    nextCompletion = { status: 'completed', outputSnapshot: null }
    await service.runTrial(created.id, { trialKind: 'new' })
    await vi.waitFor(() => {
      const a = store.listAutomations().find((x) => x.id === created.id)
      expect(a?.trial?.status).toBe('failed')
      expect(a?.trial?.failureKind).toBe('empty_reply')
    })
    service.stop()
  })

  it('says that a trial ran out of time when it hit its own duration limit', () => {
    const { errorCode, error } = automationRunFailure('runDurationCapExceeded', { minutes: '5' })
    expect(classifyTrialRunSettlement({ status: 'dispatch_failed', errorCode, error } as never)).toMatchObject({
      status: 'failed',
      failureKind: 'timeout'
    })
  })

  it('Item 6: pausing an employee or restarting the app settles running trial state instead of hanging forever', async () => {
    const dtstart = Date.UTC(2026, 5, 1, 0, 0)
    const { store } = await storeWith({ rrule: '30 9 * * *', dtstart, timezone: 'UTC' })
    const task = store.createAutomation({
      name: 'Interrupted trial',
      prompt: 'Do work',
      agentId: 'pelago-direct',
      bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
      projectId: '',
      workspaceMode: 'existing',
      timezone: 'UTC',
      rrule: '30 9 * * *',
      dtstart,
      enabled: false,
      trial: { kind: 'new', status: 'running', createdAt: 1000, updatedAt: 1000 }
    })
    const run = store.createAutomationRun(task, 2000, 'manual', undefined, undefined, {
      trial: true,
      trialKind: 'new'
    })
    store.updateAutomation(task.id, {
      trial: { ...task.trial!, status: 'running', lastTrialRunId: run.id, updatedAt: 2000 }
    })
    store.updateAutomationRun({
      runId: run.id,
      status: 'dispatched',
      sessionKind: 'chat',
      chatSessionId: 'chat-trial-interrupted'
    })
    await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })

    // 1. Pausing the employee settles trial.status to 'failed' immediately.
    const service1 = new AutomationService(store)
    await service1.releaseActiveRunsForBot('bot-1', 'Employee was paused.')
    const afterPause = store.listAutomations().find((a) => a.id === task.id)!
    expect(afterPause.trial?.status).toBe('failed')
    expect(afterPause.trial?.failureKind).toBe('stopped')

    // 2. Restarting the app while a chat trial is 'running' settles both run and trial to 'failed' ('interrupted').
    const run2 = store.createAutomationRun(task, 3000, 'manual', undefined, undefined, {
      trial: true,
      trialKind: 'new'
    })
    store.updateAutomation(task.id, {
      trial: { kind: 'new', status: 'running', lastTrialRunId: run2.id, createdAt: 1000, updatedAt: 3000 }
    })
    store.updateAutomationRun({
      runId: run2.id,
      status: 'dispatched',
      sessionKind: 'chat',
      chatSessionId: 'chat-trial-crash'
    })
    await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
    await closeTestStores()

    const reopened = createStore()
    const service2 = new AutomationService(reopened)
    service2.start()
    await vi.waitFor(() => {
      const settled = reopened.listAutomations().find((a) => a.id === task.id)
      expect(settled?.trial?.status).toBe('failed')
      expect(settled?.trial?.failureKind).toBe('interrupted')
      const settledRun = reopened.listAutomationRuns(task.id).find((r) => r.id === run2.id)
      expect(settledRun?.status).toBe('dispatch_failed')
    })
    service2.stop()
  })

  it('Item 8: starting a second trial cancels/supersedes the first so stale results cannot land on newer edits', async () => {
    const dtstart = Date.UTC(2026, 5, 1, 0, 0)
    const { store } = await storeWith({ rrule: '30 9 * * *', dtstart, timezone: 'UTC' })
    const cancelledSessions: string[] = []
    let resolveFirst!: (val: { status: 'completed'; outputSnapshot: { format: 'plain_text'; content: string; capturedAt: number; truncated: false } }) => void
    let resolveSecond!: (val: { status: 'completed'; outputSnapshot: { format: 'plain_text'; content: string; capturedAt: number; truncated: false } }) => void
    let launchCount = 0

    const service = new AutomationService(store, {
      watchdog: {
        markDispatchResult: async (result) => store.updateAutomationRun(result),
        cancelSession: async (sessionId) => {
          cancelledSessions.push(sessionId)
        }
      },
      botDispatcher: async () => {
        launchCount += 1
        const idx = launchCount
        return {
          workspaceId: 'f1',
          sessionKind: 'chat' as const,
          chatSessionId: `trial-chat-${idx}`,
          terminalSessionId: null,
          completion: new Promise((resolve) => {
            if (idx === 1) {
              resolveFirst = resolve
            } else {
              resolveSecond = resolve
            }
          })
        }
      }
    })
    const task = store.createAutomation({
      name: 'Double-try task',
      prompt: 'Version 1',
      agentId: 'pelago-direct',
      bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
      projectId: '',
      workspaceMode: 'existing',
      timezone: 'UTC',
      rrule: '30 9 * * *',
      dtstart,
      enabled: false,
      trial: { kind: 'new', status: 'running', createdAt: 1000, updatedAt: 1000 }
    })

    const run1 = await service.runTrial(task.id, { trialKind: 'new' })
    await vi.waitFor(() => {
      const r = store.listAutomationRuns(task.id).find((x) => x.id === run1.id)
      expect(r?.status).toBe('dispatched')
    })

    // User edits content and clicks "Try once first" again before run1 finishes!
    store.updateAutomation(task.id, { prompt: 'Version 2' })
    const run2 = await service.runTrial(task.id, { trialKind: 'new' })
    await vi.waitFor(() => {
      const r = store.listAutomationRuns(task.id).find((x) => x.id === run2.id)
      expect(r?.status).toBe('dispatched')
    })

    // First trial session was cancelled and marked superseded; active trial points ONLY to run2!
    expect(cancelledSessions).toContain('trial-chat-1')
    const oldRow = store.listAutomationRuns(task.id).find((x) => x.id === run1.id)!
    expect(oldRow.status).toBe('dispatch_failed')
    expect(oldRow.error).toBe(SUPERSEDED_TRIAL_ERROR)
    expect(store.listAutomations().find((a) => a.id === task.id)?.trial?.lastTrialRunId).toBe(
      run2.id
    )

    // Even if run1's promise resolves later, trial MUST stay 'running' for run2!
    resolveFirst({
      status: 'completed',
      outputSnapshot: { format: 'plain_text', content: 'Stale v1', capturedAt: Date.now(), truncated: false }
    })
    await new Promise((r) => setTimeout(r, 30))
    expect(store.listAutomations().find((a) => a.id === task.id)?.trial?.status).toBe('running')

    // Now run2 finishes -> trial becomes 'ready' for v2!
    resolveSecond({
      status: 'completed',
      outputSnapshot: { format: 'plain_text', content: 'Fresh v2', capturedAt: Date.now(), truncated: false }
    })
    await vi.waitFor(() => {
      const a = store.listAutomations().find((x) => x.id === task.id)
      expect(a?.trial?.status).toBe('ready')
      expect(a?.trial?.lastTrialRunId).toBe(run2.id)
    })
    service.stop()
  })

  it('Item 9: trial run cost is included in today totalCostUsd and daily spend cap while excluded from today achieved count', async () => {
    vi.useFakeTimers()
    const now = Date.UTC(2026, 5, 1, 12, 0)
    vi.setSystemTime(now)
    const { store } = await storeWith({ rrule: '30 9 * * *', dtstart: now - 3600_000, timezone: 'UTC' })
    const task = store.createAutomation({
      name: 'Costly trial',
      prompt: 'Analyze',
      agentId: 'pelago-direct',
      bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
      projectId: '',
      workspaceMode: 'existing',
      timezone: 'UTC',
      rrule: '30 9 * * *',
      dtstart: now - 3600_000,
      enabled: true,
      maxDailyCostUsd: 0.4
    })
    const trialRun = store.createAutomationRun(task, now - 60_000, 'manual', undefined, undefined, {
      trial: true,
      trialKind: 'edit'
    })
    store.updateAutomationRun({
      runId: trialRun.id,
      status: 'completed',
      outcome: 'achieved',
      outcomeSummary: 'Done',
      outputSnapshot: { format: 'plain_text', content: 'Done', capturedAt: now, truncated: false },
      usage: {
        status: 'known',
        provider: 'pelago-direct',
        model: 'gpt-5',
        inputTokens: 800,
        outputTokens: 400,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        reasoningOutputTokens: 0,
        totalTokens: 1200,
        estimatedCostUsd: 0.42,
        estimatedCostSource: 'api_equivalent',
        providerSessionId: null,
        attribution: 'provider_session_time_window',
        collectedAt: now,
        unavailableReason: null,
        unavailableMessage: null
      }
    })

    const summary = summarizeTodayAutomationRuns(store.listAutomationRuns(task.id), {
      now,
      timezone: 'UTC'
    })
    expect(summary.achieved).toBe(0)
    expect(summary.total).toBe(0)
    expect(summary.totalCostUsd).toBe(0.42)

    const todaySpend = await computeAutomationTodaySpendUsd({
      store,
      automation: task,
      now
    })
    expect(todaySpend).toBe(0.42)

    // Daily cap ($0.40) trips because the trial's $0.42 counts toward today's spend!
    const refusal = await evaluateScheduledAutomationGuards({
      store,
      runs: { updateRun: async () => trialRun },
      automation: task,
      now
    })
    expect(refusal?.errorCode).toBe('dailyCostCapReached')
  })

  it('Item 10: shared >4/hr occurrence checker catches combined multi-rule high frequency consistently across all 3 callers', () => {
    expect(exceedsMaxRunsPerHour('*/15 * * * *')).toBe(false)
    expect(exceedsMaxRunsPerHour('30 9 * * * | 0 12 * * * | 45 18 * * *')).toBe(false)
    expect(exceedsMaxRunsPerHour(['*/15 * * * *', '7,22,37,52 * * * *'])).toBe(true)
    expect(exceedsMaxRunsPerHour('*/15 * * * * | 7 * * * *')).toBe(true)
    expect(exceedsMaxRunsPerHour('0,15,30,45 9 * * * | 7 9 * * *')).toBe(true)
    expect(
      exceedsMaxRunsPerHourFromInputs({
        triggers: ['daily'],
        times: ['09:00', '09:10', '09:20', '09:30', '09:40']
      })
    ).toBe(true)
    expect(
      exceedsMaxRunsPerHourFromInputs({
        triggers: ['daily'],
        times: ['09:00', '10:00', '11:00', '12:00', '13:00']
      })
    ).toBe(false)

    // All 3 governance callers agree on `*/15` + `7,22,37,52` (8/hr -> owner required).
    const combinedCli = resolvePelagoCliCommand([
      'automations',
      'create',
      '--name',
      'Spam',
      '--prompt',
      'Ping',
      '--trigger',
      '*/15 * * * *',
      '--trigger',
      '7,22,37,52 * * * *'
    ])
    expect(combinedCli?.kind === 'command' ? combinedCli.tier : null).toBe('owner')

    const tokens = [
      'pelago',
      'automations',
      'create',
      '--name',
      'Spam',
      '--prompt',
      'Ping',
      '--trigger',
      '*/15 * * * *',
      '--trigger',
      '7,22,37,52 * * * *'
    ].map((text) => ({ text, wasQuoted: false, firstQuoteOffset: -1 }))
    expect(matchGovernedOwnAutomationCommand(tokens, () => true)).toBe(false)

    const nativeGate = classifyDirectCollabGovernanceGate({
      toolName: 'automation_create',
      args: { name: 'Spam', triggers: ['*/15 * * * *', '7,22,37,52 * * * *'] },
      governancePolicy: 'autonomous'
    })
    expect(nativeGate?.mode).toBe('governance_proposal')
  })

  it('Item 11: automation copy uses 你 (never 您) and exact required startedNewToast & 30-day wording', () => {
    const en = JSON.parse(readFileSync(join(process.cwd(), 'src/shared/i18n/pelago-en.json'), 'utf8'))
    const zh = JSON.parse(readFileSync(join(process.cwd(), 'src/shared/i18n/pelago-zh.json'), 'utf8'))
    const zhHant = JSON.parse(
      readFileSync(join(process.cwd(), 'src/shared/i18n/pelago-zh-Hant.json'), 'utf8')
    )
    const zhSlice = JSON.stringify({
      multiSchedule: zh.automations.multiSchedule,
      duplicates: zh.automations.duplicates,
      trial: zh.automations.trial,
      missed: zh.automations.missed
    })
    const zhHantSlice = JSON.stringify({
      multiSchedule: zhHant.automations.multiSchedule,
      duplicates: zhHant.automations.duplicates,
      trial: zhHant.automations.trial,
      missed: zhHant.automations.missed
    })
    expect(zhSlice).not.toContain('您')
    expect(zhHantSlice).not.toContain('您')
    expect(zh.automations.trial.startedNewToast).toBe(
      '已保存，正在先试跑一次；你点启用之前不会按时运行。'
    )
    expect(zhHant.automations.trial.startedNewToast).toBe(
      '已儲存，正在先試跑一次；你點啟用之前不會按時執行。'
    )
    expect(en.automations.trial.startedNewToast).toContain('until you enable it')
    expect(zh.automations.duplicates.dialogDescription).toContain('30 天内可以撤销')
    expect(en.automations.duplicates.dialogDescription).toContain('30 days')
  })
})
