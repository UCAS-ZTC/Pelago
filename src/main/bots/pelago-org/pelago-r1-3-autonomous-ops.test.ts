// Comprehensive unit tests for Wave 1 R1-3: 3D adaptive memory distillation, desktop scheduled briefings, IM dedup, and blueprint context prefill.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import {
  formatLocalCalendarDateKey,
  formatLocalIsoWeekKey,
  normalizeOperatingDigestSchedule
} from '../../../shared/ztc-bots/pelago-operating-digest-schedule'
import { resolveActiveOrgOperatorBot } from '../../../shared/ztc-bots/pelago-org-tree'
import { DEFAULT_ZTC_SHARED_BOT_DEFAULTS } from '../../../shared/ztc-bots/ztc-shared-defaults-schema'
import { defaultsPatchTouchesPrivilegePolicy } from '../ztc-shared/ztc-shared-defaults-and-skills'
import type * as SharedDefaultsModule from '../ztc-shared/ztc-shared-defaults-and-skills'
import { ImBridgeBriefingScheduler } from '../../im-bridge/im-bridge-briefing-scheduler'
import {
  defaultImBridgeConfigFile,
  defaultImBridgePushSubscriptions,
  type ImBridgeConfigFile
} from '../../../shared/im-bridge/im-bridge-schemas'
import {
  COMBAT_MEMORY_IDLE_THRESHOLD_SECONDS,
  COMBAT_MEMORY_STARTUP_SETTLE_MS,
  EMPTY_CONSOLIDATION_STATE,
  evaluateCombatMemoryAutoEligibility
} from './pelago-combat-memory-schedule'
import {
  evaluateDesktopBriefingDue,
  PelagoDesktopBriefingScheduler,
  readDesktopBriefingState
} from './pelago-desktop-briefing-scheduler'

const mocks = vi.hoisted(() => ({
  sharedDefaults: null as unknown as typeof DEFAULT_ZTC_SHARED_BOT_DEFAULTS,
  completeIrText: vi.fn(),
  setBotResolver: vi.fn(),
  resolveRoute: vi.fn(),
  loadPolicy: vi.fn(),
  evalBudget: vi.fn(),
  buildSystemPrompt: vi.fn(),
  recordSubrunUsage: vi.fn(),
  summarizeUsage: vi.fn(),
  vaultSecrets: [] as string[],
  corpusSnippets: [
    {
      category: 'desktop_owner' as const,
      sourceLabel: 'Founder DM',
      text: 'Always run full typecheck before releasing desktop builds.'
    }
  ]
}))

vi.mock('../ztc-shared/ztc-shared-defaults-and-skills', async (orig) => {
  const actual = await orig<typeof SharedDefaultsModule>()
  return {
    ...actual,
    readZtcSharedDefaults: async () => mocks.sharedDefaults
  }
})
vi.mock('../../model-fabric/model-fabric-runtime-service', () => ({
  getHostModelFabricService: () => ({
    setBotResolver: (...args: unknown[]) => mocks.setBotResolver(...args),
    completeIrText: (...args: unknown[]) => mocks.completeIrText(...args)
  })
}))
vi.mock('../../model-fabric/model-fabric-provider-store', () => ({
  getHostModelFabricProviderStore: () => ({ getProvider: async () => null })
}))
vi.mock('../pelago-model-routing/pelago-model-router-runtime', () => ({
  loadEffectiveModelPolicyForBot: (...args: unknown[]) => mocks.loadPolicy(...args),
  resolveBotModelRouteRuntime: (...args: unknown[]) => mocks.resolveRoute(...args)
}))
vi.mock('../pelago-model-routing/pelago-layered-budget', () => ({
  evaluateLayeredBotBudgetStatus: (...args: unknown[]) => mocks.evalBudget(...args)
}))
vi.mock('../pelago-pipelines/pelago-pipeline-direct-persona', () => ({
  buildPelagoPipelineDirectSystemPrompt: (...args: unknown[]) => mocks.buildSystemPrompt(...args)
}))
vi.mock('../pelago-model-routing/pelago-model-usage-recorder', () => ({
  recordSubrunModelUsageSafe: (...args: unknown[]) => mocks.recordSubrunUsage(...args)
}))
vi.mock('../pelago-model-routing/pelago-model-ledger-store', () => ({
  getHostModelLedgerStore: () => ({
    summarizeUsage: (...args: unknown[]) => mocks.summarizeUsage(...args)
  }),
  getHostModelLedgerRemote: () => ({
    summarizeUsage: async (...args: unknown[]) => mocks.summarizeUsage(...args)
  })
}))
vi.mock('../../pelago-direct/pelago-direct-vault-secrets', () => ({
  collectActiveModelFabricVaultSecrets: async () => mocks.vaultSecrets
}))
vi.mock('./pelago-combat-memory-sources', () => ({
  collectCombatMemoryCorpus: async () => ({
    snippets: mocks.corpusSnippets,
    counts: {
      imOwner: 0,
      desktopOwner: mocks.corpusSnippets.length,
      delegations: 0,
      pipelines: 0,
      warRooms: 0
    },
    departments: [{ deptId: 'dept-eng', name: 'Engineering', headBotId: 'bot-lead' }],
    secrets: []
  })
}))
vi.mock('../ztc-shared/ztc-shared-bot-store', () => ({
  readZtcSharedSnapshot: async () => ({ memory: '' })
}))
vi.mock('./pelago-department-memory', () => ({
  readPelagoDepartmentMemory: async () => ''
}))

