// Comprehensive unit & integration tests for P2-4:
// 1. Verified Feishu/Telegram owner IM DM inclusion vs strict exclusion of non-owner/external/event wakes.
// 2. Combat memory deduplication & JSON candidate parsing.
// 3. Trusted local owner event classification & allowTrustedTools opt-in boundary.
// 4. Durable SQLite cooldown & correlation dedup survival across engine restarts.
// 5. Async pipeline failure accounting into event rule circuit breaker (trips at 3 failures + updates trace).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import {
  botMemorySourcesOf,
  isVerifiedOwnerImConnectorBody
} from '../../../shared/bots/bot-memory-source'
import { isLocalTrustedOwnerEventSource } from '../../../shared/ztc-events/ztc-event-types'
import { ownerChatLines } from '../bot-memory-tidy-up'
import {
  isDuplicateMemoryFact,
  parseCombatMemoryCandidatesJson
} from '../pelago-org/pelago-combat-memory-consolidator'
import { runEventPipelineRoute } from './ztc-event-command-runner'
import { ZtcEventEngine } from './ztc-event-engine'
import { inProcessZtcEvents } from './ztc-events-ops'
import { ZtcEventsStore } from './ztc-events-store'

let tempDir = ''

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), 'pelago-p2-4-test-'))
})

afterEach(() => {
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true })
  }
})

describe('P2-4 verified owner IM memory ingestion & combat memory dedup', () => {
  it('includes verified Feishu/Telegram owner P2P DMs while excluding Slack, non-owner, app, and event-wake messages', () => {
    const feishuOwnerItem = {
      itemId: 'u-1',
      sequence: 1,
      observedAt: 1_000,
      turnScope: { kind: 'turn' as const, turnItemId: 't-1' },
      body: {
        kind: 'message' as const,
        role: 'user' as const,
        origin: 'connector' as const,
        asker: {
          source: 'feishu' as const,
          userId: 'ou_owner',
          role: 'owner' as const,
          place: { kind: 'direct_message' as const, id: 'oc_dm_1' }
        },
        blocks: [{ type: 'text' as const, text: '以后所有发版必须跑双主题实拍验收' }]
      }
    } as unknown as AgentJournalRenderItem

    const feishuReplyItem = {
      itemId: 'a-1',
      sequence: 2,
      observedAt: 1_100,
      turnScope: { kind: 'turn' as const, turnItemId: 't-1' },
      body: {
        kind: 'message' as const,
        role: 'assistant' as const,
        blocks: [{ type: 'text' as const, text: '收到，已记入发版规范。' }]
      }
    } as unknown as AgentJournalRenderItem

    const slackOtherItem = {
      itemId: 'u-2',
      sequence: 3,
      observedAt: 1_200,
      turnScope: { kind: 'turn' as const, turnItemId: 't-2' },
      body: {
        kind: 'message' as const,
        role: 'user' as const,
        origin: 'connector' as const,
        asker: {
          source: 'slack' as const,
          userId: 'U_OTHER',
          role: 'owner' as const,
          place: { kind: 'direct_message' as const, id: 'D123' }
        },
        blocks: [{ type: 'text' as const, text: 'untrusted slack message' }]
      }
    } as unknown as AgentJournalRenderItem

    const eventWakeItem = {
      itemId: 'u-3',
      sequence: 4,
      observedAt: 1_300,
      turnScope: { kind: 'turn' as const, turnItemId: 't-3' },
      body: {
        kind: 'message' as const,
        role: 'user' as const,
        origin: 'connector' as const,
        blocks: [{ type: 'text' as const, text: '[Event: local.webhook]' }]
      }
    } as unknown as AgentJournalRenderItem

    expect(isVerifiedOwnerImConnectorBody(feishuOwnerItem.body)).toBe(true)
    expect(isVerifiedOwnerImConnectorBody(slackOtherItem.body)).toBe(false)
    expect(isVerifiedOwnerImConnectorBody(eventWakeItem.body)).toBe(false)

    // Verified owner IM DM is NOT tagged as an outside memory source
    expect(botMemorySourcesOf([feishuOwnerItem.body]).places).toEqual([])
    expect(botMemorySourcesOf([slackOtherItem.body]).places.length).toBe(1)

    const lines = ownerChatLines([feishuOwnerItem, feishuReplyItem, slackOtherItem, eventWakeItem], 500)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toEqual({ by: 'owner', text: '以后所有发版必须跑双主题实拍验收' })
    expect(lines[1]).toEqual({ by: 'bot', text: '收到，已记入发版规范。' })
  })

  it('deduplicates repeated company/department memory candidates and parses fenced JSON cleanly', () => {
    const existing = [
      '- [2026-12-20] 所有发版前必须执行双主题视觉截图核验 · from: Feishu Owner DM',
      '- [2026-12-21] Always run isolated worktree tests before merging feature branches.'
    ]
    expect(isDuplicateMemoryFact('所有发版前必须执行双主题视觉截图核验', existing)).toBe(true)
    expect(
      isDuplicateMemoryFact('Always run isolated worktree tests before merging feature branches', existing)
    ).toBe(true)
    expect(isDuplicateMemoryFact('每周五下午自动生成研发成本复盘周报', existing)).toBe(false)

    const parsed = parseCombatMemoryCandidatesJson(
      '```json\n[{"scope":"company","text":"每周五自动输出成本复盘周报","reason":"创始人飞书决策"}]\n```'
    )
    expect(parsed).toHaveLength(1)
    expect(parsed[0]?.scope).toBe('company')
    expect(parsed[0]?.text).toBe('每周五自动输出成本复盘周报')
  })
})

