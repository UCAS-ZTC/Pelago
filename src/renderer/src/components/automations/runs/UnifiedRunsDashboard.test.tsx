// @vitest-environment happy-dom
// Renderer tests for Unified Run History dashboard (Part I): 4 kinds, 7 outcomes, Unknown cost (never 0),
// deliverables, today summary strip, quick Needs-you/Failed toggles, partial-failure banner (never "No runs yet"),
// and opening existing detail views/chats on click.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import type { UnifiedRunItem } from '../../../../../shared/automations/unified-run-history'
import { UnifiedRunsDashboard } from './UnifiedRunsDashboard'
import type { UnifiedRunsFilterState } from './use-unified-runs-dashboard'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, defaultValue: string, vars?: Record<string, unknown>) =>
    defaultValue.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars?.[k] ?? '')),
  useIntlLocale: () => 'en-US'
}))

const DEFAULT_FILTERS: UnifiedRunsFilterState = {
  kind: 'all',
  botId: 'all',
  outcome: 'all',
  timeRange: 'all',
  query: ''
}

const SAMPLE_ITEMS: UnifiedRunItem[] = [
  {
    id: 'auto:r1',
    kind: 'scheduled',
    title: 'Daily Briefing',
    botId: 'b1',
    botName: 'Chief',
    occurredAt: Date.parse('2026-12-30T09:00:00Z'),
    durationMs: 12_000,
    outcome: 'done',
    summary: 'Sent morning summary',
    cost: { status: 'known', usd: 0.12 },
    deliverables: [{ name: 'briefing.md', path: '/tmp/briefing.md' }],
    openTarget: { kind: 'automation_run', automationId: 'a1', runId: 'r1' }
  },
  {
    id: 'pipe:p1',
    kind: 'workflow',
    title: 'Release Checklist',
    botId: 'b2',
    botName: 'Alice',
    occurredAt: Date.parse('2026-12-30T08:30:00Z'),
    durationMs: 45_000,
    outcome: 'needs_owner',
    needsText: 'Approve production deploy',
    cost: { status: 'unknown', reason: 'unmetered' },
    deliverables: [{ name: 'qa-report.pdf' }, { name: 'diff.patch' }],
    openTarget: { kind: 'pipeline_run', pipelineId: 'wf1', runId: 'p1' }
  },
  {
    id: 'del:d1',
    kind: 'delegation',
    title: 'Invoice Audit',
    botId: 'b2',
    botName: 'Alice',
    occurredAt: Date.parse('2026-12-30T08:00:00Z'),
    durationMs: null,
    outcome: 'failed',
    errorText: 'Missing vendor CSV',
    cost: { status: 'unknown' },
    deliverables: [],
    openTarget: { kind: 'delegation', delegationId: 'd1', botId: 'b2', sessionId: 'sess-d1' }
  }
]

afterEach(() => {
  cleanup()
})

