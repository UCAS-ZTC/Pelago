// Integration & security tests for pre-launch trial runs (Items 7-11):
// - New task trial stays paused, runs once, excluded from today's achieved count, never auto-runs until accepted
// - Edit trial on live task keeps old config running, trials staged edits, replaces only on accept
// - Strict trial boundary guards across Direct/Antigravity/Codex: outward/pay/delete ALWAYS ask even
//   with autonomous mode, standing permissions, full-access, or ownerSaidSo
// - Employee --trial / automation_trial_accept requires journal-verified owner "可以"/"yes" after trial finishes
// - Anonymous local-cli cannot call automation.trial.accept / discard / merge / mergeUndo
// - Event-only trial replays latest real event (never sample) and refuses clearly when none exists
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EVENT_ONLY_SCHEDULE } from '../../shared/automation-event-triggers'
import { webhookRuleId } from '../../shared/connector-webhook-contract'
import { summarizeTodayAutomationRuns } from '../../shared/automations/history/automation-run-outcome'
import type { Bot } from '../../shared/bot-types'
import { closeTestStores, testState } from '../persistence/persistence-test-harness'
import { classifyExecutionGovernanceGate } from '../pelago-direct/pelago-direct-governance-policy'
import { standingApprovalOf } from '../pelago-direct/pelago-direct-standing-approval'
import { isTrialAlwaysAskBoundary } from '../pelago-direct/pelago-direct-approval-boundary'
import { judgeEmployeeAction } from '../employee-actions/employee-action-rules'
import { AUTOMATION_TRIAL_AND_MERGE_METHODS } from '../runtime/rpc/methods/automations/automation-trial-and-merge-methods'
import { storeWith } from './automation-launch.test-fixture'
import { AutomationService } from './automation-service'
import {
  acceptAutomationTrial,
  discardAutomationTrial,
  effectiveAutomationForRun,
  findLatestRealEventForAutomation,
  NO_REAL_EVENT_FOR_TRIAL_ERROR
} from './automation-trial'
import {
  clearAutomationRunResultRegistryForTests,
  isActiveAutomationTrialSession,
  registerActiveAutomationRun
} from './run-history/automation-run-result-registry'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

function makeMockRuntime(store: Awaited<ReturnType<typeof storeWith>>['store'], service: AutomationService, bots: Bot[] = []) {
  return {
    listAutomations: () => store.listAutomations(),
    listAutomationRuns: (id?: string) => store.listAutomationRuns(id),
    showAutomation: (id: string) => {
      const found = store.listAutomations().find((a) => a.id === id)
      if (!found) {
        throw new Error('Automation not found.')
      }
      return found
    },
    updateAutomation: async (id: string, updates: Parameters<typeof store.updateAutomation>[1]) =>
      store.updateAutomation(id, updates),
    runAutomationTrial: (id: string, _owner?: unknown, options?: { trialKind?: 'new' | 'edit' }) =>
      service.runTrial(id, options),
    mergeAutomations: async (input: Parameters<typeof store.mergeAutomations>[0]) =>
      store.mergeAutomations(input),
    undoMergeAutomations: async (mergeId: string) => store.undoMergeAutomations(mergeId),
    bots: { list: () => bots },
    lookAround: { botOfLook: () => null, botOfTidyUp: () => null }
  }
}

