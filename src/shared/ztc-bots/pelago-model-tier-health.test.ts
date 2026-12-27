// Unit tests for Issue 5g-2: Model Tier Pool Health Summary & Empty-Frontier Advisory.
import { describe, expect, it } from 'vitest'
import type { PelagoModelCatalogEntry } from './pelago-model-registry-schema'
import {
  buildFrontierTierHealthAdvisory,
  summarizePelagoTierHealth
} from './pelago-model-tier-health'

function makeEntry(overrides: Partial<PelagoModelCatalogEntry>): PelagoModelCatalogEntry {
  return {
    key: 'codex::gpt-5.4',
    agent: 'codex',
    modelId: 'gpt-5.4',
    displayName: 'GPT-5.4',
    tier: 'balanced',
    specialties: ['coding'],
    billingKind: 'subscription',
    quotaWeight: 1,
    pricingSource: 'estimated',
    source: 'default',
    isNewDiscovery: false,
    isCustomOnly: false,
    defaultTier: 'balanced',
    defaultSpecialties: ['coding'],
    defaultBillingKind: 'subscription',
    defaultQuotaWeight: 1,
    botToolsOff: false,
    installed: true,
    health: 'healthy',
    ...overrides
  }
}

describe('pelago-model-tier-health (Issue 5g-2)', () => {
  it('summarizes healthy vs total counts per tier and computes fallbackTarget when a pool is empty', () => {
    const entries: PelagoModelCatalogEntry[] = [
      makeEntry({ key: 'codex::mini', modelId: 'mini', tier: 'economy', health: 'healthy' }),
      makeEntry({ key: 'codex::bal-1', modelId: 'bal-1', tier: 'balanced', health: 'healthy' }),
      makeEntry({ key: 'claude::bal-2', agent: 'claude', modelId: 'bal-2', tier: 'balanced', health: 'rate_limited' }),
      makeEntry({ key: 'claude::opus', agent: 'claude', modelId: 'opus', tier: 'frontier', health: 'unauthenticated' }),
      makeEntry({ key: 'codex::excl', modelId: 'excl', tier: 'excluded', health: 'healthy' })
    ]

    const summary = summarizePelagoTierHealth(entries)
    expect(summary.economy).toEqual({ tier: 'economy', healthyCount: 1, totalCount: 1, fallbackTarget: null })
    expect(summary.balanced).toEqual({ tier: 'balanced', healthyCount: 1, totalCount: 2, fallbackTarget: null })
    expect(summary.frontier).toEqual({ tier: 'frontier', healthyCount: 0, totalCount: 1, fallbackTarget: 'balanced' })
  })

  it('emits an explicit honest advisory when frontier ceiling has 0 healthy models, and suppresses it otherwise', () => {
    const emptyFrontier = summarizePelagoTierHealth([
      makeEntry({ key: 'codex::bal', modelId: 'bal', tier: 'balanced', health: 'healthy' })
    ])

    const chiefAdvisory = buildFrontierTierHealthAdvisory(emptyFrontier, 'frontier')
    expect(chiefAdvisory).not.toBeNull()
    expect(chiefAdvisory?.code).toBe('frontier_pool_empty')
    expect(chiefAdvisory?.fallbackTarget).toBe('balanced')
    expect(chiefAdvisory?.messageZh).toBe(
      '当前「前沿档」暂无可用健康模型，高难任务将自动降级至平衡档；可在模型路由中心为前沿档配置模型。'
    )

    // Bot capped at balanced does not need a frontier advisory.
    expect(buildFrontierTierHealthAdvisory(emptyFrontier, 'balanced')).toBeNull()
    expect(buildFrontierTierHealthAdvisory(emptyFrontier, 'economy')).toBeNull()

    // Healthy frontier suppresses advisory.
    const healthyFrontier = summarizePelagoTierHealth([
      makeEntry({ key: 'claude::opus', agent: 'claude', modelId: 'opus', tier: 'frontier', health: 'healthy' })
    ])
    expect(buildFrontierTierHealthAdvisory(healthyFrontier, 'frontier')).toBeNull()

    // Economy-only healthy pool accurately reports fallback to Economy (never Balanced).
    const economyOnly = summarizePelagoTierHealth([
      makeEntry({ key: 'codex::mini', modelId: 'mini', tier: 'economy', health: 'healthy' })
    ])
    const econAdvisory = buildFrontierTierHealthAdvisory(economyOnly, 'frontier')
    expect(econAdvisory?.fallbackTarget).toBe('economy')
    expect(econAdvisory?.message).toContain('Economy')
    expect(econAdvisory?.messageZh).toContain('经济档')
    expect(econAdvisory?.messageZh).not.toContain('平衡档')

    // Zero healthy models across ALL tiers accurately reports no healthy fallback (never Balanced).
    const noneHealthy = summarizePelagoTierHealth([
      makeEntry({ key: 'claude::opus', agent: 'claude', modelId: 'opus', tier: 'frontier', health: 'rate_limited' })
    ])
    const noneAdvisory = buildFrontierTierHealthAdvisory(noneHealthy, 'frontier')
    expect(noneAdvisory?.fallbackTarget).toBeNull()
    expect(noneAdvisory?.message).toContain('no healthy fallback tier is available')
    expect(noneAdvisory?.message).not.toContain('Balanced')
    expect(noneAdvisory?.messageZh).toContain('无可用健康模型可降级')
    expect(noneAdvisory?.messageZh).not.toContain('平衡档')
  })
})
