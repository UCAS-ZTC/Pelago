// Invariant tests for Pelago Phase 3 customizable model registry, 3-layer policy, routing, and subrun limits.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  inferLocalTaskHint,
  recommendModelPolicyFromCatalog,
  resolveEffectiveModelPolicy
} from '../../../shared/ztc-bots/pelago-model-policy-resolution'
import {
  formatModelRegistryKey,
  matchModelGlob,
  resolveModelClassification
} from '../../../shared/ztc-bots/pelago-model-registry-defaults'
import {
  isValidModelOverridePattern,
  sanitizeModelNote,
  type PelagoModelCatalogEntry,
  type PelagoModelClassificationOverride
} from '../../../shared/ztc-bots/pelago-model-registry-schema'
import { markTrackedModelSubrunSession } from './pelago-model-usage-recorder'
import {
  CORRUPT_POLICY_FAIL_CLOSED,
  deleteModelCatalogOverride,
  importModelCatalogOverrides,
  MODEL_OVERRIDES_FILENAME,
  MODEL_POLICY_FILENAME,
  readCompanyModelPolicy,
  readModelCatalogOverrides,
  resetModelCatalogOverrides,
  upsertModelCatalogOverride
} from './pelago-model-registry-store'
import { resolveEffectiveRecordModelFabric } from '../../model-fabric/model-fabric-usage-costing'
import {
  checkAndRecordAutoSwitch,
  modelRouteProviderScope,
  resetAutoSwitchCounterForTest,
  resolveModelRoute
} from './pelago-model-router'
import {
  acquireModelRunSlot,
  getModelRunDepth,
  PELAGO_MAX_CONCURRENT_MODEL_RUNS,
  PELAGO_MAX_MODEL_RUN_DEPTH
} from './pelago-model-subrun'

function entry(
  partial: Partial<PelagoModelCatalogEntry> &
    Pick<PelagoModelCatalogEntry, 'agent' | 'modelId' | 'tier'>
): PelagoModelCatalogEntry {
  return {
    key: `${partial.agent}::${partial.modelId}`,
    displayName: partial.modelId,
    specialties: [],
    billingKind: 'subscription',
    quotaWeight: 1,
    pricingSource: 'estimated',
    source: 'default',
    isNewDiscovery: false,
    isCustomOnly: false,
    defaultTier: partial.tier,
    defaultSpecialties: [],
    defaultBillingKind: 'subscription',
    defaultQuotaWeight: 1,
    botToolsOff: false,
    installed: true,
    health: 'healthy',
    ...partial
  }
}

const tempDirs: string[] = []
afterEach(async () => {
  resetAutoSwitchCounterForTest()
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    await rm(dir, { recursive: true, force: true })
  }
})

