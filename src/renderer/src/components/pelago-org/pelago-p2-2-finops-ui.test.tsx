// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'
import {
  formatTransparentFinopsHeadline,
  type FinopsTranslateFn
} from './pelago-finops-display'
import { PelagoModelRoutingTracePanel } from './PelagoModelRoutingTracePanel'

const fallbackT: FinopsTranslateFn = (_key, fallback, params) =>
  params
    ? fallback.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(params[k] ?? ''))
    : fallback

function baseSummary(overrides: Partial<PelagoModelFinopsSummary> = {}): PelagoModelFinopsSummary {
  return {
    windowDays: 7,
    generatedAt: 1_800_000_000_000,
    totalCalls: 4,
    totalInputTokens: 5_000,
    totalOutputTokens: 2_000,
    totalCacheReadTokens: 0,
    measuredCostUsd: 0,
    estimatedCostUsd: 0,
    measuredCalls: 0,
    estimatedCalls: 0,
    unmeteredCalls: 0,
    localFreeCalls: 0,
    escalationCalls: 0,
    totalQuotaUnits: 0,
    frontierBaselineUsd: 0,
    estimatedSavingsUsd: 0,
    estimatedSavingsPercent: 0,
    frontierBaselineQuotaUnits: 0,
    savedQuotaUnits: 0,
    failoverCalls: 0,
    byTier: [],
    byAgent: [],
    byBot: [],
    budgetAlerts: [],
    ...overrides
  }
}

afterEach(() => {
  cleanup()
})

describe('P2-2 transparent FinOps headline & routing trace panel', () => {
  it('never merges measured and estimated USD into an unlabeled headline total', () => {
    const headline = formatTransparentFinopsHeadline(
      baseSummary({
        measuredCostUsd: 0.25,
        estimatedCostUsd: 0.4,
        measuredCalls: 2,
        estimatedCalls: 1,
        unmeteredCalls: 3,
        escalationCalls: 1
      }),
      fallbackT
    )
    // Primary MUST show Measured API ($0.25) only — NEVER $0.65!
    expect(headline.primaryValue).toBe('$0.25')
    expect(headline.primaryKind).toBe('measured')
    expect(headline.secondaryBadges.some((b) => b.kind === 'estimated' && b.text.includes('$0.40'))).toBe(true)
    expect(headline.secondaryBadges.some((b) => b.kind === 'unmetered' && b.text.includes('3'))).toBe(true)
    expect(headline.secondaryBadges.some((b) => b.kind === 'escalated' && b.text.includes('1'))).toBe(true)
    expect(headline.compactLine).not.toContain('$0.65')
  })

  it('shows unmetered subscription calls distinctly with plain wording instead of misleading $0.00 API', () => {
    const headline = formatTransparentFinopsHeadline(
      baseSummary({
        totalCalls: 5,
        unmeteredCalls: 5,
        totalQuotaUnits: 5
      }),
      fallbackT
    )
    expect(headline.primaryKind).toBe('unmetered')
    expect(headline.primaryValue).toBe('5 subscription calls')
    expect(headline.primaryBasisLabel).toBe('Included in subscription · no extra fee')

    const estOnly = formatTransparentFinopsHeadline(
      baseSummary({ totalCalls: 2, estimatedCostUsd: 0.86, estimatedCalls: 2 }),
      fallbackT
    )
    expect(estOnly.primaryValue).toBe('~$0.86')
    expect(estOnly.primaryBasisLabel).toBe('Estimated')
    expect(estOnly.primaryBasisLabel).not.toContain('API')
  })

  it('uses plain actual/estimated/subscription wording across en, zh, and zh-Hant catalogs', () => {
    const readBasis = (file: string) =>
      (JSON.parse(readFileSync(resolve(process.cwd(), file), 'utf8')) as {
        pelago: { finops: { basis: Record<string, string> } }
      }).pelago.finops.basis
    const en = readBasis('src/shared/i18n/pelago-en.json')
    const zh = readBasis('src/shared/i18n/pelago-zh.json')
    const zhHant = readBasis('src/shared/i18n/pelago-zh-Hant.json')

    expect(en.measured).toBe('Actual spend')
    expect(en.estimatedApi).toBe('Estimated')
    expect(en.unmeteredCount).not.toContain('unmetered')
    expect(zh.measured).toBe('实际花费')
    expect(zh.estimatedApi).toBe('大约')
    expect(zh.estimatedTitle).toContain('大约')
    expect(zh.measured).not.toContain('API')
    expect(zh.estimatedApi).not.toContain('API')
    expect(zhHant.measured).toBe('實際花費')
    expect(zhHant.estimatedApi).toBe('大約')
  })

  it('renders 4-way cost basis strip, per-taskKind routing distribution, and escalation trace rows', () => {
    const data = baseSummary({
      totalCalls: 5,
      measuredCostUsd: 0.12,
      estimatedCostUsd: 0.05,
      measuredCalls: 2,
      estimatedCalls: 1,
      unmeteredCalls: 1,
      localFreeCalls: 1,
      escalationCalls: 1,
      byTaskKind: [
        {
          taskKind: 'report_upward',
          calls: 2,
          tierCalls: { economy: 2 },
          measuredCostUsd: 0.02,
          estimatedCostUsd: 0,
          unmeteredCalls: 0
        },
        {
          taskKind: 'delegation_code',
          calls: 2,
          tierCalls: { balanced: 1, frontier: 1 },
          measuredCostUsd: 0.1,
          estimatedCostUsd: 0.05,
          unmeteredCalls: 0
        }
      ],
      recentRoutes: [
        {
          id: 'route-101',
          createdAt: 1_800_000_000_000,
          botId: 'bot-eng',
          agent: 'pelago-direct',
          model: 'group/gm',
          tier: 'frontier',
          routingSource: 'escalation',
          taskKind: 'delegation_code',
          routingReason: 'auto-escalate balanced -> frontier',
          escalatedFromTier: 'balanced',
          usageScope: 'company',
          costBasis: 'measured',
          costUsd: 0.1,
          tokenSource: 'gateway'
        },
        {
          id: 'route-102',
          createdAt: 1_800_000_000_000,
          botId: '__engineering__',
          agent: 'claude',
          model: 'claude-sonnet-4-6',
          tier: 'balanced',
          routingSource: 'user',
          taskKind: null,
          routingReason: null,
          escalatedFromTier: null,
          usageScope: 'engineering',
          costBasis: 'unmetered',
          costUsd: 0,
          tokenSource: 'cli_context'
        }
      ]
    })

    const { container } = render(
      <PelagoModelRoutingTracePanel
        data={data}
        botNameById={new Map([['bot-eng', 'Lead Engineer']])}
      />
    )
    expect(container.querySelector('[data-pelago-finops-basis="measured"]')?.textContent).toContain('$0.12')
    expect(container.querySelector('[data-pelago-finops-basis="estimated"]')?.textContent).toContain('~$0.05')
    expect(container.querySelector('[data-pelago-finops-basis="unmetered"]')?.textContent).toContain('1 calls')
    expect(container.querySelector('[data-pelago-finops-basis="free"]')?.textContent).toContain('$0.00')
    expect(screen.getAllByText('Upward Report').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Coding Delegation').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByText('Balanced → Frontier')).toBeTruthy()
    expect(screen.getByText('Lead Engineer')).toBeTruthy()
    expect(screen.getByText('Engineering Mode')).toBeTruthy()
  })
})