describe('pre-launch automation trials (Items 7-11)', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'pelago-trial-'))
    clearAutomationRunResultRegistryForTests()
  })

  afterEach(async () => {
    clearAutomationRunResultRegistryForTests()
    await closeTestStores()
    vi.restoreAllMocks()
    rmSync(testState.dir, { recursive: true, force: true })
  })

  it('new task trial saves paused, runs once, excludes from today achieved count, and enables only when accepted (Items 7 & 8)', async () => {
    const dtstart = Date.UTC(2026, 5, 1, 0, 0)
    const { store } = await storeWith({ rrule: '30 9 * * *', dtstart, timezone: 'UTC' })
    const launchedPrompts: string[] = []
    const service = new AutomationService(store, {
      terminalLauncher: {
        available: () => true,
        launch: async ({ automation }) => {
          launchedPrompts.push(automation.prompt)
          return {
            workspaceId: 'r1::wt1',
            terminalSessionId: 'term-trial-1',
            completion: Promise.resolve({
              status: 'completed' as const,
              outputSnapshot: {
                format: 'plain_text' as const,
                content: 'Inbox summarized.',
                capturedAt: Date.now(),
                truncated: false
              }
            })
          }
        }
      }
    })
    const created = store.createAutomation({
      name: 'Morning brief',
      prompt: 'Summarize inbox',
      agentId: 'claude',
      projectId: 'r1',
      workspaceMode: 'existing',
      workspaceId: 'r1::wt1',
      timezone: 'UTC',
      rrule: '30 9 * * *',
      dtstart,
      enabled: false,
      maxRunCostUsd: 0.5,
      trial: { kind: 'new', status: 'running', createdAt: 1000, updatedAt: 1000 }
    })

    const trialRun = await service.runTrial(created.id, { trialKind: 'new' })
    expect(trialRun.trial).toBe(true)
    expect(trialRun.trialKind).toBe('new')

    await vi.waitFor(() => {
      const a = store.listAutomations().find((x) => x.id === created.id)
      expect(a?.trial?.status).toBe('ready')
    })
    expect(launchedPrompts).toEqual(['Summarize inbox'])

    // Task stays paused (never starts on schedule on its own).
    const afterTrial = store.listAutomations().find((x) => x.id === created.id)!
    expect(afterTrial.enabled).toBe(false)
    expect(afterTrial.trial?.status).toBe('ready')

    // Mark trial run with outcome='achieved' and verify summarizeTodayAutomationRuns excludes it!
    store.updateAutomationRun({
      runId: trialRun.id,
      status: 'completed',
      outcome: 'achieved',
      outcomeSummary: 'Checked inbox'
    })
    const normalRun = store.createAutomationRun(created, Date.now(), 'scheduled')
    store.updateAutomationRun({
      runId: normalRun.id,
      status: 'completed',
      outcome: 'achieved',
      outcomeSummary: 'Real run'
    })
    const today = summarizeTodayAutomationRuns(store.listAutomationRuns(created.id), {
      now: Date.now(),
      timezone: 'UTC'
    })
    expect(today.total).toBe(1)
    expect(today.achieved).toBe(1)

    // Owner accepts -> task becomes enabled and trial state clears.
    const runtime = makeMockRuntime(store, service)
    const activated = await acceptAutomationTrial(runtime as never, {
      id: created.id,
      by: { kind: 'owner' }
    })
    expect(activated.enabled).toBe(true)
    expect(activated.trial).toBeUndefined()
  })

  it('edit trial on an already-running task trials staged changes while keeping live config intact until accepted (Item 9)', async () => {
    const dtstart = Date.UTC(2026, 5, 1, 0, 0)
    const { store } = await storeWith({ rrule: '30 9 * * *', dtstart, timezone: 'UTC' })
    const launchedPrompts: string[] = []
    const service = new AutomationService(store, {
      terminalLauncher: {
        available: () => true,
        launch: async ({ automation }) => {
          launchedPrompts.push(automation.prompt)
          return {
            workspaceId: 'r1::wt1',
            terminalSessionId: 'term-edit-1',
            completion: Promise.resolve({
              status: 'completed' as const,
              outputSnapshot: {
                format: 'plain_text' as const,
                content: 'New staged output.',
                capturedAt: Date.now(),
                truncated: false
              }
            })
          }
        }
      }
    })
    const live = store.createAutomation({
      name: 'Live task',
      prompt: 'OLD LIVE PROMPT',
      agentId: 'claude',
      projectId: 'r1',
      workspaceMode: 'existing',
      workspaceId: 'r1::wt1',
      timezone: 'UTC',
      rrule: '30 9 * * *',
      dtstart,
      enabled: true
    })

    // Stage edit trial without changing live prompt or schedule.
    store.updateAutomation(live.id, {
      trial: {
        kind: 'edit',
        status: 'running',
        pendingChanges: { prompt: 'NEW STAGED PROMPT', rrule: '30 9 * * * | 45 18 * * *' },
        createdAt: 1000,
        updatedAt: 1000
      }
    })
    const withStaged = store.listAutomations().find((a) => a.id === live.id)!
    expect(withStaged.prompt).toBe('OLD LIVE PROMPT')
    expect(withStaged.rrule).toBe('30 9 * * *')
    expect(withStaged.enabled).toBe(true)
    expect(effectiveAutomationForRun(withStaged, { trial: true, trialKind: 'edit' }).prompt).toBe(
      'NEW STAGED PROMPT'
    )
    expect(effectiveAutomationForRun(withStaged, { trial: undefined }).prompt).toBe('OLD LIVE PROMPT')

    const editTrialRun = await service.runTrial(live.id, { trialKind: 'edit' })
    await vi.waitFor(() => {
      const a = store.listAutomations().find((x) => x.id === live.id)
      expect(a?.trial?.status).toBe('ready')
    })
    expect(editTrialRun.trial).toBe(true)
    expect(editTrialRun.trialKind).toBe('edit')
    expect(launchedPrompts).toEqual(['NEW STAGED PROMPT'])

    // Live config is STILL the old prompt & schedule!
    const stillOld = store.listAutomations().find((a) => a.id === live.id)!
    expect(stillOld.prompt).toBe('OLD LIVE PROMPT')
    expect(stillOld.rrule).toBe('30 9 * * *')

    // Accept replaces live config with staged changes.
    const runtime = makeMockRuntime(store, service)
    const replaced = await acceptAutomationTrial(runtime as never, {
      id: live.id,
      by: { kind: 'owner' }
    })
    expect(replaced.prompt).toBe('NEW STAGED PROMPT')
    expect(replaced.rrule).toBe('30 9 * * * | 45 18 * * *')
    expect(replaced.trial).toBeUndefined()

    // Discard drops staged edits without modifying live config.
    store.updateAutomation(live.id, {
      trial: {
        kind: 'edit',
        status: 'ready',
        pendingChanges: { prompt: 'DISCARD ME' },
        createdAt: 2000,
        updatedAt: 2000
      }
    })
    const discarded = await discardAutomationTrial(runtime as never, { id: live.id })
    expect(discarded.prompt).toBe('NEW STAGED PROMPT')
    expect(discarded.trial).toBeUndefined()
  })

  it('always asks owner for outward/pay/irreversible actions during a trial even with autonomous mode, full-access, standing permissions, or ownerSaidSo (Item 8)', async () => {
    expect(isTrialAlwaysAskBoundary({ boundary: 'outward' })).toBe(true)
    expect(
      isTrialAlwaysAskBoundary({ boundary: 'outside_tool', boundaryDetail: { actionKind: 'pay' } })
    ).toBe(true)
    expect(isTrialAlwaysAskBoundary({ boundary: 'lasting_delete' })).toBe(true)
    expect(isTrialAlwaysAskBoundary({ boundary: 'outside_folder' })).toBe(false)

    // Register active trial session.
    registerActiveAutomationRun({
      sessionId: 'sess-trial-1',
      runId: 'run-t1',
      automationId: 'auto-t1',
      automationName: 'Trial Task',
      botId: 'bot-1',
      startedAt: Date.now(),
      trial: true
    })
    expect(isActiveAutomationTrialSession('sess-trial-1')).toBe(true)

    // 1. Standing approvals / ownerSaidSo / workflow approvals MUST return null during a trial.
    const standingBridge = {
      isMatterApproved: vi.fn(async () => true),
      findStandingPermission: vi.fn(async () => ({ id: 'sp-1', botId: 'bot-1', what: { kind: 'im_send' } })),
      checkOwnerSaidSo: vi.fn(async () => ({ approved: true, matchedQuote: '发吧不用问我' }))
    }
    const trialStanding = await standingApprovalOf({
      bridge: standingBridge as never,
      sessionId: 'sess-trial-1',
      botId: 'bot-1',
      turnId: 'turn-1',
      actsForOwner: true,
      matterScope: { kind: 'im_send' } as never,
      ownerSaidSoRequest: { boundary: 'outward' } as never,
      governancePolicy: 'autonomous',
      isTrialRun: true,
      trialAlwaysAsk: true
    })
    expect(trialStanding).toBeNull()
    expect(standingBridge.isMatterApproved).not.toHaveBeenCalled()
    expect(standingBridge.findStandingPermission).not.toHaveBeenCalled()
    expect(standingBridge.checkOwnerSaidSo).not.toHaveBeenCalled()

    // 2. Pelago Direct governance gate: even in `autonomous` mode + `full-access`, outward IM send
    // during an active trial MUST produce a governance_proposal instead of `pass`!
    const imDecision = classifyExecutionGovernanceGate({
      toolName: 'im_send_file',
      args: { path: 'report.pdf', channel: 'feishu' },
      sessionId: 'sess-trial-1',
      governancePolicy: 'autonomous',
      permissionMode: 'full-access',
      isCompanyBot: true,
      isStructuredWorkerSession: false,
      actsForOwner: true,
      isAuthorizedSharedDeliverableWrite: false
    })
    expect(imDecision.mode).toBe('governance_proposal')

    // And an outward shell command (`gh pr merge`) during trial in autonomous + full-access also asks across all 3 engines!
    const shellDecision = classifyExecutionGovernanceGate({
      toolName: 'run_shell',
      args: { command: 'gh pr merge 123' },
      sessionId: 'sess-trial-1',
      governancePolicy: 'autonomous',
      permissionMode: 'full-access',
      isCompanyBot: true,
      isStructuredWorkerSession: false,
      actsForOwner: true,
      isAuthorizedSharedDeliverableWrite: false
    })
    expect(shellDecision.mode).toBe('governance_proposal')

    for (const engine of ['antigravity', 'codex'] as const) {
      const verdicts = judgeEmployeeAction(
        { kind: 'command', command: 'gh pr merge 123' },
        {
          sessionId: 'sess-trial-1',
          botId: 'bot-1',
          launchDirectory: testState.dir,
          governancePolicy: 'autonomous',
          permissionMode: 'full-access',
          isIsolatedStep: false,
          isAutomationTrial: true,
          engine,
          generation: '1'
        }
      )
      expect(verdicts[0]?.answer, engine).toBe('ask')
    }
  })

  it('requires journal-verified owner confirmation for employee trial-accept and blocks anonymous local-cli (Item 10 & security)', async () => {
    const dtstart = Date.UTC(2026, 5, 1, 0, 0)
    const { store } = await storeWith({ rrule: '30 9 * * *', dtstart, timezone: 'UTC' })
    const service = new AutomationService(store)
    const employee = { id: 'bot-1', name: 'Ops', chatSessionId: 'home-bot-1', paused: false } as unknown as Bot
    const task = store.createAutomation({
      name: 'Employee trialed task',
      prompt: 'Check metrics',
      agentId: 'pelago-direct',
      bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
      projectId: '',
      workspaceMode: 'existing',
      timezone: 'UTC',
      rrule: '30 9 * * *',
      dtstart,
      enabled: false,
      trial: {
        kind: 'new',
        status: 'ready',
        originSessionId: 'home-bot-1',
        resultShownAt: 5_000,
        createdAt: 1_000,
        updatedAt: 5_000
      }
    })
    const runtime = makeMockRuntime(store, service, [employee])

    // Employee without owner reply -> refused.
    await expect(
      acceptAutomationTrial(runtime as never, {
        id: task.id,
        by: { kind: 'employee', bot: employee, sessionId: 'home-bot-1' },
        readOwnerReply: async () => null
      })
    ).rejects.toThrow(/owner has not confirmed/i)

    // Employee with non-confirming owner reply ("再改改") -> refused.
    await expect(
      acceptAutomationTrial(runtime as never, {
        id: task.id,
        by: { kind: 'employee', bot: employee, sessionId: 'home-bot-1' },
        readOwnerReply: async () => '先改一下时间再看'
      })
    ).rejects.toThrow(/owner has not confirmed/i)

    // Employee after owner says "可以" in chat -> accepted!
    const accepted = await acceptAutomationTrial(runtime as never, {
      id: task.id,
      by: { kind: 'employee', bot: employee, sessionId: 'home-bot-1' },
      readOwnerReply: async () => '可以'
    })
    expect(accepted.enabled).toBe(true)
    expect(accepted.trial).toBeUndefined()

    // Anonymous local-cli (no botCliAuth session, not desktop owner) cannot call ANY trial/merge RPC!
    const anonContext = {
      caller: { kind: 'local-cli' },
      runtime
    } as never
    for (const methodName of [
      'automation.trial.accept',
      'automation.trial.discard',
      'automation.merge',
      'automation.mergeUndo'
    ] as const) {
      const def = AUTOMATION_TRIAL_AND_MERGE_METHODS.find((m) => m.name === methodName)!
      const sampleParams =
        methodName === 'automation.merge'
          ? { primaryId: 'a', duplicateIds: ['b'] }
          : methodName === 'automation.mergeUndo'
            ? { mergeId: 'm1' }
            : { id: task.id }
      await expect(def.handler(sampleParams as never, anonContext)).rejects.toThrow(/Only the owner/i)
    }
  })

  it('event-only trial replays the latest real event (never a sample) and refuses clearly when none exists (Item 11)', async () => {
    const { store } = await storeWith({ rrule: '30 9 * * *', dtstart: 1000, timezone: 'UTC' })
    const receivedEvents: unknown[] = []
    const service = new AutomationService(store, {
      botDispatcher: async ({ run }) => {
        receivedEvents.push(run.event)
        return {
          workspaceId: 'f1',
          sessionKind: 'chat' as const,
          chatSessionId: 'home-chat',
          terminalSessionId: null,
          completion: Promise.resolve({ status: 'completed' as const })
        }
      }
    })
    const eventTask = store.createAutomation({
      name: 'Handle deploy ping',
      prompt: 'Respond to deploy mention',
      agentId: 'pelago-direct',
      bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
      on: [{ id: 'trig-1', source: 'slack', event: 'mentioned' }],
      projectId: '',
      workspaceMode: 'existing',
      timezone: 'UTC',
      ...EVENT_ONLY_SCHEDULE,
      enabled: false
    })

    // 1. No events at all -> refuses clearly without fabricating any example.
    expect(findLatestRealEventForAutomation(store, eventTask)).toBeNull()
    await expect(service.runTrial(eventTask.id, { trialKind: 'new' })).rejects.toThrow(
      NO_REAL_EVENT_FOR_TRIAL_ERROR
    )

    // 2. Only a sample webhook event -> STILL ignored and refused!
    const hookId = 'wh_AbCdEfGh12345678'
    const whRuleId = webhookRuleId(hookId)
    const sampleWebhookTask = store.createAutomation({
      name: 'Webhook task',
      prompt: 'Process hook',
      agentId: 'pelago-direct',
      bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
      on: [{ id: whRuleId, source: 'webhook', event: 'call', rev: 1 }],
      projectId: '',
      workspaceMode: 'existing',
      timezone: 'UTC',
      ...EVENT_ONLY_SCHEDULE,
      enabled: false
    })
    store.createAutomationRun(sampleWebhookTask, 2_000, 'event', {
      triggerId: whRuleId,
      source: 'webhook',
      event: 'call',
      key: 'sample-1',
      occurredAt: 2_000,
      webhook: { hookId, callId: 'call_12345678901234567890', file: null, sample: true }
    })
    expect(findLatestRealEventForAutomation(store, sampleWebhookTask)).toBeNull()
    await expect(service.runTrial(sampleWebhookTask.id, { trialKind: 'new' })).rejects.toThrow(
      NO_REAL_EVENT_FOR_TRIAL_ERROR
    )

    // 3. Real prior Slack event -> replays that exact latest real event!
    store.createAutomationRun(eventTask, 3_000, 'event', {
      triggerId: 'trig-1',
      source: 'slack',
      event: 'mentioned',
      key: 'real-old',
      occurredAt: 3_000,
      actor: 'Alice',
      text: 'older deploy ping'
    })
    store.createAutomationRun(eventTask, 4_000, 'event', {
      triggerId: 'trig-1',
      source: 'slack',
      event: 'mentioned',
      key: 'real-latest',
      occurredAt: 4_000,
      actor: 'Bob',
      text: 'latest deploy ping'
    })

    const found = findLatestRealEventForAutomation(store, eventTask)
    expect(found?.key).toBe('real-latest')

    const run = await service.runTrial(eventTask.id, { trialKind: 'new' })
    expect(run.trial).toBe(true)
    expect(run.event?.key).toBe('real-latest')
    expect(run.event?.text).toBe('latest deploy ping')
    await vi.waitFor(() => {
      const done = store.listAutomationRuns(eventTask.id).find((r) => r.id === run.id)
      expect(done?.status).toBe('completed')
    })
    service.stop()
  })
})