describe('pelago model registry classification & non-ReDoS glob', () => {
  it('matches globs iteratively without catastrophic backtracking', () => {
    const evil = `${'a*'.repeat(30)}b`
    const target = 'a'.repeat(120)
    const start = Date.now()
    expect(matchModelGlob(evil, target)).toBe(false)
    expect(Date.now() - start).toBeLessThan(100)

    expect(matchModelGlob('opencode::ollama/*', 'opencode::ollama/qwen3:32b')).toBe(true)
    expect(matchModelGlob('opencode::ollama/*', 'claude::ollama/qwen3:32b')).toBe(false)
    expect(matchModelGlob('*::*flash*', 'antigravity::gemini-2.5-flash')).toBe(true)
    expect(matchModelGlob('codex::o?-mini', 'codex::o4-mini')).toBe(true)
  })

  it('validates patterns & sanitizes notes safely', () => {
    expect(isValidModelOverridePattern('opencode::ollama/*', 'glob')).toBe(true)
    expect(isValidModelOverridePattern('opencode::ollama/*', 'exact')).toBe(false)
    expect(isValidModelOverridePattern('*::*flash*', 'glob')).toBe(true)
    expect(isValidModelOverridePattern('*::gpt-5', 'exact')).toBe(false)
    expect(isValidModelOverridePattern('unknown::foo', 'exact')).toBe(false)
    expect(sanitizeModelNote('hello\n\x00world')).toBe('hello  world')
    expect(sanitizeModelNote('   ')).toBeUndefined()
  })

  it('enforces precedence: exact > most-specific glob > builtin exact > heuristic > default newDiscovery', () => {
    const overrides: PelagoModelClassificationOverride[] = [
      { pattern: '*::*qwen*', matchKind: 'glob', tier: 'balanced', updatedAt: 1 },
      {
        pattern: 'opencode::ollama/qwen*',
        matchKind: 'glob',
        tier: 'economy',
        billingKind: 'local',
        quotaWeight: 0,
        updatedAt: 2
      },
      {
        pattern: 'opencode::ollama/qwen3:72b',
        matchKind: 'exact',
        tier: 'frontier',
        note: 'local flagship',
        updatedAt: 3
      }
    ]
    const exact = resolveModelClassification('opencode', 'ollama/qwen3:72b', overrides)
    expect(exact.tier).toBe('frontier')
    expect(exact.source).toBe('user')
    expect(exact.note).toBe('local flagship')

    const specificGlob = resolveModelClassification('opencode', 'ollama/qwen3:8b', overrides)
    expect(specificGlob.tier).toBe('economy')
    expect(specificGlob.billingKind).toBe('local')
    expect(specificGlob.source).toBe('pattern')
    expect(specificGlob.matchedPattern).toBe('opencode::ollama/qwen*')

    // Regression checks for Gemini ("mini" substring!), o3 ("pro3" substring!), o3-mini, o4-mini, minimax & flash-think
    expect(resolveModelClassification('antigravity', 'gemini-2.5-pro', []).tier).toBe('balanced')
    expect(resolveModelClassification('antigravity', 'gemini-ultra', []).tier).toBe('frontier')
    expect(resolveModelClassification('antigravity', 'gemini-2.5-pro-deep-think', []).tier).toBe(
      'frontier'
    )
    expect(resolveModelClassification('antigravity', 'gemini-2.5-flash', []).tier).toBe('economy')
    expect(resolveModelClassification('antigravity', 'gemini-2.5-flash-thinking', []).tier).toBe(
      'balanced'
    )
    expect(resolveModelClassification('opencode', 'acme/pro3-base', []).isNewDiscovery).toBe(true)
    expect(resolveModelClassification('codex', 'o3', []).tier).toBe('frontier')
    expect(resolveModelClassification('codex', 'o3-mini', []).tier).toBe('balanced')
    expect(resolveModelClassification('codex', 'o4-mini', []).tier).toBe('balanced')
    expect(resolveModelClassification('opencode', 'minimax-m1', []).tier).toBe('balanced')
    expect(resolveModelClassification('codex', 'gpt-5-codex-mini', []).tier).toBe('economy')
    expect(resolveModelClassification('codex', 'gpt-5.4', []).tier).toBe('frontier')
    expect(resolveModelClassification('claude', 'claude-opus-4-6', []).tier).toBe('frontier')

    const unknown = resolveModelClassification('opencode', 'acme/mystery-99', [])
    expect(unknown.tier).toBe('balanced')
    expect(unknown.isNewDiscovery).toBe(true)
  })
})

