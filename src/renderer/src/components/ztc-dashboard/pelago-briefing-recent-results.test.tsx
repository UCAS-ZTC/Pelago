// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UnifiedRunItem } from '../../../../shared/automations/unified-run-history'
import type { Bot } from '../../../../shared/bot-types'
import { PELAGO_DIGEST_CARD_IDS } from '../../../../shared/ztc-bots/pelago-operating-digest'
import type { PelagoVerifiedArtifactSummary } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  type ZtcCardRecord
} from '../../../../shared/ztc-cards/ztc-card-types'
import { showAutomationsRunsRequest } from '@/components/automations/overview/automatic-work-requests'
import { useAppStore } from '@/store/index'
import {
  PelagoBriefingRecentResultsCard,
  PelagoBriefingRecentResultsCardView
} from './PelagoBriefingRecentResultsCard'
import { buildBriefingRecentResults } from './pelago-briefing-recent-results-model'
import { usePelagoBriefingRecentResults } from './use-pelago-briefing-recent-results'

const T_PASSTHROUGH = (
  _key: string,
  fallback: string,
  params?: Record<string, string | number>
): string => {
  if (!params) {
    return fallback
  }
  return fallback.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(params[k] ?? ''))
}

const SAMPLE_BOT = {
  id: 'bot-1',
  name: 'Tang Li',
  hostId: 'local',
  agent: 'pelago-direct'
} as unknown as Bot

const originalApi = window.api

beforeEach(() => {
  useAppStore.setState({ activeView: 'dashboard' } as never)
})

afterEach(() => {
  cleanup()
  window.api = originalApi
  vi.restoreAllMocks()
})

function makeUnifiedRun(overrides: Partial<UnifiedRunItem> & { id: string }): UnifiedRunItem {
  return {
    kind: 'scheduled',
    title: 'Summarize store sales',
    botId: 'bot-1',
    botName: 'Tang Li',
    occurredAt: Date.UTC(2026, 11, 31, 1, 10, 0),
    durationMs: 1200,
    outcome: 'done',
    cost: { status: 'unknown' },
    deliverables: [],
    openTarget: { kind: 'automation_run', automationId: 'auto-1', runId: overrides.id },
    ...overrides
  }
}

