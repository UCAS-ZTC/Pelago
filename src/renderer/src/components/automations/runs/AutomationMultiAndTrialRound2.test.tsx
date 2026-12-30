// @vitest-environment happy-dom
// Round 2 renderer tests covering Items 1, 2, 3, 5, 7, 12:
// - 30-day Detail Undo Merge card + post-merge edit confirmation dialog
// - Merge preview dialog showing 30-day undo wording and kept task name when names differ
// - New incompatibility reason notices (timezone, chat, agent/model, project, precheck, grace)
// - Failed trial banner (failure reason, primary "Try again", secondary "Enable anyway", "Edit", and Discard)
// - Discard button ("Keep current version" / "Don't enable yet") on ready & failed trials + Chat Row
// - Collapsing multiple mergeable duplicate groups into one summary line ("3 groups of tasks can be merged")
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  AUTOMATION_MERGE_UNDO_WINDOW_MS,
  type Automation
} from '../../../../../shared/automations/automation-definition'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import { AutomationDetailMergeUndoCard } from '../details/AutomationDetailMergeUndoCard'
import { AutomationDuplicateMergeBanner } from '../listing/AutomationDuplicateMergeBanner'
import { AutomationTrialBanner } from './AutomationTrialBanner'
import { AutomationRunTrialNotices } from './AutomationRunTrialNotices'
import { NativeChatAutomationResultRow } from '../../native-chat/automation-run/NativeChatAutomationResultRow'

const rpcMocks = vi.hoisted(() => ({
  merge: vi.fn(),
  undo: vi.fn(),
  acceptTrial: vi.fn(),
  discardTrial: vi.fn(),
  retryTrial: vi.fn()
}))

vi.mock('../hosts/automation-trial-merge-client', () => ({
  mergeAutomationsForTarget: (...args: unknown[]) => rpcMocks.merge(...args),
  undoMergeAutomationsForTarget: (...args: unknown[]) => rpcMocks.undo(...args),
  acceptAutomationTrialForTarget: (...args: unknown[]) => rpcMocks.acceptTrial(...args),
  discardAutomationTrialForTarget: (...args: unknown[]) => rpcMocks.discardTrial(...args),
  runAutomationTrialForTarget: (...args: unknown[]) => rpcMocks.retryTrial(...args)
}))

vi.mock('@/components/bots/bot-automation-open', () => ({
  openBotAutomation: vi.fn()
}))
vi.mock('@/components/bots/bot-workspace', () => ({
  useBotForWorkspace: () => null
}))
vi.mock('@/components/bots/use-bot-activity', () => ({
  useBotActivity: () => ({ automations: [] }),
  useBotActivityRead: () => ({
    automations: [
      {
        automation: {
          id: 'a1',
          enabled: true,
          trial: { kind: 'edit', status: 'failed', lastTrialRunId: 'run-fail-1' }
        }
      }
    ]
  })
}))
vi.mock('../../native-chat/media/visuals/native-chat-visual-owner', () => ({
  useNativeChatVisualOwner: () => ({ worktreeId: null, target: { kind: 'local' } })
}))

function makeTask(overrides: Partial<Automation> = {}): Automation {
  return {
    id: 'a1',
    name: 'Daily check',
    prompt: 'Check store revenue',
    precheck: null,
    agentId: 'pelago-direct',
    bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
    projectId: '',
    executionTargetType: 'local',
    executionTargetId: 'local',
    schedulerOwner: 'local_host_service',
    workspaceMode: 'existing',
    workspaceId: null,
    baseBranch: null,
    reuseSession: false,
    timezone: 'UTC',
    rrule: '30 9 * * *',
    dtstart: Date.UTC(2026, 5, 1, 0, 0),
    enabled: true,
    nextRunAt: Date.UTC(2026, 5, 1, 9, 30),
    missedRunPolicy: 'run_once_within_grace',
    missedRunGraceMinutes: 720,
    createdAt: 1000,
    updatedAt: 1000,
    ...overrides
  }
}