describe('pelago 3-layer policy inheritance & model router', () => {
  const catalog: PelagoModelCatalogEntry[] = [
    entry({
      agent: 'antigravity',
      modelId: 'gemini-2.5-flash',
      tier: 'economy',
      specialties: ['speed', 'vision']
    }),
    entry({
      agent: 'claude',
      modelId: 'claude-sonnet-4-6',
      tier: 'balanced',
      specialties: ['coding', 'writing']
    }),
    entry({
      agent: 'claude',
      modelId: 'claude-opus-4-6',
      tier: 'frontier',
      specialties: ['coding', 'reasoning', 'debugging']
    }),
    entry({ agent: 'codex', modelId: 'gpt-5.4', tier: 'frontier', specialties: ['coding'] }),
    entry({ agent: 'cline', modelId: 'cline-fast', tier: 'economy', botToolsOff: true }),
    entry({ agent: 'opencode', modelId: 'banned-exp', tier: 'excluded' })
  ]

  it('intersects allowedAgents and clamps maxTier/externalMaxTier downward across layers', () => {
    const effective = resolveEffectiveModelPolicy({
      company: {
        allowedAgents: ['claude', 'codex', 'antigravity'],
        maxTier: 'frontier',
        externalMaxTier: 'balanced'
      },
      departmentChain: [{ allowedAgents: ['claude', 'antigravity'], maxTier: 'balanced' }],
      bot: {
        // Attempt to widen upward MUST be clamped down by parent layers
        allowedAgents: ['claude', 'codex'],
        maxTier: 'frontier',
        externalMaxTier: 'frontier'
      }
    })
    expect(effective.allowedAgents).toEqual(['claude'])
    expect(effective.maxTier).toBe('balanced')
    expect(effective.externalMaxTier).toBe('balanced')
  })

  it('honors explicit company externalMaxTier=frontier while still clamping downward across child layers and maxTier', () => {
    const frontierRoot = resolveEffectiveModelPolicy({
      company: { maxTier: 'frontier', externalMaxTier: 'frontier' }
    })
    expect(frontierRoot.externalMaxTier).toBe('frontier')

    const clampedByCompanyMax = resolveEffectiveModelPolicy({
      company: { maxTier: 'economy', externalMaxTier: 'frontier' }
    })
    expect(clampedByCompanyMax.externalMaxTier).toBe('economy')

    const defaultWhenUnset = resolveEffectiveModelPolicy({ company: {} })
    expect(defaultWhenUnset.externalMaxTier).toBe('balanced')

    const tightenedByDept = resolveEffectiveModelPolicy({
      company: { maxTier: 'frontier', externalMaxTier: 'frontier' },
      departmentChain: [{ externalMaxTier: 'balanced' }],
      bot: { externalMaxTier: 'frontier' }
    })
    expect(tightenedByDept.externalMaxTier).toBe('balanced')
  })

  it('caps external non-owner turns at externalMaxTier and locks budgetHardLocked to economy', () => {
    const policy = resolveEffectiveModelPolicy({
      company: { maxTier: 'frontier', externalMaxTier: 'balanced' }
    })
    const external = resolveModelRoute(
      {
        tier: 'frontier',
        actsForOwner: false,
        fallbackAgent: 'claude',
        fallbackModel: 'claude-sonnet-4-6'
      },
      policy,
      catalog
    )
    expect(external.tier).toBe('balanced')
    expect(external.cappedByExternal).toBe(true)
    expect(external.model).toBe('claude-sonnet-4-6')

    const budgeted = resolveModelRoute(
      { tier: 'frontier', actsForOwner: true, budgetHardLocked: true, fallbackAgent: 'claude' },
      policy,
      catalog
    )
    expect(budgeted.tier).toBe('economy')
    expect(budgeted.cappedByBudget).toBe(true)
    expect(budgeted.model).toBe('gemini-2.5-flash')
  })

  it('excludes botToolsOff models when requiresTools is true and falls back safely on hallucinated/excluded IDs', () => {
    const policy = resolveEffectiveModelPolicy({ company: {} })
    const noToolsOff = resolveModelRoute(
      {
        agent: 'cline',
        model: 'cline-fast',
        requiresTools: true,
        actsForOwner: true,
        fallbackAgent: 'claude'
      },
      policy,
      catalog
    )
    expect(noToolsOff.agent).not.toBe('cline')
    expect(noToolsOff.fallbackUsed).toBe(true)

    const excluded = resolveModelRoute(
      { agent: 'opencode', model: 'banned-exp', actsForOwner: true, fallbackAgent: 'claude' },
      policy,
      catalog
    )
    expect(excluded.model).not.toBe('banned-exp')
    expect(excluded.fallbackUsed).toBe(true)

    const hallucinated = resolveModelRoute(
      {
        agent: 'claude',
        model: 'claude-nonexistent-99',
        tier: 'frontier',
        actsForOwner: true,
        fallbackAgent: 'claude'
      },
      policy,
      catalog
    )
    expect(hallucinated.fallbackUsed).toBe(true)
    expect(hallucinated.tier).toBe('frontier')

    // Disjoint allowedAgents: [] MUST fail closed (never treated as unrestricted!)
    const disjoint = resolveEffectiveModelPolicy({
      company: { allowedAgents: ['claude'] },
      bot: { allowedAgents: ['codex'] }
    })
    expect(disjoint.allowedAgents).toEqual([])
    expect(() =>
      resolveModelRoute(
        { tier: 'balanced', actsForOwner: true, fallbackAgent: 'claude' },
        disjoint,
        catalog
      )
    ).toThrow(/No authorized, healthy model/)

    // Specialty chain must NOT upgrade `--tier economy --specialty coding` to frontier
    const specPolicy = resolveEffectiveModelPolicy({
      company: {
        specialtyChains: { coding: [{ agent: 'claude', model: 'claude-opus-4-6' }] }
      }
    })
    const econCode = resolveModelRoute(
      { tier: 'economy', specialty: 'coding', actsForOwner: true, fallbackAgent: 'claude' },
      specPolicy,
      catalog
    )
    expect(econCode.tier).toBe('economy')
  })

  it('recommends cross-provider fallback chains and detects L2 local hints', () => {
    const rec = recommendModelPolicyFromCatalog(catalog)
    expect(rec.tierChains?.frontier?.length).toBeGreaterThanOrEqual(2)
    expect(rec.tierChains?.frontier?.[0].agent).not.toBe(rec.tierChains?.frontier?.[1].agent)

    expect(inferLocalTaskHint({ text: '/tier economy summarize this' })?.tier).toBe('economy')
    expect(inferLocalTaskHint({ text: 'look at screenshot', hasImages: true })?.specialty).toBe(
      'vision'
    )
    expect(
      inferLocalTaskHint({
        text: 'TypeError: cannot read properties of undefined\n```ts\nconst x = 1\n```'
      })?.specialty
    ).toBe('debugging')
  })

  it('routes PelagoModelRef.providerId across chains, same-harness failover, HTTP-direct no-tools & tracked subruns', () => {
    expect(formatModelRegistryKey('claude', 'deepseek-chat', 'deepseek')).toBe(
      'claude@deepseek::deepseek-chat'
    )
    expect(isValidModelOverridePattern('claude@deepseek::deepseek-chat', 'exact')).toBe(true)
    expect(isValidModelOverridePattern('claude@pelago-group::pool-a', 'exact')).toBe(true)
    expect(isValidModelOverridePattern('claude@bad id::m', 'exact')).toBe(false)

    const byokBalanced: PelagoModelCatalogEntry = {
      key: 'claude@deepseek::deepseek-chat',
      agent: 'claude',
      providerId: 'deepseek',
      modelId: 'deepseek-chat',
      displayName: 'DeepSeek Chat',
      tier: 'balanced',
      specialties: ['coding', 'tool_use'],
      billingKind: 'api',
      quotaWeight: 1,
      pricingSource: 'user',
      source: 'default',
      isNewDiscovery: false,
      isCustomOnly: false,
      defaultTier: 'balanced',
      defaultSpecialties: ['coding'],
      defaultBillingKind: 'api',
      defaultQuotaWeight: 1,
      botToolsOff: false,
      installed: true,
      health: 'healthy'
    }
    const zeroCliByok: PelagoModelCatalogEntry = {
      ...byokBalanced,
      key: 'codex@groq::llama-3',
      agent: 'codex',
      providerId: 'groq',
      modelId: 'llama-3',
      tier: 'economy',
      installed: false
    }
    const mixed = [...catalog, byokBalanced, zeroCliByok]
    const pol = resolveEffectiveModelPolicy({
      company: {
        tierChains: {
          balanced: [{ agent: 'claude', providerId: 'deepseek', model: 'deepseek-chat' }]
        }
      }
    })
    const fromChain = resolveModelRoute(
      { tier: 'balanced', actsForOwner: true, fallbackAgent: 'claude' },
      pol,
      mixed
    )
    expect(fromChain.agent).toBe('claude')
    expect(fromChain.providerId).toBe('deepseek')
    expect(fromChain.model).toBe('deepseek-chat')

    // Same-harness failover excludes `native:claude` while keeping `mf:deepseek` eligible.
    const sameHarnessFailover = resolveModelRoute(
      {
        tier: 'balanced',
        actsForOwner: true,
        fallbackAgent: 'claude',
        excludeProviders: new Set([modelRouteProviderScope('claude')])
      },
      resolveEffectiveModelPolicy({}),
      [...catalog.filter((e) => e.agent === 'claude'), byokBalanced]
    )
    expect(sameHarnessFailover.agent).toBe('claude')
    expect(sameHarnessFailover.providerId).toBe('deepseek')

    // `--no-tools` HTTP fast path allows healthy BYOK entries even when CLI `installed` is false.
    const noTools = resolveModelRoute(
      {
        tier: 'economy',
        providerId: 'groq',
        model: 'llama-3',
        requiresTools: false,
        actsForOwner: true,
        fallbackAgent: 'claude'
      },
      resolveEffectiveModelPolicy({}),
      [zeroCliByok]
    )
    expect(noTools.providerId).toBe('groq')
    expect(noTools.model).toBe('llama-3')

    // `recommendModelPolicyFromCatalog` preserves `providerId` and treats BYOK as a distinct provider scope.
    const rec = recommendModelPolicyFromCatalog([
      ...catalog.filter((e) => e.agent === 'claude' && e.tier === 'balanced'),
      byokBalanced
    ])
    expect(rec.tierChains?.balanced?.some((r) => r.providerId === 'deepseek')).toBe(true)

    // Tracked subrun allows explicit `record.modelFabric` while still blocking inherited `bot.modelFabric`.
    const subId = 'subrun-explicit-test'
    markTrackedModelSubrunSession(subId)
    const botStub = {
      id: 'b1',
      agent: 'claude' as const,
      modelFabric: { providerId: 'inherited-p', modelId: 'm-inh' }
    } as Parameters<typeof resolveEffectiveRecordModelFabric>[0]
    expect(
      resolveEffectiveRecordModelFabric(botStub, { sessionId: subId, provider: 'claude' })
    ).toBeNull()
    expect(
      resolveEffectiveRecordModelFabric(botStub, {
        sessionId: subId,
        provider: 'claude',
        modelFabric: { providerId: 'deepseek', modelId: 'deepseek-chat' }
      })?.selection
    ).toEqual({ providerId: 'deepseek', modelId: 'deepseek-chat' })

    // Partial user override preserves BYOK `api` billingKind (never flips to `subscription`) & scoped `@` glob wins.
    const partialResolved = resolveModelClassification(
      'claude',
      'deepseek-chat',
      [
        { pattern: 'claude::deepseek-chat', matchKind: 'exact', tier: 'frontier', updatedAt: 1 },
        {
          pattern: '*@deepseek::deepseek-*',
          matchKind: 'glob',
          tier: 'economy',
          note: 'cheap',
          updatedAt: 2
        }
      ],
      'deepseek',
      { tier: 'balanced', billingKind: 'api' }
    )
    expect(partialResolved.tier).toBe('economy')
    expect(partialResolved.billingKind).toBe('api')
    expect(partialResolved.note).toBe('cheap')

    // `allowHttpDirect: false` blocks uninstalled BYOK entries for CLI-backed callers even when `requiresTools: false`.
    expect(() =>
      resolveModelRoute(
        {
          tier: 'economy',
          requiresTools: false,
          allowHttpDirect: false,
          actsForOwner: true,
          fallbackAgent: 'claude'
        },
        resolveEffectiveModelPolicy({}),
        [zeroCliByok]
      )
    ).toThrow()

    // `compatibleAgents` rebinds a BYOK entry when `allowedAgents` excludes its primary harness.
    const rebound = resolveModelRoute(
      { tier: 'balanced', actsForOwner: true, fallbackAgent: 'codex' },
      resolveEffectiveModelPolicy({ company: { allowedAgents: ['codex'] } }),
      [{ ...byokBalanced, compatibleAgents: ['claude', 'codex'] }]
    )
    expect(rebound.agent).toBe('codex')
    expect(rebound.providerId).toBe('deepseek')
  })
})