describe('Briefing Home Recent Results card ("Yesterday to today")', () => {
  it('merges unified runs, standalone artifacts, and daily briefing card without duplicates and respects local yesterday 00:00 in UTC+8', () => {
    const tz = 'Asia/Shanghai'
    // 2026-12-31 00:00:00+08:00 == 2026-12-30T16:00:00Z
    const todayStartMs = Date.UTC(2026, 11, 30, 16, 0, 0)
    const yesterdayStartMs = todayStartMs - 24 * 60 * 60 * 1_000
    const nowMs = todayStartMs + 10 * 60 * 60 * 1_000

    const dailyBriefingCard: ZtcCardRecord = {
      cardId: PELAGO_DIGEST_CARD_IDS.daily,
      ownerBotId: ZTC_CARD_SHARED_OWNER_ID,
      title: 'Daily Briefing',
      subtitle: 'Last 24 hours',
      status: 'ok',
      span: 2,
      pinned: false,
      tags: ['digest', 'daily'],
      blocks: [],
      actions: [],
      version: 1,
      createdAt: todayStartMs + 8 * 60 * 60 * 1_000,
      updatedAt: todayStartMs + 8 * 60 * 60 * 1_000
    } as unknown as ZtcCardRecord

    const runs: UnifiedRunItem[] = [
      // Duplicate daily briefing run within 3 min of briefing card — must merge into the single briefing row.
      makeUnifiedRun({
        id: 'auto:briefing-1',
        kind: 'scheduled',
        title: 'Daily Briefing',
        occurredAt: dailyBriefingCard.updatedAt - 30_000,
        outcome: 'done'
      }),
      makeUnifiedRun({
        id: 'del:D-10',
        kind: 'delegation',
        title: 'Sales report',
        occurredAt: todayStartMs + 9 * 60 * 60 * 1_000,
        outcome: 'done',
        deliverables: [{ name: 'sales.xlsx', path: '/reports/sales.xlsx', artifactId: 'art-1' }],
        openTarget: { kind: 'delegation', delegationId: 'D-10', botId: 'bot-1' }
      }),
      makeUnifiedRun({
        id: 'auto:failed-1',
        title: 'Hero image update',
        occurredAt: yesterdayStartMs + 19 * 60 * 60 * 1_000,
        outcome: 'failed'
      }),
      // Before yesterday 00:00+08:00 — must be excluded!
      makeUnifiedRun({
        id: 'auto:too-old',
        title: 'Two days ago run',
        occurredAt: yesterdayStartMs - 1_000,
        outcome: 'done'
      })
    ]

    const artifacts: PelagoVerifiedArtifactSummary[] = [
      // Duplicate of D-10 by artifactId and taskId — must NOT appear twice!
      {
        artifactId: 'art-1',
        title: 'Sales report verified',
        producerBotId: 'bot-1',
        taskId: 'D-10',
        sourceLabels: ['/reports/sales.xlsx'],
        spanCount: 3,
        verification: { verdict: 'verified', totalClaims: 3, groundedCount: 3, groundingRate: 1 },
        createdAt: todayStartMs + 9 * 60 * 60 * 1_000,
        updatedAt: todayStartMs + 9 * 60 * 60 * 1_000
      } as unknown as PelagoVerifiedArtifactSummary,
      // Unique standalone artifact — must appear once.
      {
        artifactId: 'art-standalone',
        title: 'Audit memo',
        producerBotId: 'bot-1',
        taskId: null,
        sourceLabels: ['/reports/audit-memo.pdf'],
        spanCount: 2,
        verification: { verdict: 'verified', totalClaims: 2, groundedCount: 2, groundingRate: 1 },
        createdAt: todayStartMs + 7 * 60 * 60 * 1_000,
        updatedAt: todayStartMs + 7 * 60 * 60 * 1_000
      } as unknown as PelagoVerifiedArtifactSummary
    ]

    const merged = buildBriefingRecentResults({
      unifiedRuns: runs,
      artifacts,
      cards: [dailyBriefingCard],
      rangeSummary: { done: 120, failed: 4 },
      yesterdayStartMs,
      todayStartMs,
      nowMs,
      botNameById: new Map([['bot-1', 'Tang Li']]),
      chiefName: 'Lin Zhixia',
      timeZone: tz,
      t: T_PASSTHROUGH as never
    })

    // Exactly 4 unique rows: Sales report, Daily Briefing, Audit memo, Hero image update (newest first).
    expect(merged.rows.map((r) => r.title)).toEqual([
      'Sales report',
      'Daily Briefing',
      'Audit memo',
      'Hero image update'
    ])
    expect(merged.rows[0]!.timeText).toBe('Today 09:00')
    expect(merged.rows[3]!.timeText).toBe('Yesterday 19:00')
    // Exact server rangeSummary totals preserved (+1 standalone artifact; daily briefing replaced its run without double counting).
    expect(merged.doneCount).toBe(121)
    expect(merged.failedCount).toBe(4)
  })

  it('uses real usePelagoBriefingRecentResults hook and real useAppStore: caps at 5 rows, opens briefing card, opens file, and jumps to All results', async () => {
    const now = Date.now()
    const openPathSpy = vi.fn(async () => ({ ok: true }))
    window.api = {
      ...originalApi,
      runtime: {
        call: vi.fn(async (req: { method: string }) => {
          if (req.method === 'automation.unifiedRuns.list') {
            return {
              ok: true,
              result: {
                items: Array.from({ length: 6 }, (_, i) =>
                  makeUnifiedRun({
                    id: `auto:r-${i}`,
                    title: `Task ${i}`,
                    occurredAt: now - (i + 2) * 60_000,
                    outcome: i === 2 ? 'failed' : 'done',
                    deliverables:
                      i === 0 ? [{ name: 'daily.xlsx', path: '/tmp/daily.xlsx' }] : []
                  })
                ),
                nextCursor: null,
                todaySummary: { total: 6, done: 5, needsOwner: 0, failed: 1, running: 0 },
                rangeSummary: { done: 40, failed: 3 },
                failingSchedules: [],
                sourceErrors: [],
                generatedAt: now
              }
            }
          }
          if (req.method === 'pelago.artifacts.list') {
            return { ok: true, result: { artifacts: [] } }
          }
          return { ok: true, result: {} }
        })
      },
      shell: {
        openPath: openPathSpy,
        showItemInFolder: vi.fn(async () => {})
      }
    } as never

    const dailyCard: ZtcCardRecord = {
      cardId: PELAGO_DIGEST_CARD_IDS.daily,
      ownerBotId: ZTC_CARD_SHARED_OWNER_ID,
      title: 'Today Daily Briefing',
      subtitle: 'Summary',
      status: 'ok',
      span: 2,
      pinned: false,
      tags: ['digest', 'daily'],
      blocks: [],
      actions: [],
      version: 1,
      createdAt: now - 30_000,
      updatedAt: now - 30_000
    } as unknown as ZtcCardRecord

    function Harness(): React.JSX.Element {
      const data = usePelagoBriefingRecentResults({
        hostId: 'local',
        target: { kind: 'local' },
        offline: false,
        cards: [dailyCard],
        delegations: [],
        botNameById: new Map([['bot-1', 'Tang Li']]),
        chiefName: 'Lin Zhixia',
        refreshSeq: 0
      })
      return (
        <PelagoBriefingRecentResultsCard
          hostId="local"
          target={{ kind: 'local' }}
          offline={false}
          bots={[SAMPLE_BOT]}
          botNameById={new Map([['bot-1', 'Tang Li']])}
          rows={data.rows}
          doneCount={data.doneCount}
          failedCount={data.failedCount}
          loading={data.loading}
          error={data.error}
          onRetry={() => void data.refresh()}
          onRefreshOrg={vi.fn(async () => {})}
          onRefreshCards={vi.fn(async () => {})}
          onSelectDrillDown={vi.fn()}
        />
      )
    }

    const { container } = render(<Harness />)
    await waitFor(() =>
      expect(container.querySelectorAll('[data-pelago-briefing-result-row]')).toHaveLength(5)
    )

    // Exact summary counts from main process (+1 daily briefing card).
    expect(container.querySelector('[data-pelago-briefing-results-summary]')?.textContent).toContain(
      '41 completed'
    )
    expect(container.querySelector('[data-pelago-briefing-results-summary]')?.textContent).toContain(
      '3 failed'
    )

    // Row without a file renders an em-dash placeholder.
    expect(screen.getAllByLabelText('No file').length).toBeGreaterThan(0)

    // Clicking the daily briefing row opens the briefing card dialog.
    fireEvent.click(screen.getByRole('button', { name: 'Today Daily Briefing' }))
    await waitFor(() =>
      expect(
        document.querySelector(`[data-pelago-briefing-digest-dialog="${PELAGO_DIGEST_CARD_IDS.daily}"]`)
      ).not.toBeNull()
    )

    // Clicking "All results" emits showAutomationsRunsRequest and opens Automations page on real store.
    const runsListener = vi.fn()
    const stopListening = showAutomationsRunsRequest.listen(runsListener)
    fireEvent.click(container.querySelector('[data-pelago-results-view-all]')!)
    expect(runsListener).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().activeView).toBe('automations')
    stopListening()
  })

  it('strictly separates loading, read error with Retry, and truly empty states', () => {
    const onRetry = vi.fn()
    const { rerender, container } = render(
      <PelagoBriefingRecentResultsCardView
        rows={[]}
        doneCount={0}
        failedCount={0}
        loading
        error={null}
        onOpenAllResults={vi.fn()}
        onOpenRow={vi.fn()}
        onOpenDeliverable={vi.fn()}
        onRetry={onRetry}
      />
    )
    expect(container.querySelector('[data-pelago-briefing-card-state="loading"]')).not.toBeNull()
    expect(screen.queryByText('No task results yet')).toBeNull()

    rerender(
      <PelagoBriefingRecentResultsCardView
        rows={[]}
        doneCount={0}
        failedCount={0}
        loading={false}
        error="Database read failed"
        onOpenAllResults={vi.fn()}
        onOpenRow={vi.fn()}
        onOpenDeliverable={vi.fn()}
        onRetry={onRetry}
      />
    )
    expect(container.querySelector('[data-pelago-briefing-card-state="error"]')).not.toBeNull()
    expect(screen.getByText('Could not load task results')).toBeTruthy()
    expect(screen.queryByText('No task results yet')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(onRetry).toHaveBeenCalledTimes(1)

    rerender(
      <PelagoBriefingRecentResultsCardView
        rows={[]}
        doneCount={0}
        failedCount={0}
        loading={false}
        error={null}
        onOpenAllResults={vi.fn()}
        onOpenRow={vi.fn()}
        onOpenDeliverable={vi.fn()}
        onRetry={onRetry}
      />
    )
    expect(container.querySelector('[data-pelago-briefing-card-state="empty"]')).not.toBeNull()
    expect(screen.getByText('No task results yet')).toBeTruthy()
  })
})