describe('P2-4 trusted local events, durable restart-safe guards & async failure circuit breaker', () => {
  it('classifies local-trusted sources strictly and enables trusted pipeline tools ONLY with explicit allowTrustedTools opt-in', async () => {
    expect(isLocalTrustedOwnerEventSource({ type: 'local.git.changed', source: 'git:demo' })).toBe(true)
    expect(isLocalTrustedOwnerEventSource({ type: 'automation.completed', source: 'automation:a1' })).toBe(true)
    expect(isLocalTrustedOwnerEventSource({ type: 'local.webhook', source: 'local.webhook' })).toBe(true)
    // Bot, worker, rule, and spoofed source/type pairs MUST stay untrusted
    expect(isLocalTrustedOwnerEventSource({ type: 'bot.turn.completed', source: 'bot:b1' })).toBe(false)
    expect(isLocalTrustedOwnerEventSource({ type: 'local.git.changed', source: 'bot:b1' })).toBe(false)
    expect(isLocalTrustedOwnerEventSource({ type: 'worker.done', source: 'worker:w1' })).toBe(false)
    expect(isLocalTrustedOwnerEventSource({ type: 'custom.evt', source: 'rule:r1' })).toBe(false)

    const startRun = vi.fn(async (input: Record<string, unknown>) => ({
      runId: 'prun_test1',
      ...input
    }))
    const runtime = {
      pelagoPipelines: {
        listDefinitions: async () => [],
        engine: { startRun }
      }
    } as never

    const gitEvent = {
      eventId: 'evt-1',
      type: 'local.git.changed',
      source: 'git:my-repo',
      occurredAt: Date.now(),
      correlationId: 'corr-1',
      rootKey: 'local.git.changed:my-repo',
      depth: 0,
      payload: {},
      result: {}
    }

    // Without opt-in -> stays untrustedEventSource=true (zero-trust default)
    await runEventPipelineRoute(runtime, {
      pipelineId: 'pipe-ci',
      input: {},
      event: gitEvent,
      ruleId: 'rule-1',
      dispatchId: 'dsp-1',
      allowTrustedTools: false
    })
    expect(startRun).toHaveBeenLastCalledWith(
      expect.objectContaining({
        untrustedEventSource: true,
        worktreeId: null,
        sourceEventRuleId: 'rule-1',
        sourceEventDispatchId: 'dsp-1'
      })
    )

    // With explicit allowTrustedTools=true on local.git.changed -> trusted owner execution + defaultWorktreeId inheritance
    await runEventPipelineRoute(runtime, {
      pipelineId: 'pipe-ci',
      input: {},
      event: gitEvent,
      ruleId: 'rule-1',
      dispatchId: 'dsp-2',
      allowTrustedTools: true
    })
    expect(startRun).toHaveBeenLastCalledWith(
      expect.objectContaining({
        untrustedEventSource: false,
        worktreeId: undefined,
        actsForOwner: true,
        sourceEventRuleId: 'rule-1',
        sourceEventDispatchId: 'dsp-2'
      })
    )

    // Even WITH allowTrustedTools=true, a bot-originated event MUST remain untrusted!
    await runEventPipelineRoute(runtime, {
      pipelineId: 'pipe-ci',
      input: {},
      event: { ...gitEvent, type: 'bot.turn.completed', source: 'bot:dev-1' },
      ruleId: 'rule-1',
      dispatchId: 'dsp-3',
      allowTrustedTools: true
    })
    expect(startRun).toHaveBeenLastCalledWith(
      expect.objectContaining({ untrustedEventSource: true })
    )
  })

  it('persists cooldown & correlation dedup across engine restarts AND trips circuit breaker after 3 async pipeline failures', async () => {
    const dbPath = join(tempDir, 'ztc-events.sqlite')
    let store1: ZtcEventsStore | null = ZtcEventsStore.open(dbPath)
    let store2: ZtcEventsStore | null = null
    let engine1: ZtcEventEngine | null = null
    let engine2: ZtcEventEngine | null = null
    let launchCount = 0
    const makeEngine = (getStore: () => ZtcEventsStore) =>
      new ZtcEventEngine({
        store: () => inProcessZtcEvents(getStore),
        botCards: { upsert: vi.fn(), patchPoint: vi.fn() } as never,
        wakeBot: vi.fn(async () => 'ok'),
        runAutomation: vi.fn(async () => 'ok'),
        runCommand: vi.fn(async () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false })),
        runPipeline: vi.fn(async ({ dispatchId }) => {
          launchCount += 1
          return {
            summary: `Started async pipeline #${launchCount}`,
            runId: `prun_${launchCount}`,
            pipelineId: 'pipe-ci',
            asyncPending: true,
            dispatchId
          }
        }),
        notifyChanged: vi.fn()
      })

    try {
      engine1 = makeEngine(() => store1!)
      const cooldownRule = await engine1.upsertRule({
        id: 'rule-cooldown',
        name: 'Cooldown Persisted Rule',
        eventTypes: ['local.git.changed'],
        cooldownMs: 60_000,
        routes: [
          {
            id: 'r1',
            name: 'Run CI',
            action: { kind: 'run_pipeline', pipelineId: 'pipe-ci', allowTrustedTools: true }
          }
        ]
      })

      const first = await engine1.emit({
        type: 'local.git.changed',
        source: 'git:demo',
        subject: 'repo-a',
        correlationId: 'corr-dedup-1'
      })
      expect(first.dispatches[0]?.status).toBe('ok')
      expect(launchCount).toBe(1)

      // Simulate full app restart: dispose engine1 & close SQLite, reopen SQLite with fresh engine2!
      engine1.dispose()
      engine1 = null
      store1.dispose()
      store1 = null

      store2 = ZtcEventsStore.open(dbPath)
      engine2 = makeEngine(() => store2!)

      // 1. Same correlationId after restart -> blocked by persisted correlation dedup
      const dupCorr = await engine2.emit({
        type: 'local.git.changed',
        source: 'git:demo',
        subject: 'repo-a',
        correlationId: 'corr-dedup-1'
      })
      expect(dupCorr.dispatches[0]?.status).toBe('skipped')
      expect(dupCorr.dispatches[0]?.summary).toContain('cycle_detected')

      // 2. Different correlationId within cooldown window after restart -> blocked by persisted cooldown!
      const dupCooldown = await engine2.emit({
        type: 'local.git.changed',
        source: 'git:demo',
        subject: 'repo-a',
        correlationId: 'corr-dedup-2'
      })
      expect(dupCooldown.dispatches[0]?.status).toBe('skipped')
      expect(dupCooldown.dispatches[0]?.summary).toContain('cooldown_active')
      expect(launchCount).toBe(1)

      // 3. Async pipeline failures x3 -> circuit breaker trips automatically & blocks 4th launch!
      const breakerRule = await engine2.upsertRule({
        id: 'rule-breaker',
        name: 'Async Failure Breaker Rule',
        eventTypes: ['local.pr.checks_finished'],
        cooldownMs: 0,
        routes: [
          {
            id: 'r-async',
            name: 'Run Failing SOP',
            action: { kind: 'run_pipeline', pipelineId: 'pipe-fail', allowTrustedTools: true }
          }
        ]
      })

      for (let i = 1; i <= 3; i += 1) {
        const emitted = await engine2.emit({
          type: 'local.pr.checks_finished',
          source: 'pr:demo#1',
          subject: `run-${i}`,
          correlationId: `corr-fail-${i}`
        })
        const dispatchId = emitted.dispatches[0]!.dispatchId
        // Mere launch does NOT reset failure count
        const beforeSettle = store2.getRule(breakerRule.id)!
        expect(beforeSettle.failureCount).toBe(i - 1)
        await engine2.recordAsyncRuleOutcome({
          ruleId: breakerRule.id,
          dispatchId,
          ok: false,
          error: `Step failed on attempt ${i}`
        })
        const trace = await engine2.getTrace(`corr-fail-${i}`)
        expect(trace.dispatches[0]?.status).toBe('failed')
        expect(trace.dispatches[0]?.error).toContain(`Step failed on attempt ${i}`)
      }

      const tripped = store2.getRule(breakerRule.id)!
      expect(tripped.failureCount).toBe(3)
      expect(tripped.circuitBroken).toBe(true)
      expect(typeof tripped.trippedAt).toBe('number')

      // 4th event MUST be ignored because circuit breaker tripped!
      const countBefore4th = launchCount
      const fourth = await engine2.emit({
        type: 'local.pr.checks_finished',
        source: 'pr:demo#1',
        subject: 'run-4',
        correlationId: 'corr-fail-4'
      })
      expect(fourth.dispatches).toHaveLength(0)
      expect(launchCount).toBe(countBefore4th)

      // Verify late async success CANNOT silently un-trip a tripped circuit breaker (C1)
      await engine2.recordAsyncRuleOutcome({
        ruleId: breakerRule.id,
        dispatchId: null,
        ok: true
      })
      expect(store2.getRule(breakerRule.id)?.circuitBroken).toBe(true)

      // Verify idempotency: re-settling an already-settled dispatchId does NOT double-increment failureCount
      const settledCorr1 = await engine2.getTrace('corr-fail-1')
      const alreadySettledId = settledCorr1.dispatches[0]!.dispatchId
      await engine2.recordAsyncRuleOutcome({
        ruleId: breakerRule.id,
        dispatchId: alreadySettledId,
        ok: false,
        error: 'Duplicate replay'
      })
      expect(store2.getRule(breakerRule.id)?.failureCount).toBe(3)

      // Verify canceled async pipeline clears asyncPending without incrementing failureCount
      const cancelRule = await engine2.upsertRule({
        id: 'rule-cancel-check',
        name: 'Cancel Check Rule',
        eventTypes: ['local.webhook'],
        cooldownMs: 0,
        routes: [
          {
            id: 'r-cancel',
            name: 'Run Cancelable SOP',
            action: { kind: 'run_pipeline', pipelineId: 'pipe-cancel', allowTrustedTools: true }
          }
        ]
      })
      const cancelEmit = await engine2.emit({
        type: 'local.webhook',
        source: 'local.webhook',
        subject: 'cancel-1',
        correlationId: 'corr-cancel-1'
      })
      await engine2.recordAsyncRuleOutcome({
        ruleId: cancelRule.id,
        dispatchId: cancelEmit.dispatches[0]!.dispatchId,
        ok: false,
        status: 'canceled'
      })
      expect(store2.getRule(cancelRule.id)?.failureCount).toBe(0)
      const cancelTrace = await engine2.getTrace('corr-cancel-1')
      expect(cancelTrace.dispatches[0]?.metadata?.asyncPending).toBe(false)
      expect(cancelTrace.dispatches[0]?.metadata?.asyncSettledStatus).toBe('canceled')

      // Verify tightened source trust: local.webhook & card:* cannot spoof reserved local.git.changed!
      expect(isLocalTrustedOwnerEventSource({ type: 'local.webhook', source: 'local.webhook' })).toBe(true)
      expect(isLocalTrustedOwnerEventSource({ type: 'local.git.changed', source: 'local.webhook' })).toBe(false)
      expect(isLocalTrustedOwnerEventSource({ type: 'card.action', source: 'card:c1' })).toBe(true)
      expect(isLocalTrustedOwnerEventSource({ type: 'local.git.changed', source: 'card:c1' })).toBe(false)

      // Verify dedup does NOT suffer short-line substring false positives (M5)
      expect(
        isDuplicateMemoryFact(
          'Always run CI integration smoke tests before publishing installers',
          ['CI', '### Release Notes']
        )
      ).toBe(false)

      // Verify cleanup on rule delete removes persisted cooldowns too
      expect(await engine2.deleteRule(cooldownRule.id)).toBe(true)
      const remaining = store2.listActiveGuards(Date.now())
      expect(remaining.some((g) => g.guardKey.startsWith(`${cooldownRule.id}\u001f`))).toBe(false)
    } finally {
      engine2?.dispose()
      store2?.dispose()
      engine1?.dispose()
      store1?.dispose()
    }
  })
})
