// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'

const mocks = vi.hoisted(() => ({
  summary: null as PelagoModelFinopsSummary | null
}))

vi.mock('@/components/settings/bots/ztc-shared/pelago-model-registry-client', () => ({
  fetchPelagoModelFinopsSummary: vi.fn(async () => mocks.summary)
}))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => []
}))
vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => ({
      closeSettingsPage: vi.fn(),
      openZtcDashboardPage: vi.fn()
    })
  }
}))

import { PelagoStatsFinopsSection } from './PelagoStatsFinopsSection'

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('[P2-44] PelagoStatsFinopsSection cacheReadTokens display', () => {
  it('includes cacheReadTokens in total tokens KPI and per-model breakdown with cache hit hint', async () => {
    mocks.summary = {
      windowDays: 7,
      generatedAt: 1_800_000_000_000,
      totalCalls: 4,
      totalInputTokens: 100_000,
      totalOutputTokens: 20_000,
      totalCacheReadTokens: 880_000,
      measuredCostUsd: 0.45,
      estimatedCostUsd: 0,
      totalQuotaUnits: 4,
      frontierBaselineUsd: 2,
      estimatedSavingsUsd: 1.55,
      estimatedSavingsPercent: 78,
      frontierBaselineQuotaUnits: 20,
      savedQuotaUnits: 16,
      failoverCalls: 0,
      byTier: [],
      byAgent: [],
      byModel: [
        {
          model: 'anthropic/claude-sonnet-4',
          agent: 'pelago-direct',
          calls: 4,
          inputTokens: 100_000,
          outputTokens: 20_000,
          cacheReadTokens: 880_000,
          measuredCostUsd: 0.45,
          estimatedCostUsd: 0,
          quotaUnits: 4
        } as PelagoModelFinopsSummary['byModel'] extends (infer R)[] | undefined ? R : never
      ],
      byBot: [],
      budgetAlerts: []
    }

    render(<PelagoStatsFinopsSection target={{ kind: 'local' }} />)

    await waitFor(() => {
      // Total tokens = 100k + 20k + 880k = 1.0M
      expect(screen.getByText('1.0M')).toBeTruthy()
    })
    expect(screen.getAllByText(/880\.0k cache/i)).toHaveLength(2)
    expect(screen.getByText(/1\.0M \(880\.0k cache\)/i)).toBeTruthy()
    // [P2 A-10] StatCard prevents mid-number wrapping with whitespace-nowrap tabular-nums
    const kpiValue = screen.getByText('1.0M')
    expect(kpiValue.className).toContain('whitespace-nowrap')
    expect(kpiValue.className).toContain('tabular-nums')
    expect(kpiValue.className).not.toContain('break-words')
  })
})