describe('UnifiedRunsDashboard', () => {
  it('renders today summary, all rows with Unknown cost (never $0) & deliverables, quick filters, and click callback', () => {
    const onFiltersChange = vi.fn()
    const onOpenRun = vi.fn()
    const { container } = render(
      <UnifiedRunsDashboard
        tabs={<div />}
        notice={null}
        bots={[{ id: 'b1', name: 'Chief' } as Bot, { id: 'b2', name: 'Alice' } as Bot]}
        items={SAMPLE_ITEMS}
        todaySummary={{ total: 3, done: 1, needsOwner: 1, failed: 1, running: 0 }}
        sourceErrors={[]}
        loading={false}
        loadingMore={false}
        hasMore={false}
        filters={DEFAULT_FILTERS}
        onFiltersChange={onFiltersChange}
        onLoadMore={vi.fn()}
        onOpenRun={onOpenRun}
      />
    )

    const summaryBar = container.querySelector('[data-unified-runs-today-summary]')!
    expect(summaryBar.textContent).toContain('Total 3')
    expect(summaryBar.textContent).toContain('Done 1')
    expect(summaryBar.textContent).toContain('Needs your action 1')
    expect(summaryBar.textContent).toContain('Failed 1')
    expect(summaryBar.textContent).toContain('In progress 0')

    // Unknown cost displays "Unknown", never "$0.00".
    const unknownCostCells = container.querySelectorAll('[data-unified-run-cost="unknown"]')
    expect(unknownCostCells).toHaveLength(2)
    expect(unknownCostCells[0]?.textContent).toBe('Unknown')

    // Deliverables render file name and extra count.
    expect(screen.getByText('briefing.md')).toBeTruthy()
    expect(screen.getByText('qa-report.pdf')).toBeTruthy()
    expect(screen.getByText('+1')).toBeTruthy()

    // One-click quick filter buttons toggle needs_owner and failed.
    fireEvent.click(container.querySelector('[data-unified-runs-quick-filter="needs_owner"]')!)
    expect(onFiltersChange).toHaveBeenCalledWith({ ...DEFAULT_FILTERS, outcome: 'needs_owner' })

    fireEvent.click(container.querySelector('[data-unified-runs-quick-filter="failed"]')!)
    expect(onFiltersChange).toHaveBeenCalledWith({ ...DEFAULT_FILTERS, outcome: 'failed' })

    // Clicking a row passes the item to onOpenRun.
    fireEvent.click(screen.getByText('Release Checklist'))
    expect(onOpenRun).toHaveBeenCalledWith(SAMPLE_ITEMS[1])
  })

  it('shows partial source failure warning naming the failed source and NEVER shows "No runs yet" when a source failed', () => {
    const { container } = render(
      <UnifiedRunsDashboard
        tabs={<div />}
        notice={null}
        bots={[]}
        items={[]}
        todaySummary={{ total: 0, done: 0, needsOwner: 0, failed: 0, running: 0 }}
        sourceErrors={[{ source: 'workflow', message: 'SQLITE_BUSY' }]}
        loading={false}
        loadingMore={false}
        hasMore={false}
        filters={DEFAULT_FILTERS}
        onFiltersChange={vi.fn()}
        onLoadMore={vi.fn()}
        onOpenRun={vi.fn()}
      />
    )

    const alert = container.querySelector('[data-unified-runs-source-errors]')!
    expect(alert.textContent).toContain('Could not load Workflow records; other records are still shown.')
    const details = alert.querySelector('details')!
    expect(details.textContent).toContain('SQLITE_BUSY')
    expect(container.querySelector('[data-unified-runs-empty]')).toBeNull()
    expect(container.querySelector('[data-unified-runs-partial-empty]')).not.toBeNull()
  })

  it('renders skipped, stopped, manager-waiting labels, plain-language reasons, and updated column headers (Items 7, 8, 10, 11, 15)', () => {
    const items: UnifiedRunItem[] = [
      {
        id: 'auto:skip1',
        kind: 'scheduled',
        title: 'Hourly Sync',
        botId: 'b1',
        botName: 'Chief',
        occurredAt: Date.parse('2026-12-30T09:00:00Z'),
        durationMs: null,
        outcome: 'skipped',
        errorCode: 'overlapRunning',
        errorText: 'The previous run is still going.',
        cost: { status: 'unknown' },
        deliverables: [],
        openTarget: { kind: 'automation_run', automationId: 'a1', runId: 'skip1' }
      },
      {
        id: 'pipe:stop1',
        kind: 'workflow',
        title: 'Nightly Release',
        botId: 'b2',
        botName: 'Alice',
        occurredAt: Date.parse('2026-12-30T08:40:00Z'),
        durationMs: 10_000,
        outcome: 'stopped',
        errorText: 'Canceled by owner.',
        cost: { status: 'unknown' },
        deliverables: [],
        openTarget: { kind: 'pipeline_run', pipelineId: 'wf1', runId: 'stop1' }
      },
      {
        id: 'del:wait1',
        kind: 'delegation',
        title: 'Prepare Deck',
        botId: 'b2',
        botName: 'Alice',
        occurredAt: Date.parse('2026-12-30T08:20:00Z'),
        durationMs: 5_000,
        outcome: 'running',
        waitingFor: { kind: 'review', botId: 'b1', botName: 'Lead' },
        summary: 'Draft ready',
        cost: { status: 'unknown' },
        deliverables: [],
        openTarget: { kind: 'delegation', delegationId: 'wait1', botId: 'b2', sessionId: 's1' }
      }
    ]
    const { container } = render(
      <UnifiedRunsDashboard
        tabs={<div />}
        notice={null}
        bots={[]}
        items={items}
        todaySummary={{ total: 2, done: 0, needsOwner: 0, failed: 0, running: 1 }}
        sourceErrors={[]}
        loading={false}
        loadingMore={false}
        hasMore={false}
        filters={DEFAULT_FILTERS}
        onFiltersChange={vi.fn()}
        onLoadMore={vi.fn()}
        onOpenRun={vi.fn()}
      />
    )
    expect(screen.getByText('Item')).toBeTruthy()
    expect(screen.getByText('Employee')).toBeTruthy()
    expect(screen.getByText('Started')).toBeTruthy()
    expect(screen.getByText('Files')).toBeTruthy()
    expect(container.querySelector('[data-unified-run-outcome="skipped"]')?.textContent).toContain('Did not run')
    expect(container.querySelector('[data-unified-run-outcome="stopped"]')?.textContent).toContain('Stopped')
    expect(container.querySelector('[data-unified-run-outcome="waiting_review"]')?.textContent).toContain('Waiting on Lead to review')
  })
})
