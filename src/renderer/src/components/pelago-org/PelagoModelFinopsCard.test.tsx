// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PelagoModelFinopsSummary } from '../../../../shared/ztc-bots/pelago-model-finops-types'

const mocks = vi.hoisted(() => ({
  fetchSummary: vi.fn(),
  fetchPolicy: vi.fn(),
  fetchOrgState: vi.fn(),
  clearLedger: vi.fn()
}))

vi.mock('@/components/settings/bots/ztc-shared/pelago-model-registry-client', () => ({
  fetchPelagoModelFinopsSummary: (...args: unknown[]) => mocks.fetchSummary(...args),
  fetchPelagoModelPolicy: (...args: unknown[]) => mocks.fetchPolicy(...args),
  clearPelagoModelFinopsLedger: (...args: unknown[]) => mocks.clearLedger(...args)
}))
vi.mock('./pelago-org-client', () => ({
  fetchPelagoOrgState: (...args: unknown[]) => mocks.fetchOrgState(...args)
}))
vi.mock('./PelagoModelFinopsCharts', () => ({
  PelagoModelFinopsBody: () => <div data-testid="finops-body" />
}))
vi.mock('./PelagoFinopsRoiCard', () => ({
  PelagoFinopsRoiCard: () => <div data-testid="finops-roi" />
}))

import { PelagoModelFinopsCard } from './PelagoModelFinopsCard'

function makeSummary(): PelagoModelFinopsSummary {
  return {
    windowDays: 7,
    generatedAt: 1000,
    totalCalls: 4,
    totalInputTokens: 1000,
    totalOutputTokens: 500,
    totalCacheReadTokens: 0,
    measuredCostUsd: 0.2,
    estimatedCostUsd: 0,
    frontierBaselineUsd: 0.5,
    estimatedSavingsUsd: 0.3,
    estimatedSavingsPercent: 60,
    totalQuotaUnits: 4,
    frontierBaselineQuotaUnits: 12,
    savedQuotaUnits: 8,
    failoverCalls: 0,
    byTier: [],
    byAgent: [],
    byBot: [],
    budgetAlerts: []
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.fetchSummary.mockResolvedValue(makeSummary())
  mocks.fetchPolicy.mockResolvedValue({ policy: null })
  mocks.fetchOrgState.mockResolvedValue({ departments: [] })
})

afterEach(() => {
  cleanup()
})

describe('PelagoModelFinopsCard (Bug #15 double-fetch guard)', () => {
  it('does not re-fetch on unstable target/prop references and avoids double-fetch when onMutated bumps refreshSeq', async () => {
    const botNames = new Map<string, string>()

    function HostHarness() {
      const [refreshSeq, setRefreshSeq] = useState(0)
      const [renderTick, setRenderTick] = useState(0)
      return (
        <div>
          <button type="button" onClick={() => setRenderTick((n) => n + 1)}>
            Rerender-{renderTick}
          </button>
          <PelagoModelFinopsCard
            target={{ kind: 'local' }}
            botNameById={botNames}
            companyPolicy={null}
            departments={[]}
            refreshSeq={refreshSeq}
            onMutated={() => setRefreshSeq((n) => n + 1)}
          />
        </div>
      )
    }

    render(<HostHarness />)
    await waitFor(() => {
      expect(screen.getByTestId('finops-body')).toBeTruthy()
    })
    expect(mocks.fetchSummary).toHaveBeenCalledTimes(1)

    // Unrelated parent re-render passing fresh `{ kind: 'local' }` and `[]` refs MUST NOT re-fetch.
    fireEvent.click(screen.getByRole('button', { name: /Rerender-0/i }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Rerender-1/i })).toBeTruthy()
    })
    expect(mocks.fetchSummary).toHaveBeenCalledTimes(1)

    // Clicking Refresh when onMutated increments refreshSeq MUST issue only ONE RPC fetch (not two).
    let resolvePending!: (value: PelagoModelFinopsSummary) => void
    mocks.fetchSummary.mockImplementationOnce(
      () =>
        new Promise<PelagoModelFinopsSummary>((resolve) => {
          resolvePending = resolve
        })
    )
    fireEvent.click(screen.getByRole('button', { name: /Refresh FinOps summary/i }))
    await waitFor(() => {
      expect(mocks.fetchSummary).toHaveBeenCalledTimes(2)
    })
    resolvePending(makeSummary())
    await waitFor(() => {
      expect(
        (screen.getByRole('button', { name: /Refresh FinOps summary/i }) as HTMLButtonElement)
          .disabled
      ).toBe(false)
    })
    expect(mocks.fetchSummary).toHaveBeenCalledTimes(2)
  })
})
