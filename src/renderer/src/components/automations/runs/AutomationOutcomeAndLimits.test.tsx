// @vitest-environment happy-dom
// Renderer verification for honest outcome badges, daily summary strip, collapsible Limits section,
// honest own-login cost notice (never $0.00), overlap confirmation dialog, and Needs-You card buttons.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../../shared/bot-types'
import { AutomationOutcomeBadge } from './AutomationOutcomeBadge'
import { AutomationRunResultCell, AutomationRunSpendCell } from './AutomationRunTableCells'
import { AutomationOverlapConfirmDialog } from './AutomationOverlapConfirmDialog'
import { AutomationsTodaySummaryBar } from '../listing/AutomationsTodaySummaryBar'
import { AutomationLimitsSection } from '../authoring/AutomationLimitsSection'
import { DEFAULT_AUTOMATION_LIMITS_DRAFT } from '../authoring/automation-limits-draft'
import type { AutomationDraft } from '../authoring/AutomationEditorDialog'
import { PelagoNeedsYouAutomationActions } from '../../ztc-dashboard/PelagoNeedsYouAutomationActions'

afterEach(() => {
  cleanup()
})

function makeDraft(overrides: Partial<AutomationDraft> = {}): AutomationDraft {
  return {
    name: 'Daily Sync',
    prompt: 'Check status',
    agentId: 'claude',
    extraAgentArgs: '',
    bot: null,
    projectId: 'p1',
    workspaceMode: 'existing',
    workspaceId: 'w1',
    baseBranch: '',
    reuseSession: false,
    precheckCommand: '',
    precheckTimeoutSeconds: '60',
    preset: 'daily',
    time: '09:00',
    dayOfWeek: '1',
    customSchedule: '',
    savedSchedule: null,
    missedRunGraceMinutes: '720',
    scheduleWarning: null,
    ...DEFAULT_AUTOMATION_LIMITS_DRAFT,
    ...overrides
  }
}

describe('Scheduled task trust UI: outcomes, summary, limits, overlap & Needs You actions', () => {
  it('renders honest outcome badges with icon + text for all 4 outcomes and preserves legacy runs without outcome', () => {
    render(
      <div>
        <AutomationOutcomeBadge outcome="achieved" />
        <AutomationOutcomeBadge outcome="nothing_to_do" />
        <AutomationOutcomeBadge outcome="needs_owner" />
        <AutomationOutcomeBadge outcome="not_said" />
        <AutomationRunResultCell run={{ status: 'completed' }} />
      </div>
    )
    expect(screen.getByText('Done (employee report)')).toBeTruthy()
    expect(screen.getByText('Nothing to do')).toBeTruthy()
    expect(screen.getByText('Needs your action')).toBeTruthy()
    expect(screen.getByText('Not reported')).toBeTruthy()
    // Legacy completed run with no `outcome` falls back to legacy "Done" status label.
    expect(screen.getByText('Done')).toBeTruthy()
  })

  it('renders honest own-login cost text instead of $0.00 in run spend cells', () => {
    render(
      <AutomationRunSpendCell
        estimatedCostUsd={null}
        usageKnown={false}
        costUnavailableReason="engine_own_login"
      />
    )
    const cell = screen.getByText('Cost unknown')
    expect(cell.textContent).not.toContain('$0')
    expect(cell.getAttribute('title')).toContain('cannot calculate cost')
  })

  it('renders one-line today summary strip with counts and spend', () => {
    render(
      <AutomationsTodaySummaryBar
        summary={{
          dayKey: '2026-12-30',
          total: 5,
          achieved: 2,
          nothingToDo: 1,
          needsOwner: 1,
          notSaid: 0,
          failed: 1,
          totalCostUsd: 0.42
        }}
      />
    )
    expect(screen.getByText('Today')).toBeTruthy()
    expect(screen.getByText('5 runs')).toBeTruthy()
    expect(screen.getByText('2 done')).toBeTruthy()
    expect(screen.getByText('1 nothing to do')).toBeTruthy()
    expect(screen.getByText('1 need your action')).toBeTruthy()
    expect(screen.getByText('1 failed')).toBeTruthy()
    expect(screen.getByText('Cost $0.42')).toBeTruthy()
  })

  it('keeps Limits collapsed by default, shows cost caps for measurable engines and honest own-login notice for Antigravity', () => {
    const onDraftChange = vi.fn()
    const directBot = { id: 'b1', name: 'A', agent: 'pelago-direct' } as unknown as Bot
    const { rerender } = render(
      <AutomationLimitsSection
        draft={makeDraft()}
        targetBot={directBot}
        onDraftChange={onDraftChange}
      />
    )
    const trigger = screen.getByRole('button', { name: /Limits/i })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(trigger)
    expect(screen.getByLabelText('Per-run cost cap (USD)')).toBeTruthy()
    expect(screen.getByLabelText('Daily cost cap (USD)')).toBeTruthy()
    expect(screen.getByLabelText('Max run time (minutes)')).toBeTruthy()
    expect(screen.getByLabelText('Only run one at a time')).toBeTruthy()

    // Switch to Antigravity own-login employee -> honest explanation instead of cost caps.
    const agyBot = { id: 'b2', name: 'B', agent: 'antigravity' } as unknown as Bot
    rerender(
      <AutomationLimitsSection
        draft={makeDraft({ agentId: 'antigravity' })}
        targetBot={agyBot}
        onDraftChange={onDraftChange}
      />
    )
    expect(screen.queryByLabelText('Per-run cost cap (USD)')).toBeNull()
    expect(
      screen.getByText(
        'This login method cannot calculate cost, so cost limits do not apply to it.'
      )
    ).toBeTruthy()
    expect(screen.getByLabelText('Max run time (minutes)')).toBeTruthy()
  })

  it('renders manual overlap confirmation dialog and triggers Run another anyway', () => {
    const onCancel = vi.fn()
    const onRunAnyway = vi.fn()
    render(
      <AutomationOverlapConfirmDialog
        automationName="Morning Brief"
        onCancel={onCancel}
        onRunAnyway={onRunAnyway}
      />
    )
    expect(screen.getByText('This scheduled task is already running')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Run another anyway' }))
    expect(onRunAnyway).toHaveBeenCalledTimes(1)
  })

  it('renders Needs You scheduled-task buttons (Handled, continue + secondary pause bot today)', () => {
    const onResolve = vi.fn()
    const onPauseBotToday = vi.fn()
    render(
      <PelagoNeedsYouAutomationActions
        record={{
          automationId: 'auto-1',
          automationName: 'Invoice check',
          botId: 'bot-1',
          botName: 'Alice',
          runId: 'run-1',
          sessionId: 'sess-1',
          dayKey: '2026-12-30',
          summary: 'Need approval',
          needs: 'Approve invoice #42',
          createdAt: Date.now(),
          otherTasksPausedToday: false
        }}
        busy={false}
        onResolve={onResolve}
        onPauseBotToday={onPauseBotToday}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Handled, continue' }))
    expect(onResolve).toHaveBeenCalledWith('auto-1')
    fireEvent.click(
      screen.getByRole('button', { name: /Pause this employee’s other scheduled tasks today/i })
    )
    expect(onPauseBotToday).toHaveBeenCalledWith('bot-1', '2026-12-30', 'auto-1')
  })
})