import {
  maybeRunAdaptiveCombatMemoryConsolidation,
  resetCombatMemoryAutoThrottle
} from './pelago-combat-memory-consolidator'
import {
  DIGEST_SCHEDULED_REUSE_TTL_MS,
  generatePelagoOperatingDigestOnHost
} from './pelago-operating-digest-service'

function makeRuntime(bots: Bot[]) {
  const createdProposals: Record<string, unknown>[] = []
  const upsertedCards: Record<string, unknown>[] = []
  return {
    createdProposals,
    upsertedCards,
    runtime: {
      bots: { enabled: () => true, list: () => bots },
      requireStore: () => ({ getSettings: () => ({ uiLanguage: 'zh' }) }),
      pelagoOrg: {
        listDepartments: async () => [{ deptId: 'dept-eng', name: 'Engineering', headBotId: 'bot-lead' }],
        listDelegations: async () => [],
        listProposals: async () => [],
        listMemoryProposals: async () => [],
        listOwnerProposals: async () => [],
        createProposal: async (payload: Record<string, unknown>) => {
          const rec = { proposalId: `prop-${createdProposals.length + 1}`, ...payload }
          createdProposals.push(rec)
          return rec
        }
      },
      botCards: {
        list: async () => [],
        get: async () => null,
        upsert: async (card: Record<string, unknown>) => {
          upsertedCards.push(card)
          return card
        }
      },
      pelagoPipelines: {
        listDefinitions: async () => [],
        listRuns: async () => []
      },
      ztcEvents: {
        engine: {
          listEvents: async () => [],
          listRules: async () => []
        }
      }
    }
  }
}

