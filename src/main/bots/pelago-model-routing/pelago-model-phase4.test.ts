// Invariant tests for Pelago Phase 4: SQLite ledger, FinOps aggregation, budget guardrails,
// Tier 3 rolling semantic checkpoints (12s timeout fallback + redaction + cache), and quota failover.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  isPelagoRoutingSource,
  takeMatchingPooledProviderHandle
} from '../../../shared/agent-session/lifecycle/provider-switch/pelago-provider-handle-pool'
import { encodePersistedAgentSessionProviderHandleChain } from '../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle'
import { BotSchema } from '../../../shared/bots/bot-record-schemas'
import {
  CORRUPT_MODEL_POLICY_FAIL_CLOSED,
  resolveEffectiveModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import { classifyModelBuiltin } from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import { PelagoModelBudgetSchema } from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { redactRescuedTokens } from '../pelago-bot-rescued-context-store'
import {
  formatCheckpointForHandoff,
  parseCheckpointSummaryJson,
  resolveSmartHandoffCheckpoint,
  shouldGenerateSmartCheckpoint
} from './pelago-handoff-checkpoint'
import {
  computeUsageEventCost,
  evaluateBotBudgetStatus,
  isBotBudgetHardLocked
} from './pelago-model-budget'
import { PelagoModelLedgerStore } from './pelago-model-ledger-store'
import { MODEL_POLICY_FILENAME, readCompanyModelPolicyStrict } from './pelago-model-registry-store'
import { resolveModelRoute } from './pelago-model-router'
import { ztcSharedBotsFolder } from '../ztc-shared/ztc-shared-bot-store'
import {
  canTriggerQuotaFailover,
  isRateLimitFailureText,
  MAX_FAILOVER_PER_TURN,
  recordQuotaFailoverAttempt,
  resetQuotaFailoverForTest
} from './pelago-quota-failover'
import { agentJournalSubmissionKey } from '../../../shared/agent-session/journal/agent-session-journal-item-key'
import {
  claimFailoverAutoRetrySlot,
  extractSafeFailoverRetryContext
} from './pelago-quota-failover-retry'
import { mintFailoverRetryMessageId } from './pelago-failover-retry-id'

const stores: PelagoModelLedgerStore[] = []
function memLedger(): PelagoModelLedgerStore {
  const s = PelagoModelLedgerStore.open(':memory:')
  stores.push(s)
  return s
}

afterEach(() => {
  resetQuotaFailoverForTest()
  while (stores.length > 0) {
    stores.pop()!.close()
  }
})

describe('PelagoModelLedgerStore & FinOps aggregation', () => {
  it('records usage idempotently, separates measured/estimated/free costs, and computes savings vs frontier', () => {
    const store = memLedger()
    const now = 1_750_000_000_000

    expect(
      store.recordUsageEvent({
        id: 'evt-1',
        botId: 'bot-1',
        deptId: 'dept-eng',
        sessionId: 's-1',
        agent: 'antigravity',
        model: 'gemini-2.5-flash',
        tier: 'economy',
        billingKind: 'subscription',
        quotaWeight: 0.5,
        inputTokens: 100_000,
        outputTokens: 20_000,
        costUsd: 0.08,
        costBasis: 'estimated',
        routingSource: 'bot-self',
        createdAt: now - 1_000
      })
    ).toBe(true)
    // Duplicate ID must be ignored (idempotent insert).
    expect(
      store.recordUsageEvent({
        id: 'evt-1',
        botId: 'bot-1',
        sessionId: 's-1',
        agent: 'antigravity',
        tier: 'economy',
        billingKind: 'subscription',
        quotaWeight: 0.5,
        inputTokens: 100_000,
        outputTokens: 20_000,
        costUsd: 0.08,
        costBasis: 'estimated',
        routingSource: 'bot-self',
        createdAt: now - 1_000
      })
    ).toBe(false)

    store.recordUsageEvent({
      id: 'evt-2',
      botId: 'bot-1',
      deptId: 'dept-eng',
      sessionId: 's-1',
      agent: 'codex',
      model: 'gpt-5.4',
      tier: 'frontier',
      billingKind: 'api',
      quotaWeight: 4,
      inputTokens: 10_000,
      outputTokens: 5_000,
      costUsd: 0.5,
      costBasis: 'measured',
      routingSource: 'failover',
      createdAt: now - 500
    })

    store.recordUsageEvent({
      id: 'evt-3',
      botId: 'bot-2',
      deptId: 'dept-ops',
      sessionId: 's-2',
      agent: 'opencode',
      model: 'ollama/qwen3:8b',
      tier: 'economy',
      billingKind: 'local',
      quotaWeight: 0,
      inputTokens: 50_000,
      outputTokens: 10_000,
      costUsd: 0,
      costBasis: 'free',
      routingSource: 'policy',
      createdAt: now - 200
    })

    // Expired event outside 7-day window
    store.recordUsageEvent({
      id: 'evt-old',
      botId: 'bot-1',
      sessionId: 's-0',
      agent: 'claude',
      tier: 'balanced',
      billingKind: 'api',
      quotaWeight: 1,
      inputTokens: 1_000,
      outputTokens: 1_000,
      costUsd: 9.99,
      costBasis: 'measured',
      routingSource: 'user',
      createdAt: now - 40 * 24 * 60 * 60 * 1000
    })

    const summary = store.summarizeUsage({ windowDays: 7, now })
    expect(summary.totalCalls).toBe(3)
    expect(summary.measuredCostUsd).toBe(0.5)
    expect(summary.estimatedCostUsd).toBe(0.08)
    // Unified non-local quota units include both subscription (0.5) and API (4.0) calls, excluding local (0).
    expect(summary.totalQuotaUnits).toBe(4.5)
    expect(summary.savedQuotaUnits).toBe(4.5)
    expect(summary.failoverCalls).toBe(1)
    expect(summary.estimatedSavingsPercent).toBeGreaterThan(50)

    const engOnly = store.summarizeUsage({ windowDays: 7, deptId: 'dept-eng', now })
    expect(engOnly.totalCalls).toBe(2)

    const totals = store.readBotSpendTotals('bot-1', now)
    expect(totals.dailyUsd).toBeCloseTo(0.58, 3)
    expect(totals.dailyQuotaUnits).toBe(4.5)
  })

  it('prunes checkpoints >30d and usage >90d', () => {
    const store = memLedger()
    const now = 1_800_000_000_000
    store.saveHandoffCheckpoint({
      sessionId: 's-old',
      epoch: 'root',
      throughSequence: 10,
      summary: {
        goals: ['g'],
        decisions: [],
        modifiedFiles: [],
        openTodos: [],
        constraints: [],
        latestState: 'ok'
      },
      modelUsed: 'flash',
      createdAt: now - 35 * 24 * 60 * 60 * 1000
    })
    store.pruneExpired(now, true)
    expect(store.getHandoffCheckpoint('s-old', 'root', 10)).toBeNull()
  })
})

describe('budget guardrails & cost basis calculation', () => {
  it('transitions ok -> soft_warn -> hard_locked across USD and subscription quota caps', () => {
    const budget = {
      dailySoftUsd: 5,
      dailyHardUsd: 10,
      dailySoftQuotaUnits: 20,
      dailyHardQuotaUnits: 40
    }
    expect(
      evaluateBotBudgetStatus('b1', budget, { dailyUsd: 2, weeklyUsd: 2, dailyQuotaUnits: 5 }).level
    ).toBe('ok')
    expect(
      evaluateBotBudgetStatus('b1', budget, { dailyUsd: 6, weeklyUsd: 6, dailyQuotaUnits: 5 }).level
    ).toBe('soft_warn')
    const hardUsd = evaluateBotBudgetStatus('b1', budget, {
      dailyUsd: 10,
      weeklyUsd: 10,
      dailyQuotaUnits: 5
    })
    expect(hardUsd.level).toBe('hard_locked')
    expect(hardUsd.hardLocked).toBe(true)

    const hardQuota = evaluateBotBudgetStatus('b1', budget, {
      dailyUsd: 0,
      weeklyUsd: 0,
      dailyQuotaUnits: 42
    })
    expect(hardQuota.hardLocked).toBe(true)
  })

  it('marks local Ollama models free and respects explicit reportedCostUsd as measured', () => {
    const local = computeUsageEventCost({
      agent: 'opencode',
      model: 'ollama/qwen3:8b',
      overrides: [],
      inputTokens: 50_000,
      outputTokens: 10_000
    })
    expect(local.costBasis).toBe('free')
    expect(local.costUsd).toBe(0)
    expect(local.quotaWeight).toBe(0)

    const measured = computeUsageEventCost({
      agent: 'claude',
      model: 'claude-sonnet-4-6',
      overrides: [],
      inputTokens: 1_000,
      outputTokens: 500,
      reportedCostUsd: 0.123
    })
    expect(measured.costBasis).toBe('measured')
    expect(measured.costUsd).toBe(0.123)
  })
})

describe('Tier 3 smart handoff checkpoint (redaction, caching, 12s timeout fallback)', () => {
  it('enforces trigger thresholds & caches parsed summaries', async () => {
    expect(
      shouldGenerateSmartCheckpoint({
        isDelta: true,
        truncated: true,
        messageCount: 100,
        excerptChars: 50_000
      })
    ).toBe(false)
    expect(
      shouldGenerateSmartCheckpoint({
        isDelta: false,
        truncated: false,
        messageCount: 10,
        excerptChars: 2_000
      })
    ).toBe(false)
    expect(
      shouldGenerateSmartCheckpoint({
        isDelta: false,
        truncated: true,
        messageCount: 12,
        excerptChars: 5_000
      })
    ).toBe(true)

    const ledger = memLedger()
    const fakeAntKey = ['sk', 'ant', 'api03', 'SECRETTOKEN1234567890ABCDEF'].join('-')
    const fakeGhToken = ['ghp', '1234567890abcdefghijklmnopqrstuvwx'].join('_')
    const runner = vi.fn(async (prompt: string) => {
      // Secret in transcript must be redacted BEFORE reaching the summarizer model.
      expect(prompt).not.toContain(fakeAntKey)
      return {
        modelUsed: 'gemini-2.5-flash',
        text: JSON.stringify({
          goals: ['Ship v0.0.4'],
          decisions: ['Use SQLite WAL ledger'],
          modifiedFiles: ['src/a.ts'],
          openTodos: ['Run CDP screenshot'],
          constraints: ['Keep main releasable'],
          latestState: `Phase 4 implemented with token ${fakeGhToken}`
        })
      }
    })

    const first = await resolveSmartHandoffCheckpoint({
      sessionId: 'sess-1',
      epoch: 'root',
      throughSequence: 88,
      isDelta: false,
      truncated: true,
      messageCount: 55,
      excerptText: `User passed ${fakeAntKey} earlier.`,
      modifiedFiles: ['src/b.ts'],
      runner,
      ledger
    })
    expect(first).not.toBeNull()
    expect(first?.fromCache).toBe(false)
    expect(first?.summary.modifiedFiles).toEqual(['src/b.ts', 'src/a.ts'])
    expect(first?.formattedText).not.toContain(fakeGhToken)
    expect(runner).toHaveBeenCalledTimes(1)

    const second = await resolveSmartHandoffCheckpoint({
      sessionId: 'sess-1',
      epoch: 'root',
      throughSequence: 88,
      isDelta: false,
      truncated: true,
      messageCount: 55,
      excerptText: 'ignored because cached',
      modifiedFiles: [],
      runner,
      ledger
    })
    expect(second?.fromCache).toBe(true)
    expect(runner).toHaveBeenCalledTimes(1)
  })

  it('gracefully returns null on timeout or malformed JSON (Tier 2 fallback)', async () => {
    const ledger = memLedger()
    const slowRunner = (_prompt: string, signal: AbortSignal) =>
      new Promise<{ text: string; modelUsed: string } | null>((resolve) => {
        const timer = setTimeout(() => resolve({ text: '{}', modelUsed: 'slow' }), 5_000)
        signal.addEventListener('abort', () => {
          clearTimeout(timer)
          resolve(null)
        })
      })
    const timedOut = await resolveSmartHandoffCheckpoint({
      sessionId: 'sess-timeout',
      epoch: 'root',
      throughSequence: 5,
      isDelta: false,
      truncated: true,
      messageCount: 60,
      excerptText: 'long chat',
      modifiedFiles: [],
      timeoutMs: 60,
      runner: slowRunner,
      ledger
    })
    expect(timedOut).toBeNull()
    expect(parseCheckpointSummaryJson('not json at all')).toBeNull()
    expect(
      formatCheckpointForHandoff(
        {
          goals: ['g1'],
          decisions: [],
          modifiedFiles: [],
          openTodos: [],
          constraints: [],
          latestState: 'done'
        },
        'flash'
      )
    ).toContain('Pelago Semantic Handoff Checkpoint')
  })
})

describe('quota failover detection & sliding limit', () => {
  it('detects 429/rate-limit messages and caps failovers at MAX_FAILOVER_PER_TURN = 2', () => {
    expect(MAX_FAILOVER_PER_TURN).toBe(2)
    expect(isRateLimitFailureText('HTTP 429 Too Many Requests')).toBe(true)
    expect(isRateLimitFailureText('usageLimitReached for provider')).toBe(true)
    expect(isRateLimitFailureText('SyntaxError: unexpected token')).toBe(false)
    // Bare `429` (line numbers, ports, counts) must not false-trigger quota failover.
    expect(isRateLimitFailureText('Error at src/app.ts:429')).toBe(false)
    expect(isRateLimitFailureText('status: 429')).toBe(true)

    expect(canTriggerQuotaFailover('s-f', 0)).toEqual({ allowed: true, attempt: 1 })
    recordQuotaFailoverAttempt('s-f', 0)
    expect(canTriggerQuotaFailover('s-f', 1000)).toEqual({ allowed: true, attempt: 2 })
    recordQuotaFailoverAttempt('s-f', 1000)
    expect(canTriggerQuotaFailover('s-f', 2000).allowed).toBe(false)
    expect(canTriggerQuotaFailover('s-f', 15 * 60 * 1000 + 10).allowed).toBe(true)
  })

  it('allows safe auto-retry only for zero-tool-call owner plain-text turns and strictly caps at 1 retry', () => {
    const plainUserOpener = {
      itemId: 'u-1',
      revision: 1,
      sequence: 1,
      observedAt: 1000,
      body: {
        kind: 'message' as const,
        role: 'user' as const,
        blocks: [{ type: 'text' as const, text: 'Summarize today revenue' }]
      }
    }

    // Zero tool calls + zero assistant text -> eligible
    const okCtx = extractSafeFailoverRetryContext({
      turnItemId: 't-1',
      turnItems: [],
      openerMessages: [plainUserOpener],
      submissions: []
    })
    expect(okCtx).toEqual({ promptText: 'Summarize today revenue', sourceKey: 't-1' })

    // Strict max-1 claim per turn + owner-only + non-group-room
    expect(claimFailoverAutoRetrySlot('s-1', okCtx!, false, false)).toBeNull()
    expect(claimFailoverAutoRetrySlot('s-1', okCtx!, true, true)).toBeNull()
    expect(claimFailoverAutoRetrySlot('s-1', okCtx!, true, false)).toEqual(okCtx)
    expect(claimFailoverAutoRetrySlot('s-1', okCtx!, true, false)).toBeNull()

    // Tool call occurred before 429 -> MUST NOT auto-retry (avoid duplicate side effects)
    expect(
      extractSafeFailoverRetryContext({
        turnItemId: 't-2',
        turnItems: [
          {
            itemId: 'tc-1',
            revision: 1,
            sequence: 2,
            observedAt: 1001,
            body: {
              kind: 'tool-call',
              name: 'bash',
              input: { cmd: 'rm -rf tmp' },
              state: 'completed'
            }
          }
        ],
        openerMessages: [plainUserOpener],
        submissions: []
      })
    ).toBeNull()

    // Already an auto-retry submission -> MUST NOT loop
    expect(
      extractSafeFailoverRetryContext({
        turnItemId: 't-3',
        turnItems: [],
        openerMessages: [plainUserOpener],
        submissions: [
          {
            clientMessageId: mintFailoverRetryMessageId(1_798_000_000_000),
            fence: 1,
            payloadFingerprint: 'fp',
            dispatchState: 'accepted',
            providerItemId: null,
            reason: null,
            submittedAt: 1000,
            resolvedAt: 1000,
            answeredInTurn: { turnItemId: 't-3', via: 'start' }
          }
        ]
      })
    ).toBeNull()

    // Assistant already emitted output -> skip auto-retry
    expect(
      extractSafeFailoverRetryContext({
        turnItemId: 't-4',
        turnItems: [
          {
            itemId: 'a-1',
            revision: 1,
            sequence: 2,
            observedAt: 1002,
            body: {
              kind: 'message',
              role: 'assistant',
              blocks: [{ type: 'text', text: 'Partial answer...' }]
            }
          }
        ],
        openerMessages: [plainUserOpener],
        submissions: []
      })
    ).toBeNull()

    // Self-opening auto-retry submission (`answeredInTurn` undefined) MUST NOT auto-retry a second time!
    const retryMsgId = mintFailoverRetryMessageId(1_798_000_000_000)
    expect(
      extractSafeFailoverRetryContext({
        turnItemId: 't-3b',
        turnItems: [],
        openerMessages: [{ ...plainUserOpener, itemId: agentJournalSubmissionKey(retryMsgId) }],
        submissions: [
          {
            clientMessageId: retryMsgId,
            fence: 1,
            payloadFingerprint: 'fp',
            dispatchState: 'accepted',
            providerItemId: null,
            reason: null,
            submittedAt: 1000,
            resolvedAt: 1000
          }
        ]
      })
    ).toBeNull()

    // Connector / automation / paired-device / question turns MUST NOT auto-retry as Host Owner!
    expect(
      extractSafeFailoverRetryContext({
        turnItemId: 't-6',
        turnItems: [],
        openerMessages: [
          { ...plainUserOpener, body: { ...plainUserOpener.body, origin: 'connector' } }
        ],
        submissions: []
      })
    ).toBeNull()
    expect(
      extractSafeFailoverRetryContext({
        turnItemId: 't-7',
        turnItems: [],
        openerMessages: [
          {
            ...plainUserOpener,
            body: {
              ...plainUserOpener.body,
              typedBy: { by: 'device' as const, deviceId: 'phone-1', own: false }
            }
          }
        ],
        submissions: []
      })
    ).toBeNull()

    // External/agent sender (`from`) or slash command -> skip auto-retry
    expect(
      extractSafeFailoverRetryContext({
        turnItemId: 't-5',
        turnItems: [],
        openerMessages: [
          {
            ...plainUserOpener,
            body: { ...plainUserOpener.body, command: { name: 'compact' } }
          }
        ],
        submissions: []
      })
    ).toBeNull()
  })
})

describe('Phase 4 Pro-audit security & FinOps invariants', () => {
  it('labels Codex/GPT-5 char-estimated tokens as estimated, never measured', () => {
    const est = computeUsageEventCost({
      agent: 'codex',
      model: 'gpt-5.4',
      overrides: [],
      inputTokens: 10_000,
      outputTokens: 2_000,
      tokensEstimated: true
    })
    expect(est.costBasis).toBe('estimated')
    expect(est.costUsd).toBeGreaterThan(0)
  })

  it('reports zero USD and quota savings when 100% of calls ran on frontier tier', () => {
    const store = memLedger()
    const now = Date.now()
    store.recordUsageEvent({
      id: 'f-1',
      botId: 'b1',
      deptId: null,
      sessionId: 's1',
      agent: 'codex',
      model: 'gpt-5.4',
      tier: 'frontier',
      billingKind: 'subscription',
      quotaWeight: 4,
      inputTokens: 100_000,
      outputTokens: 20_000,
      cacheReadTokens: 0,
      costUsd: 0.55,
      costBasis: 'estimated',
      routingSource: 'user',
      createdAt: now
    })
    const summary = store.summarizeUsage({ windowDays: Number.NaN, now })
    expect(summary.windowDays).toBe(7)
    expect(summary.estimatedSavingsUsd).toBe(0)
    expect(summary.estimatedSavingsPercent).toBe(0)
    expect(summary.savedQuotaUnits).toBe(0)
  })

  it('fails closed on closed ledger hard-lock, empty-catalog frontier fallback, and corrupt policy', async () => {
    const store = PelagoModelLedgerStore.open(':memory:')
    store.close()
    expect(store.isClosed).toBe(true)
    expect(await isBotBudgetHardLocked('b1', { dailyHardUsd: 10 }, store)).toBe(true)
    expect(store.summarizeUsage({ windowDays: 7 }).totalCalls).toBe(0)

    const effective = resolveEffectiveModelPolicy({
      company: CORRUPT_MODEL_POLICY_FAIL_CLOSED,
      departmentChain: [],
      bot: { inheritParent: false, routingMode: 'autonomous', maxTier: 'frontier' }
    })
    expect(effective.routingMode).toBe('fixed')
    expect(effective.maxTier).toBe('economy')
    expect(effective.externalMaxTier).toBe('economy')

    expect(() =>
      resolveModelRoute(
        {
          tier: 'economy',
          actsForOwner: true,
          budgetHardLocked: true,
          fallbackAgent: 'claude',
          fallbackModel: 'claude-opus-4-6'
        },
        resolveEffectiveModelPolicy({ company: null, departmentChain: [], bot: null }),
        []
      )
    ).toThrow()

    expect(PelagoModelBudgetSchema.safeParse({ dailySoftUsd: 20, dailyHardUsd: 10 }).success).toBe(
      false
    )
    expect(PelagoModelBudgetSchema.safeParse({ dailyHardUsd: 50, weeklyHardUsd: 30 }).success).toBe(
      false
    )
  })

  it('parses balanced JSON amidst prose braces, redacts JWT/AIza, and keeps deterministic files first', async () => {
    const fakeGoogleKey = 'AIza' + 'SyD12345678901234567890123456789012'
    const prose = `Here is {context} notes: {"goals":["g"],"decisions":[],"modifiedFiles":["h1.ts","h2.ts","h3.ts","h4.ts","h5.ts","h6.ts","h7.ts","h8.ts"],"openTodos":[],"constraints":[],"latestState":"tok ${fakeGoogleKey}"} trailing {ok}`
    const parsed = parseCheckpointSummaryJson(prose)
    expect(parsed).not.toBeNull()
    expect(parsed?.latestState).not.toContain(fakeGoogleKey)

    const ledger = memLedger()
    const res = await resolveSmartHandoffCheckpoint({
      sessionId: 'sess-det',
      epoch: 'root',
      throughSequence: 12,
      isDelta: false,
      truncated: true,
      messageCount: 50,
      excerptText: 'chat',
      modifiedFiles: ['MEMORY.md', 'src/real.ts'],
      runner: async () => ({ modelUsed: 'flash', text: prose }),
      ledger
    })
    expect(res?.summary.modifiedFiles.slice(0, 2)).toEqual(['MEMORY.md', 'src/real.ts'])
  })

  it('enforces final audit classification, fail-closed schema, handle pool & strict policy invariants', async () => {
    expect(classifyModelBuiltin('codex', 'gpt-5.4-mini').tier).toBe('economy')
    expect(classifyModelBuiltin('codex', 'gpt-5.4-nano').tier).toBe('economy')
    expect(classifyModelBuiltin('grok', 'grok-4-fast').tier).toBe('economy')
    expect(classifyModelBuiltin('codex', 'gpt-5.4').tier).toBe('frontier')

    const parsedBot = BotSchema.parse({
      id: 'b-corrupt',
      hostId: 'local',
      name: 'Bot',
      slug: 'bot',
      agent: 'claude',
      folder: 'bot-home',
      folderWorkspaceId: 'ws-1',
      avatar: 'bot',
      paused: false,
      notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
      members: [],
      slack: { appId: 'A1', teamId: 'T1' },
      homeSessionId: 's-1',
      createdAt: 1,
      updatedAt: 1,
      modelPolicy: { routingMode: 'invalid-mode' }
    })
    expect(parsedBot.modelPolicy).toEqual(CORRUPT_MODEL_POLICY_FAIL_CLOSED)

    const economyDefault = computeUsageEventCost({
      agent: 'claude',
      overrides: [],
      inputTokens: 1_000_000,
      outputTokens: 0,
      tierOverride: 'economy'
    })
    expect(economyDefault.tier).toBe('economy')
    expect(economyDefault.quotaWeight).toBe(0.5)
    expect(economyDefault.costUsd).toBeLessThan(1)

    expect(isPelagoRoutingSource('future-source-v2')).toBe(true)
    expect(isPelagoRoutingSource('bad\nctrl')).toBe(false)

    const ocHome = { variable: 'CLAUDE_CONFIG_DIR' as const, path: '/home/a/.claude' }
    const pooledHit = takeMatchingPooledProviderHandle(
      [
        {
          provider: 'opencode',
          accountHome: ocHome,
          handleChain: encodePersistedAgentSessionProviderHandleChain([
            {
              linkId: 'lnk-1',
              origin: 'created',
              handle: { transport: 'acp', agent: 'opencode', nativeId: 'oc-1' },
              mintedAtFence: 1,
              observedAt: 1
            }
          ]),
          lastSyncedAt: { epoch: 'root', sequence: 10 },
          launchDirectory: 'D:\\Repo\\App\\',
          savedAt: 1
        }
      ],
      {
        provider: 'opencode',
        accountHome: ocHome,
        epoch: 'root',
        launchDirectory: 'd:/Repo/App'
      }
    )
    expect(pooledHit?.matched.lastSyncedAt.sequence).toBe(10)

    const fakeAws = ['ASIA', '1234567890ABCDEF'].join('')
    const fakeSlackApp = ['xapp', '1', 'A0123456789', 'abcdef1234567890'].join('-')
    const redacted = redactRescuedTokens(`aws=${fakeAws} slack=${fakeSlackApp}`)
    expect(redacted).not.toContain(fakeAws)
    expect(redacted).not.toContain(fakeSlackApp)

    const tempRoot = mkdtempSync(join(tmpdir(), 'pelago-policy-strict-'))
    try {
      const sharedDir = ztcSharedBotsFolder(tempRoot)
      mkdirSync(sharedDir, { recursive: true })
      writeFileSync(join(sharedDir, MODEL_POLICY_FILENAME), '{corrupt json', 'utf8')
      await expect(readCompanyModelPolicyStrict(tempRoot)).rejects.toThrow()
    } finally {
      rmSync(tempRoot, { recursive: true, force: true })
    }
  })
})