describe('Task I round 2 UI: 30-day undo, post-merge edit confirm, kept name, failed/discard trial, multi-group collapse', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    rpcMocks.acceptTrial.mockResolvedValue({})
    rpcMocks.discardTrial.mockResolvedValue({})
    rpcMocks.retryTrial.mockResolvedValue({ run: { id: 'r-new' }, automation: {} })
  })

  afterEach(() => {
    cleanup()
  })

  it('Item 1 & 2: AutomationDetailMergeUndoCard shows within 30 days, hides after 30 days, and asks confirmation before discarding post-merge edits', () => {
    const mergedAt = Date.UTC(2026, 5, 1, 10, 0)
    const primaryBefore = makeTask({ id: 'a1', name: 'Morning', prompt: 'Old prompt', rrule: '30 9 * * *' })
    const dupBefore = makeTask({ id: 'a2', name: 'Evening', prompt: 'Old prompt', rrule: '0 18 * * *' })
    const mergedWithEdits = makeTask({
      id: 'a1',
      name: 'Morning',
      prompt: 'Edited prompt after merge',
      rrule: '30 9 * * * | 0 18 * * *',
      maxRunCostUsd: 2,
      mergeHistory: {
        mergeId: 'm-1',
        mergedAt,
        expiresAt: mergedAt + AUTOMATION_MERGE_UNDO_WINDOW_MS,
        mergedRrule: '30 9 * * * | 0 18 * * *',
        previousPrimary: primaryBefore,
        removedDuplicates: [dupBefore],
        movedRuns: []
      }
    })

    const onUndo = vi.fn()
    const { rerender } = render(
      <AutomationDetailMergeUndoCard
        automation={mergedWithEdits}
        now={mergedAt + 5 * 24 * 60 * 60 * 1000}
        onUndoMerge={onUndo}
      />
    )
    expect(screen.getByTestId('automation-detail-undo-merge-card').textContent).toContain('30 days')

    // Clicking Undo when post-merge edits exist opens confirmation naming what will be lost!
    fireEvent.click(screen.getByTestId('automation-detail-undo-merge-btn'))
    expect(onUndo).not.toHaveBeenCalled()
    const dialog = screen.getByTestId('automation-undo-merge-dialog')
    expect(dialog.textContent).toContain('instructions')
    expect(dialog.textContent).toContain('cost or time limits')

    fireEvent.click(screen.getByTestId('confirm-undo-merge-discard'))
    expect(onUndo).toHaveBeenCalledWith(true)

    // After 30 days, Undo card disappears!
    rerender(
      <AutomationDetailMergeUndoCard
        automation={mergedWithEdits}
        now={mergedAt + AUTOMATION_MERGE_UNDO_WINDOW_MS + 1000}
        onUndoMerge={onUndo}
      />
    )
    expect(screen.queryByTestId('automation-detail-undo-merge-card')).toBeNull()
  })

  it('Item 3 & 12: collapses 3 mergeable groups into one summary row, expands on click, shows kept task name in preview, and explains new conflict reasons', () => {
    const tasks: Automation[] = [
      // Group 1 (differing names — kept name is 'Revenue AM')
      makeTask({ id: 'g1a', name: 'Revenue AM', prompt: 'Check revenue', rrule: '30 9 * * *', createdAt: 1 }),
      makeTask({ id: 'g1b', name: 'Revenue PM', prompt: 'Check revenue', rrule: '0 18 * * *', createdAt: 2 }),
      // Group 2
      makeTask({ id: 'g2a', name: 'Stock AM', prompt: 'Check stock', rrule: '0 10 * * *', createdAt: 3 }),
      makeTask({ id: 'g2b', name: 'Stock PM', prompt: 'Check stock', rrule: '0 16 * * *', createdAt: 4 }),
      // Group 3
      makeTask({ id: 'g3a', name: 'Orders AM', prompt: 'Check orders', rrule: '0 11 * * *', createdAt: 5 }),
      makeTask({ id: 'g3b', name: 'Orders PM', prompt: 'Check orders', rrule: '0 19 * * *', createdAt: 6 }),
      // Incompatible group: timezone & grace differ
      makeTask({ id: 'inc1', name: 'TZ A', prompt: 'Diff tz', rrule: '0 9 * * *', timezone: 'UTC', missedRunGraceMinutes: 60 }),
      makeTask({ id: 'inc2', name: 'TZ B', prompt: 'Diff tz', rrule: '0 12 * * *', timezone: 'Asia/Shanghai', missedRunGraceMinutes: 720 })
    ]

    render(<AutomationDuplicateMergeBanner automations={tasks} />)

    // Collapsed to ONE summary line for the 3 mergeable groups!
    const summary = screen.getByTestId('automation-merge-multi-summary')
    expect(summary.textContent).toContain('3 groups of tasks can be merged')
    expect(screen.queryAllByTestId('automation-mergeable-duplicate-banner')).toHaveLength(0)

    // Incompatible notice names timezone and grace differences!
    const notice = screen.getByTestId('automation-incompatible-duplicate-notice')
    expect(notice.textContent).toContain('Timezones differ')
    expect(notice.textContent).toContain('Missed-run grace windows differ')

    // Click View -> expands all 3 mergeable groups!
    fireEvent.click(screen.getByTestId('automation-merge-multi-toggle'))
    const cards = screen.getAllByTestId('automation-mergeable-duplicate-banner')
    expect(cards).toHaveLength(3)

    // Open preview on Group 1 -> shows 30-day undo note and kept task name 'Revenue AM'!
    fireEvent.click(screen.getAllByTestId('automation-merge-open-dialog')[0]!)
    expect(screen.getByTestId('merge-preview-kept-name').textContent).toContain('Revenue AM')
    expect(document.body.textContent).toContain('30 days')
  })

  it('Item 5 & 7: failed trial banner shows reason, primary Try again, secondary Enable anyway, Edit, and Discard; ready trial also exposes Discard', async () => {
    const onAccept = vi.fn()
    const onEdit = vi.fn()
    const onRetry = vi.fn()
    const onDiscard = vi.fn()

    // 1. Failed new-task trial
    const { rerender } = render(
      <AutomationTrialBanner
        trialKind="new"
        status="failed"
        failureKind="timeout"
        failureReason="Timed out after 10 minutes."
        onAccept={onAccept}
        onEdit={onEdit}
        onRetry={onRetry}
        onDiscard={onDiscard}
      />
    )
    expect(screen.getByTestId('automation-trial-failed-banner')).toBeTruthy()
    expect(screen.getByTestId('automation-trial-failed-reason').textContent).toBe(
      'The trial timed out before finishing.'
    )
    expect(screen.getByTestId('automation-trial-retry-btn').textContent).toContain('Try again')
    expect(screen.getByTestId('automation-trial-accept-btn').textContent).toContain(
      'Enable on schedule anyway'
    )
    expect(screen.getByTestId('automation-trial-discard-btn').textContent).toContain(
      "Don't enable yet"
    )
    fireEvent.click(screen.getByTestId('automation-trial-retry-btn'))
    expect(onRetry).toHaveBeenCalledTimes(1)

    // 2. Ready edit trial -> exposes "Keep current version" discard button
    rerender(
      <AutomationTrialBanner
        trialKind="edit"
        status="ready"
        onAccept={onAccept}
        onEdit={onEdit}
        onDiscard={onDiscard}
      />
    )
    const discardBtn = screen.getByTestId('automation-trial-discard-btn')
    expect(discardBtn.textContent).toContain('Keep current version')
    fireEvent.click(discardBtn)
    expect(onDiscard).toHaveBeenCalledTimes(1)

    // 3. Stale superseded trial run does NOT render banner in Run Details!
    const auto = makeTask({
      id: 'a1',
      trial: { kind: 'new', status: 'ready', lastTrialRunId: 'run-newer', createdAt: 1, updatedAt: 2 }
    })
    const staleRun: AutomationRun = {
      id: 'run-old',
      automationId: 'a1',
      title: 'Old trial',
      status: 'dispatch_failed',
      trigger: 'manual',
      trial: true,
      trialKind: 'new',
      scheduledFor: 1000,
      startedAt: 1000,
      dispatchedAt: 1000,
      createdAt: 1000,
      workspaceId: null,
      sessionKind: 'chat',
      chatSessionId: null,
      terminalSessionId: null,
      terminalPaneKey: null,
      terminalPtyId: null,
      outputSnapshot: null,
      precheckResult: null,
      usage: null,
      error: 'Superseded by a newer trial run.'
    }
    const { container: staleContainer } = render(
      <AutomationRunTrialNotices
        automation={auto}
        run={staleRun}
        onAcceptTrial={onAccept}
        onEditTrial={onEdit}
        onRetryTrial={onRetry}
        onDiscardTrial={onDiscard}
      />
    )
    expect(staleContainer.textContent).toBe('')

    // 4. Failed trial note in Chat Result Row shows Retry and Discard calling RPCs!
    cleanup()
    render(
      <TooltipProvider>
        <NativeChatAutomationResultRow
          note={{
            automationId: 'a1',
            automationName: 'Daily check',
            botName: 'Ops',
            runId: 'run-fail-1',
            sessionId: 'sess-1',
            trigger: 'schedule',
            outcome: 'couldNotFinish',
            result: 'API rate limit reached',
            at: 2000,
            trial: true,
            trialKind: 'edit'
          }}
        />
      </TooltipProvider>
    )
    expect(screen.getByTestId('automation-trial-failed-banner')).toBeTruthy()
    fireEvent.click(screen.getByTestId('automation-trial-retry-btn'))
    await waitFor(() =>
      expect(rpcMocks.retryTrial).toHaveBeenCalledWith({ kind: 'local' }, 'a1', 'edit')
    )
    fireEvent.click(screen.getByTestId('automation-trial-discard-btn'))
    await waitFor(() => expect(rpcMocks.discardTrial).toHaveBeenCalledWith({ kind: 'local' }, 'a1'))
  })
})
