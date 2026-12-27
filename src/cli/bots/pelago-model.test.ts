// Unit tests for Issue 5g-2 CLI `pelago bot model catalog` tier pool health & frontier advisory output.
import { describe, expect, it } from 'vitest'
import type { PelagoModelCatalogEntry } from '../../shared/ztc-bots/pelago-model-registry-schema'
import {
  buildFrontierTierHealthAdvisory,
  summarizePelagoTierHealth
} from '../../shared/ztc-bots/pelago-model-tier-health'
import { formatCatalogRows } from './pelago-model'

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

describe('pelago bot model catalog CLI formatting (Issue 5g-2)', () => {
  it('prints tierHealthSummary and frontier empty advisory when frontier pool is empty for a frontier-ceiling bot', () => {
    const entries = [
      makeEntry({ key: 'codex::bal', modelId: 'bal', tier: 'balanced', health: 'healthy' })
    ]
    const tierHealthSummary = summarizePelagoTierHealth(entries)
    const tierHealthAdvisory = buildFrontierTierHealthAdvisory(tierHealthSummary, 'frontier')
    const rendered = formatCatalogRows({
      entries,
      tierHealthSummary,
      tierHealthAdvisory,
      botName: 'Chief of Staff',
      tierCeiling: 'frontier',
      actsForOwner: true
    })

    expect(rendered).toContain('Tier pool health: economy=0/0->balanced, balanced=1/1, frontier=0/0->balanced')
    expect(rendered).toContain('Advisory: Frontier tier currently has 0 healthy models')
    expect(rendered).toContain('Model Routing Center')
  })

  it('omits frontier advisory when frontier pool has a healthy model or ceiling is balanced', () => {
    const balancedOnly = [
      makeEntry({ key: 'codex::bal', modelId: 'bal', tier: 'balanced', health: 'healthy' })
    ]
    const balancedRendered = formatCatalogRows({
      entries: balancedOnly,
      botName: 'Ops Bot',
      tierCeiling: 'balanced',
      actsForOwner: true
    })
    expect(balancedRendered).toContain('Tier pool health:')
    expect(balancedRendered).not.toContain('Advisory:')

    const withFrontier = [
      ...balancedOnly,
      makeEntry({ key: 'claude::opus', agent: 'claude', modelId: 'opus', tier: 'frontier', health: 'healthy' })
    ]
    const frontierRendered = formatCatalogRows({
      entries: withFrontier,
      botName: 'Chief of Staff',
      tierCeiling: 'frontier',
      actsForOwner: true
    })
    expect(frontierRendered).toContain('frontier=1/1')
    expect(frontierRendered).not.toContain('Advisory:')
  })
})