describe('Wave 1 R1-3: Autonomous Desktop Briefings, Adaptive Daytime Memory & Fallback', () => {
  const tmpDirs: string[] = []
  const mkStateFile = (name: string) => {
    const dir = mkdtempSync(join(tmpdir(), 'pelago-r1-3-'))
    tmpDirs.push(dir)
    return join(dir, name)
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.sharedDefaults = {
      ...DEFAULT_ZTC_SHARED_BOT_DEFAULTS,
      operatingDigestMode: 'ai',
      operatingDigestSchedule: { ...DEFAULT_ZTC_SHARED_BOT_DEFAULTS.operatingDigestSchedule },
      combatMemoryAutoEnabled: true,
      combatMemoryDaytimeCatchup: true
    }
    mocks.buildSystemPrompt.mockResolvedValue(['You are Engineering Lead.'])
    mocks.loadPolicy.mockResolvedValue({
      company: null,
      departments: [],
      departmentsUnavailable: false,
      effective: { budget: null }
    })
    mocks.evalBudget.mockReturnValue({ hardLocked: false, reasons: [] })
    mocks.resolveRoute.mockResolvedValue({
      decision: {
        agent: 'pelago-direct',
        providerId: 'ztc-fuse',
        model: 'group/gm',
        tier: 'economy',
        cappedByBudget: false
      }
    })
    mocks.recordSubrunUsage.mockResolvedValue(undefined)
    mocks.summarizeUsage.mockReturnValue({
      totalCalls: 2,
      measuredCostUsd: 0.005,
      estimatedCostUsd: 0,
      totalQuotaUnits: 0,
      failoverCalls: 0,
      byTier: [{ tier: 'economy', calls: 2 }]
    })
  })

  afterEach(() => {
    for (const dir of tmpDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  describe('Pillar 1: 3D Adaptive Combat Memory Scheduler & Chief-Paused Fallback', () => {
    it('triggers daytime catch-up at 10:00 AM when laptop missed overnight window, after startup settle + idle', () => {
      const morning10am = new Date(2026, 11, 22, 10, 0, 0).getTime()
      const yesterday9am = morning10am - 25 * 3_600_000
      const baseState = {
        ...EMPTY_CONSOLIDATION_STATE,
        lastRunAt: yesterday9am,
        lastAutoRunAt: yesterday9am,
        lastAutoDateKey: formatLocalCalendarDateKey(yesterday9am)
      }

      // Too soon after startup -> wait
      const settling = evaluateCombatMemoryAutoEligibility({
        now: morning10am,
        state: baseState,
        autoEnabled: true,
        daytimeCatchup: true,
        processStartedAt: morning10am - 30_000,
        systemIdleSeconds: 200,
        inFlight: false
      })
      expect(settling.due).toBe(false)
      if (!settling.due) {
        expect(settling.reason).toBe('startup_settling')
      }

      // User actively typing -> wait
      const userActive = evaluateCombatMemoryAutoEligibility({
        now: morning10am,
        state: baseState,
        autoEnabled: true,
        daytimeCatchup: true,
        processStartedAt: morning10am - COMBAT_MEMORY_STARTUP_SETTLE_MS - 10_000,
        systemIdleSeconds: 15,
        inFlight: false
      })
      expect(userActive.due).toBe(false)
      if (!userActive.due) {
        expect(userActive.reason).toBe('user_active')
      }

      // Settled + idle >= 120s -> triggers daytime_catchup!
      const due = evaluateCombatMemoryAutoEligibility({
        now: morning10am,
        state: baseState,
        autoEnabled: true,
        daytimeCatchup: true,
        processStartedAt: morning10am - COMBAT_MEMORY_STARTUP_SETTLE_MS - 10_000,
        systemIdleSeconds: COMBAT_MEMORY_IDLE_THRESHOLD_SECONDS + 10,
        inFlight: false
      })
      expect(due).toEqual({
        due: true,
        triggerKind: 'daytime_catchup',
        todayKey: formatLocalCalendarDateKey(morning10am)
      })

      // Same day already ran -> skipped
      const sameDay = evaluateCombatMemoryAutoEligibility({
        now: morning10am + 60_000,
        state: { ...baseState, lastAutoDateKey: formatLocalCalendarDateKey(morning10am) },
        autoEnabled: true,
        daytimeCatchup: true,
        processStartedAt: morning10am - 600_000,
        systemIdleSeconds: 300,
        inFlight: false
      })
      expect(sameDay.due).toBe(false)
      if (!sameDay.due) {
        expect(sameDay.reason).toBe('already_ran_today')
      }
    })

    it('gracefully falls back from paused Chief to active Department Head during daytime catch-up memory distillation', async () => {
      const pausedChief = {
        id: 'bot-chief',
        name: 'Paused Chief',
        agent: 'pelago-direct',
        paused: true,
        org: { role: 'chief', departmentId: null }
      } as unknown as Bot
      const activeLead = {
        id: 'bot-lead',
        name: 'Engineering Lead',
        agent: 'pelago-direct',
        paused: false,
        org: { role: 'lead', departmentId: 'dept-eng' }
      } as unknown as Bot
      const op = resolveActiveOrgOperatorBot([pausedChief, activeLead], [
        { deptId: 'dept-eng', name: 'Engineering', headBotId: 'bot-lead' } as never
      ])
      expect(op.bot?.id).toBe('bot-lead')
      expect(op.roleKind).toBe('department_head')

      mocks.completeIrText.mockResolvedValue({
        text: JSON.stringify({
          candidates: [
            {
              scope: 'company',
              text: 'Run full parallel TypeScript check before packaging desktop releases.',
              reason: 'Founder directive verified in desktop session.',
              evidenceSource: 'Founder DM'
            }
          ]
        }),
        providerId: 'ztc-fuse',
        modelId: 'group/gm',
        usage: { inputTokens: 80, outputTokens: 40 }
      })
      const { runtime, createdProposals } = makeRuntime([pausedChief, activeLead])
      resetCombatMemoryAutoThrottle(runtime as never)
      const stateFilePath = mkStateFile('memory-state.json')
      const morning10am = new Date(2026, 11, 22, 10, 0, 0).getTime()

      const res = await maybeRunAdaptiveCombatMemoryConsolidation(runtime as never, {
        now: morning10am,
        processStartedAt: morning10am - 10 * 60_000,
        systemIdleSeconds: 180,
        stateFilePath
      })
      expect(res.ran).toBe(true)
      expect(res.triggerKind).toBe('daytime_catchup')
      expect(createdProposals).toHaveLength(1)
      expect(createdProposals[0]?.actorBotId).toBe('bot-lead')
    })
  })

  describe('Pillar 2: Desktop Scheduled Briefing Engine, Wake Catch-Up & IM Zero-Duplicate Cost', () => {
    it('evaluates daily + weekly due slots and missed wake catch-up accurately', () => {
      const schedule = normalizeOperatingDigestSchedule({
        dailyEnabled: true,
        dailyTime: '09:00',
        weeklyEnabled: true,
        weeklyDay: 1, // Monday
        weeklyTime: '09:00',
        catchUpMissed: true
      })
      // Tuesday 11:30 AM (missed both Tuesday 09:00 daily AND Monday 09:00 weekly!)
      const tue1130 = new Date(2026, 11, 22, 11, 30, 0).getTime()
      const evalCatchup = evaluateDesktopBriefingDue({
        schedule,
        state: {
          lastDailyDateKey: null,
          lastDailyRunAt: 0,
          lastDailyOutcome: null,
          lastWeeklyIsoKey: null,
          lastWeeklyRunAt: 0,
          lastWeeklyOutcome: null
        },
        now: tue1130
      })
      expect(evalCatchup.dailyDue).toBe(true)
      expect(evalCatchup.weeklyDue).toBe(true)
      expect(evalCatchup.todayKey).toBe('2026-12-22')
      expect(evalCatchup.weekKey).toBe(formatLocalIsoWeekKey(tue1130))

      // With catchUpMissed: false, 11:30 AM is past 5-min window of 09:00 -> NOT due
      const evalStrict = evaluateDesktopBriefingDue({
        schedule: { ...schedule, catchUpMissed: false },
        state: {
          lastDailyDateKey: null,
          lastDailyRunAt: 0,
          lastDailyOutcome: null,
          lastWeeklyIsoKey: null,
          lastWeeklyRunAt: 0,
          lastWeeklyOutcome: null
        },
        now: tue1130
      })
      expect(evalStrict.dailyDue).toBe(false)
      expect(evalStrict.weeklyDue).toBe(false)
    })

    it('runs standalone desktop morning briefing, hands off to IM Bridge with 0 duplicate LLM calls, and supports paused-Chief fallback to active Lead', async () => {
      const pausedChief = {
        id: 'bot-chief',
        name: 'Paused Chief',
        agent: 'pelago-direct',
        paused: true,
        org: { role: 'chief', departmentId: null }
      } as unknown as Bot
      const activeLead = {
        id: 'bot-lead',
        name: 'Engineering Lead',
        agent: 'pelago-direct',
        paused: false,
        org: { role: 'lead', departmentId: 'dept-eng' }
      } as unknown as Bot

      mocks.sharedDefaults = {
        ...DEFAULT_ZTC_SHARED_BOT_DEFAULTS,
        operatingDigestMode: 'ai',
        combatMemoryAutoEnabled: false,
        operatingDigestSchedule: {
          dailyEnabled: true,
          dailyTime: '09:00',
          weeklyEnabled: false,
          weeklyDay: 1,
          weeklyTime: '09:00',
          catchUpMissed: true,
          pinGenerated: true
        }
      }
      mocks.completeIrText.mockResolvedValue({
        text: '### 核心进展\n- 研发线进度正常，无阻塞项。\n### 下一步\n1. 按计划发布。',
        providerId: 'ztc-fuse',
        modelId: 'group/gm',
        usage: { inputTokens: 100, outputTokens: 50 }
      })

      const { runtime, upsertedCards } = makeRuntime([pausedChief, activeLead])
      const now0905 = new Date(2026, 11, 22, 9, 5, 0).getTime()
      const stateFile = mkStateFile('desktop-briefing-state.json')
      const deliveredIm: { channel: string; title: string; text: string }[] = []

      const baseIm = defaultImBridgeConfigFile()
      const imConfig: ImBridgeConfigFile = {
        ...baseIm,
        feishu: {
          ...baseIm.feishu,
          enabled: true,
          appId: 'cli_test',
          briefingTime: '09:00',
          pairedOwner: { dmChatId: 'oc_owner_1', ownerUserId: 'ou_1', pairedAt: 1 },
          pushSubscriptions: { ...defaultImBridgePushSubscriptions(), briefingDigests: true }
        }
      }

      const imScheduler = new ImBridgeBriefingScheduler({
        readConfig: async () => imConfig,
        listBots: () => [pausedChief, activeLead],
        listDelegations: async () => [],
        listPendingProposals: async () => [],
        listRecentEvents: async () => [],
        listEventRules: async () => [],
        collectSecrets: async () => [],
        getLocale: () => 'zh',
        now: () => now0905,
        buildExecutiveBriefing: async ({ period, now }) => {
          const res = await generatePelagoOperatingDigestOnHost(runtime as never, {
            period,
            locale: 'zh',
            upsertCard: true,
            reuseRecentMs: DIGEST_SCHEDULED_REUSE_TTL_MS,
            now
          })
          return { text: res.imMarkdown, secrets: [] }
        },
        deliverBriefing: async (input) => {
          deliveredIm.push({ channel: input.channel, title: input.title, text: input.text })
          return { ok: true }
        }
      })

      const desktopScheduler = new PelagoDesktopBriefingScheduler({
        runtime: () => runtime as never,
        stateFilePath: stateFile,
        now: () => now0905,
        onScheduledDigest: (ev) => imScheduler.deliverSharedScheduledBriefing(ev)
      })

      await desktopScheduler.tick()

      // 1) Desktop generated AI briefing via fallback Engineering Lead (1 LLM call total) and pinned card!
      expect(mocks.completeIrText).toHaveBeenCalledTimes(1)
      expect(upsertedCards).toHaveLength(1)
      expect(upsertedCards[0]?.cardId).toBe('pelago-digest-daily')
      expect(upsertedCards[0]?.pinned).toBe(true)

      // 2) IM Bridge received the shared briefing immediately and marked today delivered!
      expect(deliveredIm).toHaveLength(1)
      expect(deliveredIm[0]?.channel).toBe('feishu')
      expect(deliveredIm[0]?.text).toContain('研发线进度正常')

      // 3) Even if IM Bridge ticks right after, it MUST NOT send twice or call LLM again!
      await imScheduler.tick()
      expect(deliveredIm).toHaveLength(1)
      expect(mocks.completeIrText).toHaveBeenCalledTimes(1)

      // 4) Even if another scheduled consumer requests digest within 20 min, cache reuses with 0 extra LLM calls!
      const reused = await generatePelagoOperatingDigestOnHost(runtime as never, {
        period: 'daily',
        locale: 'zh',
        upsertCard: false,
        reuseRecentMs: DIGEST_SCHEDULED_REUSE_TTL_MS,
        now: now0905 + 5 * 60_000
      })
      expect(reused.modeUsed).toBe('ai')
      expect(mocks.completeIrText).toHaveBeenCalledTimes(1)

      const persisted = await readDesktopBriefingState(stateFile)
      expect(persisted.lastDailyDateKey).toBe('2026-12-22')
      expect(persisted.lastDailyOutcome).toBe('ok')

      desktopScheduler.dispose()
      imScheduler.dispose()
    })
  })

  describe('Pillar 3: Privilege Policy Guards & Schedule Normalization', () => {
    it('guards operatingDigestSchedule and combat memory auto toggles against untrusted bot edits', () => {
      expect(
        defaultsPatchTouchesPrivilegePolicy(DEFAULT_ZTC_SHARED_BOT_DEFAULTS, {
          operatingDigestSchedule: { dailyEnabled: true, dailyTime: '08:30' }
        })
      ).toBe(true)
      expect(
        defaultsPatchTouchesPrivilegePolicy(DEFAULT_ZTC_SHARED_BOT_DEFAULTS, {
          combatMemoryAutoEnabled: false
        })
      ).toBe(true)
      expect(
        defaultsPatchTouchesPrivilegePolicy(DEFAULT_ZTC_SHARED_BOT_DEFAULTS, {
          combatMemoryDaytimeCatchup: false
        })
      ).toBe(true)

      const safe = normalizeOperatingDigestSchedule({
        dailyEnabled: true,
        dailyTime: '99:99',
        weeklyDay: 99
      })
      expect(safe.dailyTime).toBe('09:00')
      expect(safe.weeklyDay).toBe(1)
    })
  })

  describe('Post-Audit Security, Pause-Billing & Concurrency Regressions', () => {
    it('refuses LLM spend when ALL bots are paused in both Combat Memory and Operating Digest AI', async () => {
      const pausedMember = {
        id: 'bot-m1',
        name: 'Paused Member',
        agent: 'pelago-direct',
        paused: true,
        org: { role: 'member', departmentId: null }
      } as unknown as Bot
      const { runtime } = makeRuntime([pausedMember])
      resetCombatMemoryAutoThrottle(runtime as never)
      const stateFilePath = mkStateFile('all-paused-mem.json')
      const morning10am = new Date(2026, 11, 22, 10, 0, 0).getTime()

      await maybeRunAdaptiveCombatMemoryConsolidation(runtime as never, {
        now: morning10am,
        processStartedAt: morning10am - 10 * 60_000,
        systemIdleSeconds: 180,
        stateFilePath
      })
      expect(mocks.completeIrText).not.toHaveBeenCalled()

      const digestRes = await generatePelagoOperatingDigestOnHost(runtime as never, {
        period: 'daily',
        mode: 'ai',
        locale: 'zh',
        now: morning10am
      })
      expect(digestRes.modeUsed).toBe('zero_token')
      expect(digestRes.fallbackReason).toBe('chief_paused')
      expect(mocks.completeIrText).not.toHaveBeenCalled()
    })

    it('does NOT lock out daytime memory catch-up for the whole day after an early no_signals check, and prefers active chief among multiple chiefs', async () => {
      const pausedChief = {
        id: 'bot-chief-1',
        name: 'Paused Chief',
        agent: 'pelago-direct',
        paused: true,
        org: { role: 'chief', departmentId: null }
      } as unknown as Bot
      const activeChief = {
        id: 'bot-chief-2',
        name: 'Active Chief',
        agent: 'pelago-direct',
        paused: false,
        org: { role: 'chief', departmentId: null }
      } as unknown as Bot
      const op = resolveActiveOrgOperatorBot([pausedChief, activeChief], [])
      expect(op.bot?.id).toBe('bot-chief-2')
      expect(op.roleKind).toBe('chief')

      const { runtime, createdProposals } = makeRuntime([activeChief])
      resetCombatMemoryAutoThrottle(runtime as never)
      const stateFilePath = mkStateFile('no-signals-retry.json')
      const morning830 = new Date(2026, 11, 22, 8, 30, 0).getTime()
      const afternoon1300 = new Date(2026, 11, 22, 13, 0, 0).getTime()

      // Morning 8:30 AM: 0 signals -> should record 3h backoff, NOT lock out today's dateKey!
      const savedSnippets = mocks.corpusSnippets
      mocks.corpusSnippets = []
      await maybeRunAdaptiveCombatMemoryConsolidation(runtime as never, {
        now: morning830,
        processStartedAt: morning830 - 10 * 60_000,
        systemIdleSeconds: 180,
        stateFilePath
      })
      expect(mocks.completeIrText).not.toHaveBeenCalled()

      // Afternoon 1:00 PM (>3h later, same day) with real new signals -> MUST succeed!
      mocks.corpusSnippets = savedSnippets
      mocks.completeIrText.mockResolvedValue({
        text: JSON.stringify({
          candidates: [
            {
              scope: 'company',
              text: 'Ship daily briefings with zero-duplicate IM sharing.',
              reason: 'Founder directive.',
              evidenceSource: 'Founder DM'
            }
          ]
        }),
        providerId: 'ztc-fuse',
        modelId: 'group/gm',
        usage: { inputTokens: 60, outputTokens: 30 }
      })
      const afternoonRes = await maybeRunAdaptiveCombatMemoryConsolidation(runtime as never, {
        now: afternoon1300,
        processStartedAt: morning830 - 10 * 60_000,
        systemIdleSeconds: 180,
        stateFilePath
      })
      expect(afternoonRes.ran).toBe(true)
      expect(createdProposals).toHaveLength(1)
    })

    it('prevents duplicate IM push under concurrent 09:00 Desktop + IM ticks, deduplicates weekly IM push, and separates digest cache across midnight', async () => {
      const activeLead = {
        id: 'bot-lead',
        name: 'Engineering Lead',
        agent: 'pelago-direct',
        paused: false,
        org: { role: 'lead', departmentId: 'dept-eng' }
      } as unknown as Bot
      mocks.completeIrText.mockResolvedValue({
        text: '### 核心进展\n- 并发去重与跨午夜缓存核验通过。\n### 下一步\n1. 继续推进。',
        providerId: 'ztc-fuse',
        modelId: 'group/gm',
        usage: { inputTokens: 90, outputTokens: 45 }
      })
      const { runtime } = makeRuntime([activeLead])
      const baseIm = defaultImBridgeConfigFile()
      const imConfig: ImBridgeConfigFile = {
        ...baseIm,
        feishu: {
          ...baseIm.feishu,
          enabled: true,
          appId: 'cli_test',
          briefingTime: '09:00',
          pairedOwner: { dmChatId: 'oc_owner_1', ownerUserId: 'ou_1', pairedAt: 1 },
          pushSubscriptions: { ...defaultImBridgePushSubscriptions(), briefingDigests: true }
        }
      }
      const now0900 = new Date(2026, 11, 22, 9, 0, 10).getTime()
      const delivered: { title: string }[] = []
      const imScheduler = new ImBridgeBriefingScheduler({
        readConfig: async () => imConfig,
        listBots: () => [activeLead],
        listDelegations: async () => [],
        listPendingProposals: async () => [],
        listRecentEvents: async () => [],
        listEventRules: async () => [],
        collectSecrets: async () => [],
        getLocale: () => 'zh',
        now: () => now0900,
        buildExecutiveBriefing: async ({ period, now }) => {
          const res = await generatePelagoOperatingDigestOnHost(runtime as never, {
            period,
            locale: 'zh',
            upsertCard: true,
            reuseRecentMs: DIGEST_SCHEDULED_REUSE_TTL_MS,
            now
          })
          return { text: res.imMarkdown, secrets: [] }
        },
        deliverBriefing: async (input) => {
          await new Promise((r) => setTimeout(r, 15))
          delivered.push({ title: input.title })
          return { ok: true }
        }
      })

      // Fire IM own 09:00 tick AND Desktop shared handoff concurrently -> MUST deliver exactly ONCE!
      await Promise.all([
        imScheduler.tick(),
        imScheduler.deliverSharedScheduledBriefing({
          period: 'daily',
          dateKey: '2026-12-22',
          weekKey: '2026-W52',
          locale: 'zh',
          imMarkdown: '### 核心进展\n- 并发去重测试。'
        })
      ])
      expect(delivered).toHaveLength(1)

      // Weekly handoff fired twice for same ISO week -> MUST deliver weekly exactly ONCE!
      await imScheduler.deliverSharedScheduledBriefing({
        period: 'weekly',
        dateKey: '2026-12-22',
        weekKey: '2026-W52',
        locale: 'zh',
        imMarkdown: '### 周报复盘'
      })
      await imScheduler.deliverSharedScheduledBriefing({
        period: 'weekly',
        dateKey: '2026-12-22',
        weekKey: '2026-W52',
        locale: 'zh',
        imMarkdown: '### 周报复盘'
      })
      expect(delivered).toHaveLength(2)

      // Midnight cache boundary: 23:55 synthesis MUST NOT be reused at 00:05 next calendar day!
      // Use a fresh calendar pair (Dec 24 -> Dec 25) so the earlier Dec 22 09:00 same-day cache doesn't mask call #1.
      mocks.completeIrText.mockClear()
      const dec24Late = new Date(2026, 11, 24, 23, 55, 0).getTime()
      const dec25Early = new Date(2026, 11, 25, 0, 5, 0).getTime()
      await generatePelagoOperatingDigestOnHost(runtime as never, {
        period: 'daily',
        locale: 'zh',
        upsertCard: false,
        reuseRecentMs: DIGEST_SCHEDULED_REUSE_TTL_MS,
        now: dec24Late
      })
      await generatePelagoOperatingDigestOnHost(runtime as never, {
        period: 'daily',
        locale: 'zh',
        upsertCard: false,
        reuseRecentMs: DIGEST_SCHEDULED_REUSE_TTL_MS,
        now: dec25Early
      })
      expect(mocks.completeIrText).toHaveBeenCalledTimes(2)
      imScheduler.dispose()
    })
  })
})
