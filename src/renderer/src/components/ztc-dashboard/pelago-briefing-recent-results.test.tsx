// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  BriefingRecentStandaloneArtifact,
  UnifiedRunItem
} from '../../../../shared/automations/unified-run-history'
import type { Bot } from '../../../../shared/bot-types'
import { PELAGO_DIGEST_CARD_IDS } from '../../../../shared/ztc-bots/pelago-operating-digest'
import type { PelagoVerifiedArtifactSummary } from '../../../../shared/ztc-bots/pelago-verified-artifact-contract'
import {
  ZTC_CARD_SHARED_OWNER_ID,
  type ZtcCardRecord
} from '../../../../shared/ztc-cards/ztc-card-types'
import { showAutomationsRunsRequest } from '@/components/automations/overview/automatic-work-requests'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { useAppStore } from '@/store/index'
import {
  PelagoBriefingRecentResultsCard,
  PelagoBriefingRecentResultsCardView
} from './PelagoBriefingRecentResultsCard'
import { buildBriefingRecentResults } from './pelago-briefing-recent-results-model'
import { isUnsupportedBriefingRpcMethodError } from './pelago-briefing-rpc-errors'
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
  vi.useRealTimers()
  window.api = originalApi
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'visible'
  })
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
  it('merges completion-time runs, turn-grouped standalone artifacts, and daily briefing card with honest exact counts', () => {
    const tz = 'Asia/Shanghai'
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
      makeUnifiedRun({
        id: 'auto:too-old',
        title: 'Two days ago run',
        occurredAt: yesterdayStartMs - 1_000,
        outcome: 'done'
      })
    ]

    const standaloneArtifacts: BriefingRecentStandaloneArtifact[] = [
      {
        id: 'artifact:art-turn-1',
        artifactId: 'art-turn-1',
        title: 'Audit package',
        producerBotId: 'bot-1',
        botName: 'Tang Li',
        occurredAt: todayStartMs + 7 * 60 * 60 * 1_000,
        primaryFileName: 'audit-memo.pdf',
        primaryFilePath: '/reports/audit-memo.pdf',
        fileCount: 3,
        verdict: 'verified'
      }
    ]

    const merged = buildBriefingRecentResults({
      unifiedRuns: runs,
      standaloneArtifacts,
      serverCounts: { doneCount: 121, failedCount: 4, countsExact: true },
      cards: [dailyBriefingCard],
      yesterdayStartMs,
      todayStartMs,
      nowMs,
      botNameById: new Map([['bot-1', 'Tang Li']]),
      chiefName: 'Lin Zhixia',
      timeZone: tz,
      t: T_PASSTHROUGH as never
    })

    expect(merged.rows.map((r) => r.title)).toEqual([
      'Sales report',
      'Daily Briefing',
      'Audit package',
      'Hero image update'
    ])
    expect(merged.rows[0]!.timeText).toBe('Today 09:00')
    expect(merged.rows[2]!.deliverable?.fileCount).toBe(3)
    expect(merged.rows[3]!.timeText).toBe('Yesterday 19:00')
    expect(merged.countsExact).toBe(true)
    expect(merged.doneCount).toBe(121)
    expect(merged.failedCount).toBe(4)

    // Fallback older-host path: same-turn artifacts collapse into 1 row, and >25 runs + fallback artifacts marks countsExact=false!
    const fallbackArtifacts: PelagoVerifiedArtifactSummary[] = [
      {
        artifactId: 'art-s1',
        title: 'Chat output A',
        producerKind: 'bot_cli',
        producerBotId: 'bot-1',
        sessionId: 'sess-chat-1',
        taskId: null,
        sourceLabels: ['/reports/a.xlsx'],
        spanCount: 1,
        verification: { verdict: 'verified' },
        createdAt: todayStartMs + 7 * 60 * 60 * 1_000,
        updatedAt: todayStartMs + 7 * 60 * 60 * 1_000
      } as unknown as PelagoVerifiedArtifactSummary,
      {
        artifactId: 'art-s2',
        title: 'Chat output B',
        producerKind: 'bot_cli',
        producerBotId: 'bot-1',
        sessionId: 'sess-chat-1',
        taskId: null,
        sourceLabels: ['/reports/b.pdf'],
        spanCount: 1,
        verification: { verdict: 'verified' },
        createdAt: todayStartMs + 7 * 60 * 60 * 1_000 + 20_000,
        updatedAt: todayStartMs + 7 * 60 * 60 * 1_000 + 20_000
      } as unknown as PelagoVerifiedArtifactSummary
    ]
    const legacyUncertain = buildBriefingRecentResults({
      unifiedRuns: runs,
      artifacts: fallbackArtifacts,
      cards: [],
      rangeSummary: { done: 120, failed: 4 },
      yesterdayStartMs,
      todayStartMs,
      nowMs,
      botNameById: new Map([['bot-1', 'Tang Li']]),
      timeZone: tz,
      t: T_PASSTHROUGH as never
    })
    const groupedRow = legacyUncertain.rows.find((r) => r.source === 'artifact')
    expect(groupedRow?.deliverable?.fileCount).toBe(2)
    expect(legacyUncertain.countsExact).toBe(false)
  })

  it('uses briefingRecent RPC, shows multi-file label, caps at 5 rows, opens briefing card, and jumps to All results', async () => {
    const now = Date.now()
    window.api = {
      ...originalApi,
      runtime: {
        call: vi.fn(async (req: { method: string }) => {
          if (req.method === 'automation.unifiedRuns.briefingRecent') {
            return {
              ok: true,
              result: {
                items: Array.from({ length: 5 }, (_, i) =>
                  makeUnifiedRun({
                    id: `auto:r-${i}`,
                    title: `Task ${i}`,
                    occurredAt: now - (i + 3) * 60_000,
                    outcome: i === 2 ? 'failed' : 'done',
                    deliverables:
                      i === 0 ? [{ name: 'daily.xlsx', path: '/tmp/daily.xlsx' }] : []
                  })
                ),
                standaloneArtifacts: [
                  {
                    id: 'artifact:multi-1',
                    artifactId: 'multi-1',
                    title: 'Weekly bundle',
                    producerBotId: 'bot-1',
                    botName: 'Tang Li',
                    occurredAt: now - 2 * 60_000,
                    primaryFileName: 'report.xlsx',
                    primaryFilePath: '/tmp/report.xlsx',
                    fileCount: 3,
                    verdict: 'verified'
                  }
                ],
                doneCount: 40,
                failedCount: 3,
                countsExact: true,
                failingSchedules: [],
                sourceErrors: [],
                generatedAt: now
              }
            }
          }
          return { ok: true, result: {} }
        })
      },
      shell: {
        openPath: vi.fn(async () => ({ ok: true })),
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
          countsExact={data.countsExact}
          hasLoaded={data.hasLoaded}
          loading={data.loading}
          error={data.error}
          partialError={data.partialError}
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

    expect(container.querySelector('[data-pelago-briefing-results-summary]')?.textContent).toContain(
      '41 completed'
    )
    expect(container.querySelector('[data-pelago-briefing-results-summary]')?.textContent).toContain(
      '3 failed'
    )
    expect(container.textContent).toContain('report.xlsx (3 files)')

    fireEvent.click(screen.getByRole('button', { name: 'Today Daily Briefing' }))
    await waitFor(() =>
      expect(
        document.querySelector(`[data-pelago-briefing-digest-dialog="${PELAGO_DIGEST_CARD_IDS.daily}"]`)
      ).not.toBeNull()
    )

    const runsListener = vi.fn()
    const stopListening = showAutomationsRunsRequest.listen(runsListener)
    fireEvent.click(container.querySelector('[data-pelago-results-view-all]')!)
    expect(runsListener).toHaveBeenCalledTimes(1)
    expect(useAppStore.getState().activeView).toBe('automations')
    stopListening()
  })

  it('uses error codes only (never "not found" text) for older-host fallback, surfaces artifact read failures, and hides uncertain counts', async () => {
    expect(isUnsupportedBriefingRpcMethodError(new Error('Database file not found'))).toBe(false)
    expect(isUnsupportedBriefingRpcMethodError(new Error('WAL mode not supported'))).toBe(false)
    expect(isUnsupportedBriefingRpcMethodError({ code: 'method_not_found' })).toBe(true)
    expect(isUnsupportedBriefingRpcMethodError({ code: -32601 })).toBe(true)

    const now = Date.now()
    let mode: 'prose_not_found' | 'fallback_artifact_fail' = 'prose_not_found'
    window.api = {
      ...originalApi,
      runtime: {
        call: vi.fn(async (req: { method: string }) => {
          if (mode === 'prose_not_found') {
            return {
              ok: false,
              error: { code: 'internal_error', message: 'SQLite file not found on disk' }
            }
          }
          if (req.method === 'automation.unifiedRuns.briefingRecent') {
            return { ok: false, error: { code: 'method_not_found', message: 'Unknown method' } }
          }
          if (req.method === 'automation.unifiedRuns.list') {
            return {
              ok: true,
              result: {
                items: [makeUnifiedRun({ id: 'auto:1', title: 'Daily check', occurredAt: now - 5_000 })],
                nextCursor: null,
                todaySummary: { total: 1, done: 1, needsOwner: 0, failed: 0, running: 0 },
                rangeSummary: { done: 1, failed: 0 },
                failingSchedules: [],
                sourceErrors: [],
                generatedAt: now
              }
            }
          }
          if (req.method === 'pelago.artifacts.list') {
            return { ok: false, error: { code: 'internal_error', message: 'Artifacts DB locked' } }
          }
          return { ok: true, result: {} }
        })
      }
    } as never

    function Harness(): React.JSX.Element {
      const data = usePelagoBriefingRecentResults({
        hostId: 'local',
        target: { kind: 'local' },
        offline: false,
        cards: [],
        delegations: [],
        botNameById: new Map([['bot-1', 'Tang Li']]),
        refreshSeq: 0
      })
      return (
        <PelagoBriefingRecentResultsCardView
          rows={data.rows}
          doneCount={data.doneCount}
          failedCount={data.failedCount}
          countsExact={data.countsExact}
          hasLoaded={data.hasLoaded}
          loading={data.loading}
          error={data.error}
          partialError={data.partialError}
          onOpenAllResults={vi.fn()}
          onOpenRow={vi.fn()}
          onOpenDeliverable={vi.fn()}
          onRetry={() => void data.refresh()}
        />
      )
    }

    // 1. Prose "not found" error MUST show error card (never empty or silent fallback!).
    const first = render(<Harness />)
    await waitFor(() =>
      expect(first.container.querySelector('[data-pelago-briefing-card-state="error"]')).not.toBeNull()
    )
    expect(screen.queryByText('No task results yet')).toBeNull()
    first.unmount()

    // 2. Real method_not_found falls back to list + artifacts; when artifacts fails, shows partial error notice and omits uncertain count!
    mode = 'fallback_artifact_fail'
    const second = render(<Harness />)
    await waitFor(() =>
      expect(second.container.querySelector('[data-pelago-briefing-results-partial-error]')).not.toBeNull()
    )
    expect(second.container.textContent).toContain('Some task results could not be loaded.')
    expect(second.container.querySelector('[data-pelago-briefing-results-summary]')).toBeNull()
  })

  it('coalesces bursts, skips refresh while hidden and catches up on visibility restore, keeps existing data without flashing, and rolls over at midnight', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 31, 23, 59, 30))

    let callCount = 0
    window.api = {
      ...originalApi,
      runtime: {
        call: vi.fn(async (req: { method: string }) => {
          if (req.method === 'automation.unifiedRuns.briefingRecent') {
            callCount += 1
            const now = Date.now()
            return {
              ok: true,
              result: {
                items: [
                  makeUnifiedRun({
                    id: `auto:call-${callCount}`,
                    title: `Loaded #${callCount}`,
                    occurredAt: now - 10_000
                  })
                ],
                standaloneArtifacts: [],
                doneCount: 1,
                failedCount: 0,
                countsExact: true,
                failingSchedules: [],
                sourceErrors: [],
                generatedAt: now
              }
            }
          }
          return { ok: true, result: {} }
        })
      }
    } as never

    function Harness(): React.JSX.Element {
      const data = usePelagoBriefingRecentResults({
        hostId: 'local',
        target: { kind: 'local' },
        offline: false,
        cards: [],
        delegations: [],
        botNameById: new Map([['bot-1', 'Tang Li']]),
        refreshSeq: 0
      })
      return (
        <PelagoBriefingRecentResultsCardView
          rows={data.rows}
          doneCount={data.doneCount}
          failedCount={data.failedCount}
          countsExact={data.countsExact}
          hasLoaded={data.hasLoaded}
          loading={data.loading}
          error={data.error}
          partialError={data.partialError}
          onOpenAllResults={vi.fn()}
          onOpenRow={vi.fn()}
          onOpenDeliverable={vi.fn()}
          onRetry={() => void data.refresh()}
        />
      )
    }

    const { container } = render(<Harness />)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50)
    })
    expect(callCount).toBe(1)
    expect(container.textContent).toContain('Loaded #1')

    // Rapid burst of 5 onBotsChanged events coalesces into ONE refresh (callCount goes 1 -> 2, not 6),
    // and existing data stays visible (never flashes loading).
    await act(async () => {
      for (let i = 0; i < 5; i += 1) {
        emitBotsChangedWindowEvent('local', { kinds: ['automations'] })
      }
      await vi.advanceTimersByTimeAsync(100)
      expect(container.querySelector('[data-pelago-briefing-card-state="loading"]')).toBeNull()
      expect(container.textContent).toContain('Loaded #1')
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(callCount).toBe(2)
    expect(container.textContent).toContain('Loaded #2')

    // Hidden window skips refresh, then catches up ONCE when becoming visible.
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    await act(async () => {
      emitBotsChangedWindowEvent('local', { kinds: ['org'] })
      emitBotsChangedWindowEvent('local', { kinds: ['artifacts'] })
      await vi.advanceTimersByTimeAsync(1_000)
    })
    expect(callCount).toBe(2)

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      await vi.advanceTimersByTimeAsync(500)
    })
    expect(callCount).toBe(3)

    // Crossing local midnight (23:59:30 -> 00:01:00) triggers automatic day rollover refresh!
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000)
    })
    expect(callCount).toBeGreaterThanOrEqual(4)
  })

  it('strictly separates offline (no-data vs cached), loading, error, and empty states', () => {
    const onRetry = vi.fn()
    const { rerender, container } = render(
      <PelagoBriefingRecentResultsCardView
        rows={[]}
        doneCount={0}
        failedCount={0}
        offline
        hasLoaded={false}
        loading={false}
        error={null}
        onOpenAllResults={vi.fn()}
        onOpenRow={vi.fn()}
        onOpenDeliverable={vi.fn()}
        onRetry={onRetry}
      />
    )
    expect(container.querySelector('[data-pelago-briefing-card-state="offline"]')).not.toBeNull()
    expect(screen.getByText('Offline — will appear when reconnected')).toBeTruthy()
    expect(screen.queryByText('No task results yet')).toBeNull()

    rerender(
      <PelagoBriefingRecentResultsCardView
        rows={[
          {
            id: 'r1',
            source: 'unified_run',
            title: 'Cached run',
            who: 'Tang Li',
            occurredAt: Date.now(),
            timeText: 'Today 09:00',
            outcome: 'done',
            deliverable: null
          }
        ]}
        doneCount={1}
        failedCount={0}
        offline
        hasLoaded
        loading={false}
        error={null}
        onOpenAllResults={vi.fn()}
        onOpenRow={vi.fn()}
        onOpenDeliverable={vi.fn()}
        onRetry={onRetry}
      />
    )
    expect(container.querySelector('[data-pelago-briefing-offline-cached]')).not.toBeNull()
    expect(screen.getByText('Cached run')).toBeTruthy()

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