describe('pelago anti-thrash throttle, subrun concurrency/depth, and override store', () => {
  it('allows at most 2 autonomous switches per 10-minute sliding window', () => {
    expect(checkAndRecordAutoSwitch('s-1', 0).allowed).toBe(true)
    expect(checkAndRecordAutoSwitch('s-1', 1000).allowed).toBe(true)
    const third = checkAndRecordAutoSwitch('s-1', 2000)
    expect(third.allowed).toBe(false)
    expect(checkAndRecordAutoSwitch('s-1', 10 * 60 * 1000 + 5).allowed).toBe(true)
  })

  it('enforces maxDepth=2 and maxConcurrentModelRuns=3', () => {
    expect(PELAGO_MAX_MODEL_RUN_DEPTH).toBe(2)
    expect(PELAGO_MAX_CONCURRENT_MODEL_RUNS).toBe(3)
    const d1 = acquireModelRunSlot('bot-depth', 'child-1', 'root-0')
    expect(d1.depth).toBe(1)
    const d2 = acquireModelRunSlot('bot-depth', 'child-2', 'child-1')
    expect(d2.depth).toBe(2)
    expect(getModelRunDepth('child-2')).toBe(2)
    expect(() => acquireModelRunSlot('bot-depth', 'child-3', 'child-2')).toThrow(/maxDepth=2/)
    d2.release()
    d1.release()

    const r1 = acquireModelRunSlot('bot-a', 'run-1')
    const r2 = acquireModelRunSlot('bot-a', 'run-2')
    const r3 = acquireModelRunSlot('bot-a', 'run-3')
    expect(() => acquireModelRunSlot('bot-a', 'run-4')).toThrow(/limit reached/)
    r1.release()
    const r4 = acquireModelRunSlot('bot-a', 'run-4')
    expect(r4.depth).toBe(1)
    r2.release()
    r3.release()
    r4.release()
  })

  it('round-trips upsert, merge/replace import, delete, and reset atomically', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pelago-model-store-'))
    tempDirs.push(dir)
    await upsertModelCatalogOverride(
      {
        pattern: 'opencode::ollama/*',
        matchKind: 'glob',
        tier: 'economy',
        billingKind: 'local',
        quotaWeight: 0,
        note: 'local free'
      },
      dir
    )
    const afterUpsert = await readModelCatalogOverrides(dir)
    expect(afterUpsert).toHaveLength(1)
    expect(afterUpsert[0].note).toBe('local free')

    await importModelCatalogOverrides(
      {
        mode: 'merge',
        overrides: [
          {
            pattern: 'claude::claude-opus-4-6',
            matchKind: 'exact',
            tier: 'frontier',
            updatedAt: 10
          }
        ]
      },
      dir
    )
    expect(await readModelCatalogOverrides(dir)).toHaveLength(2)

    await deleteModelCatalogOverride('opencode::ollama/*', dir)
    expect((await readModelCatalogOverrides(dir)).map((o) => o.pattern)).toEqual([
      'claude::claude-opus-4-6'
    ])

    await resetModelCatalogOverrides(dir)
    expect(await readModelCatalogOverrides(dir)).toEqual([])

    // Corrupt overrides fail closed (never silently wiped to []); corrupt policy falls back to economy/fixed.
    const sharedDir = join(dir, '_shared')
    await writeFile(join(sharedDir, MODEL_OVERRIDES_FILENAME), '{not-valid-json', 'utf8')
    await expect(readModelCatalogOverrides(dir)).rejects.toThrow()
    await expect(
      upsertModelCatalogOverride(
        { pattern: 'claude::claude-opus-4-6', matchKind: 'exact', tier: 'frontier' },
        dir
      )
    ).rejects.toThrow()
    await writeFile(join(sharedDir, MODEL_POLICY_FILENAME), '{"routingMode": "bogus"}', 'utf8')
    expect(await readCompanyModelPolicy(dir)).toEqual(CORRUPT_POLICY_FAIL_CLOSED)
  })
})
