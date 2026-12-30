// @vitest-environment happy-dom
// Renderer tests for Task I UI:
// - Multi-time editor: "+ Add another time", row removal (including row 0), "Try once first" button
// - Human schedule labels (grouped same cadence, mixed cadences, >4 times with inline expand toggle)
// - Duplicate merge banner + preview dialog + confirm + undo + conflict reason display (no merge button)
// - Trial status in list ("Tried, not enabled yet"), Trial badge + Accept/Edit buttons in
//   AutomationTrialBanner, Run Table cells, and Chat Result Reminder + earlierMissedCount display.
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { Automation } from '../../../../../shared/automations/automation-definition'
import { makeAutomationResultNote } from '../../../../../shared/bots/bot-automation-result-note'
import { AutomationEditorDialogFooter } from '../authoring/AutomationEditorDialogFooter'
import { AutomationSchedulePicker } from '../authoring/AutomationSchedulePicker'
import { buildAutomationEditDraft } from '../authoring/automation-edit-draft'
import { buildDraftSchedule, parseDraftTime } from '../authoring/automation-draft-model'
import { DEFAULT_AUTOMATION_LIMITS_DRAFT } from '../authoring/automation-limits-draft'
import type { AutomationDraft } from '../authoring/AutomationEditorDialog'
import {
  formatUiAutomationSchedule,
  formatUiScheduleTime
} from '../details/automation-schedule-label'
import { AutomationScheduleSummary } from '../details/AutomationScheduleSummary'
import { AutomationListNextRunCell } from '../listing/AutomationListNextRunCell'
import { AutomationDuplicateMergeBanner } from '../listing/AutomationDuplicateMergeBanner'
import { AutomationTrialBanner } from './AutomationTrialBanner'
import { AutomationRunIdentityCell } from './AutomationRunTableCells'
import { AutomationRunTrialNotices } from './AutomationRunTrialNotices'
import { NativeChatAutomationResultRow } from '../../native-chat/automation-run/NativeChatAutomationResultRow'

const rpcMocks = vi.hoisted(() => ({
  merge: vi.fn(),
  undo: vi.fn(),
  acceptTrial: vi.fn()
}))

vi.mock('../hosts/automation-trial-merge-client', () => ({
  mergeAutomationsForTarget: (...args: unknown[]) => rpcMocks.merge(...args),
  undoMergeAutomationsForTarget: (...args: unknown[]) => rpcMocks.undo(...args),
  acceptAutomationTrialForTarget: (...args: unknown[]) => rpcMocks.acceptTrial(...args),
  discardAutomationTrialForTarget: vi.fn()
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
          enabled: false,
          trial: { kind: 'new', status: 'ready', lastTrialRunId: 'run-1' }
        }
      }
    ]
  })
}))

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

function makeDraft(overrides: Partial<AutomationDraft> = {}): AutomationDraft {
  return {
    name: 'Revenue Check',
    prompt: 'Check store revenue',
    agentId: 'pelago-direct',
    extraAgentArgs: '',
    bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
    projectId: '',
    workspaceMode: 'existing',
    workspaceId: '',
    baseBranch: '',
    reuseSession: false,
    precheckCommand: '',
    precheckTimeoutSeconds: '60',
    preset: 'daily',
    time: '09:30',
    dayOfWeek: '1',
    customSchedule: '',
    extraScheduleEntries: [],
    savedSchedule: null,
    missedRunGraceMinutes: '720',
    scheduleWarning: null,
    ...DEFAULT_AUTOMATION_LIMITS_DRAFT,
    ...overrides
  }
}

function makeTask(id: string, overrides: Partial<Automation> = {}): Automation {
  return {
    id,
    name: `Task ${id}`,
    prompt: 'Check revenue',
    agentId: 'pelago-direct',
    bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
    projectId: '',
    workspaceMode: 'existing',
    workspaceId: null,
    reuseSession: false,
    timezone: 'UTC',
    rrule: '30 9 * * *',
    dtstart: 1000,
    enabled: true,
    missedRunGraceMinutes: 720,
    nextRunAt: 2000,
    createdAt: 1000,
    updatedAt: 1000,
    precheck: null,
    baseBranch: null,
    missedRunPolicy: 'skip',
    schedulerOwner: { kind: 'self' },
    executionTargetType: 'local',
    executionTargetId: 'local',
    ...overrides
  } as Automation
}

describe('Multi-time schedule editor, labels, and >4 expandable summary (Item 4)', () => {
  it('adds another time row, allows deleting any row including row 0, and builds canonical multi-rrule', () => {
    function Harness() {
      const [draft, setDraft] = React.useState<AutomationDraft>(() => makeDraft())
      return (
        <div>
          <AutomationSchedulePicker draft={draft} onDraftChange={setDraft} />
          <div data-testid="built-rrule">
            {buildDraftSchedule(draft, parseDraftTime(draft.time)).rrule}
          </div>
        </div>
      )
    }

    render(<Harness />)
    expect(screen.queryByTestId('automation-schedule-remove-primary')).toBeNull()

    fireEvent.click(screen.getByTestId('automation-schedule-add-time'))
    expect(screen.getByTestId('automation-schedule-extra-row-0')).toBeTruthy()
    expect(screen.getByTestId('automation-schedule-remove-primary')).toBeTruthy()
    // 09:30 + 3h -> 12:30
    expect(screen.getByTestId('built-rrule').textContent).toBe('30 9 * * * | 30 12 * * *')

    // Removing row 0 promotes row 1 (12:30) into primary slot cleanly.
    fireEvent.click(screen.getByTestId('automation-schedule-remove-primary'))
    expect(screen.queryByTestId('automation-schedule-extra-row-0')).toBeNull()
    expect(screen.getByTestId('built-rrule').textContent).toBe('FREQ=DAILY;BYHOUR=12;BYMINUTE=30')
  })

  it('prefills multi-time rules and staged edit-trial changes in buildAutomationEditDraft', () => {
    const task = makeTask('a1', {
      prompt: 'Old prompt',
      rrule: '30 9 * * *',
      trial: {
        kind: 'edit',
        status: 'ready',
        pendingChanges: {
          prompt: 'Staged prompt',
          rrule: '30 9 * * * | 0 12 * * * | 45 18 * * *'
        },
        createdAt: 1000,
        updatedAt: 2000
      }
    })
    const draft = buildAutomationEditDraft(task)
    expect(draft.prompt).toBe('Staged prompt')
    expect(draft.preset).toBe('daily')
    expect(draft.time).toBe('09:30')
    expect(draft.extraScheduleEntries).toHaveLength(2)
    expect(draft.extraScheduleEntries?.[0]?.time).toBe('12:00')
    expect(draft.extraScheduleEntries?.[1]?.time).toBe('18:45')
  })

  it('renders grouped human labels and inline expand toggle for >4 times', () => {
    expect(formatUiAutomationSchedule('30 9 * * * | 0 12 * * * | 45 18 * * *')).toBe(
      `Daily ${formatUiScheduleTime(9, 30)}, ${formatUiScheduleTime(12, 0)}, ${formatUiScheduleTime(18, 45)}`
    )
    expect(formatUiAutomationSchedule('0 9 * * 1-5 | 0 10 * * 6')).toBe(
      `Weekdays ${formatUiScheduleTime(9, 0)}; Saturday ${formatUiScheduleTime(10, 0)}`
    )

    const sixDaily = '0 8 * * * | 0 10 * * * | 0 12 * * * | 0 14 * * * | 0 16 * * * | 0 18 * * *'
    render(<AutomationScheduleSummary rrule={sixDaily} />)
    expect(screen.getByText('Daily, 6 times')).toBeTruthy()
    expect(screen.queryByTestId('automation-schedule-expanded-list')).toBeNull()

    fireEvent.click(screen.getByTestId('automation-schedule-expand-toggle'))
    const expanded = screen.getByTestId('automation-schedule-expanded-list')
    expect(expanded.textContent).toContain(formatUiScheduleTime(8, 0))
    expect(expanded.textContent).toContain(formatUiScheduleTime(18, 0))
  })
})

describe('Duplicate merge banner, preview dialog, confirm, undo, and conflict notice (Item 6)', () => {
  it('previews merge, calls merge RPC, and exposes Undo calling mergeUndo RPC', async () => {
    rpcMocks.merge.mockResolvedValue({
      automation: makeTask('a1', { rrule: '30 9 * * * | 0 12 * * *' }),
      mergeId: 'merge-1',
      mergedCount: 2,
      preservedRunCount: 5
    })
    rpcMocks.undo.mockResolvedValue({ restored: true, automations: [] })
    const onRefresh = vi.fn()

    const t1 = makeTask('a1', { name: 'Morning Check', rrule: '30 9 * * *', createdAt: 100 })
    const t2 = makeTask('a2', { name: 'Noon Check', rrule: '0 12 * * *', createdAt: 200 })

    render(<AutomationDuplicateMergeBanner automations={[t1, t2]} onMergedOrUndone={onRefresh} />)
    expect(screen.getByTestId('automation-mergeable-duplicate-banner')).toBeTruthy()

    fireEvent.click(screen.getByTestId('automation-merge-open-dialog'))
    expect(screen.getByTestId('merge-preview-schedule').textContent).toBe(
      `Daily ${formatUiScheduleTime(9, 30)}, ${formatUiScheduleTime(12, 0)}`
    )
    expect(screen.getByText('Morning Check')).toBeTruthy()
    expect(screen.getByText('Noon Check')).toBeTruthy()

    fireEvent.click(screen.getByTestId('confirm-merge-automations'))
    await waitFor(() => expect(rpcMocks.merge).toHaveBeenCalledTimes(1))
    expect(rpcMocks.merge).toHaveBeenCalledWith(
      { kind: 'local' },
      { primaryId: 'a1', duplicateIds: ['a2'], combinedRrule: '30 9 * * * | 0 12 * * *' }
    )

    fireEvent.click(await screen.findByTestId('automation-merge-undo-button'))
    await waitFor(() => expect(rpcMocks.undo).toHaveBeenCalledWith({ kind: 'local' }, 'merge-1'))
    expect(onRefresh).toHaveBeenCalledTimes(2)
  })

  it('does NOT offer Merge button and explains why when cost limits, resultsTo, or enabled differ', () => {
    const t1 = makeTask('a1', { rrule: '30 9 * * *', maxRunCostUsd: 1, enabled: true })
    const t2 = makeTask('a2', {
      rrule: '0 12 * * *',
      maxRunCostUsd: 5,
      enabled: false,
      bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'none' }
    })

    render(<AutomationDuplicateMergeBanner automations={[t1, t2]} />)
    expect(screen.queryByTestId('automation-merge-open-dialog')).toBeNull()
    const notice = screen.getByTestId('automation-incompatible-duplicate-notice')
    expect(notice.textContent).toContain('Cost or time limits differ')
    expect(notice.textContent).toContain('Results are sent to different places')
    expect(notice.textContent).toContain('Some are active and some are paused')
  })
})

describe('Trial before going live UI & earlierMissedCount display (Items 2, 7, 9)', () => {
  it('renders Try once first beside primary Create/Save button in editor footer', () => {
    const onSave = vi.fn()
    const onTryOnce = vi.fn()
    render(
      <AutomationEditorDialogFooter
        isEditing={false}
        isSaving={false}
        canSave={true}
        hasProjects={true}
        onOpenChange={vi.fn()}
        onSave={onSave}
        onTryOnce={onTryOnce}
      />
    )
    fireEvent.click(screen.getByTestId('automation-editor-try-once'))
    expect(onTryOnce).toHaveBeenCalledTimes(1)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('shows "Tried, not enabled yet" in list for trialed paused task and "New version tried" for edit trial', () => {
    const { rerender } = render(
      <AutomationListNextRunCell
        enabled={false}
        trial={{ kind: 'new', status: 'ready', createdAt: 1, updatedAt: 2 }}
        nextRunLabel="Paused"
      />
    )
    expect(screen.getByTestId('automation-list-trial-status').textContent).toBe(
      'Tried, not enabled yet'
    )

    rerender(
      <AutomationListNextRunCell
        enabled={true}
        trial={{ kind: 'edit', status: 'ready', createdAt: 1, updatedAt: 2 }}
        nextRunLabel="Tomorrow 9:30 AM"
      />
    )
    expect(screen.getByText('Tomorrow 9:30 AM')).toBeTruthy()
    expect(screen.getByTestId('automation-list-edit-trial-status').textContent).toBe(
      'New version tried'
    )
  })

  it('renders Trial badge, earlierMissedCount, and Accept/Edit buttons in Run Details, Run Table, and Chat Result Row', async () => {
    rpcMocks.acceptTrial.mockResolvedValue(makeTask('a1', { enabled: true }))
    const onAccept = vi.fn()
    const onEdit = vi.fn()
    const task = makeTask('a1', {
      enabled: false,
      trial: { kind: 'new', status: 'ready', createdAt: 1, updatedAt: 2 }
    })

    render(
      <TooltipProvider>
        <div>
          <AutomationTrialBanner
            trialKind="new"
            status="ready"
            onAccept={onAccept}
            onEdit={onEdit}
          />
          <AutomationRunTrialNotices
            automation={task}
            run={{
              id: 'run-1',
              automationId: 'a1',
              title: 'Trial',
              status: 'completed',
              trigger: 'manual',
              scheduledFor: 1000,
              createdAt: 1000,
              workspaceId: null,
              sessionKind: 'chat',
              chatSessionId: null,
              terminalSessionId: null,
              terminalPaneKey: null,
              terminalPtyId: null,
              startedAt: 1000,
              dispatchedAt: 1000,
              usage: null,
              error: null,
              precheckResult: null,
              outputSnapshot: null,
              trial: true,
              trialKind: 'new',
              earlierMissedCount: 2
            }}
            onAcceptTrial={onAccept}
            onEditTrial={onEdit}
          />
          <AutomationRunIdentityCell
            run={{ runNumber: 3, scheduledFor: 1000, trial: true, earlierMissedCount: 2 }}
          />
          <NativeChatAutomationResultRow
            note={makeAutomationResultNote({
              automationId: 'a1',
              automationName: 'Revenue Check',
              botName: 'Ops',
              runId: 'run-1',
              trigger: 'schedule',
              outcome: 'finished',
              result: 'Checked revenue: all good.',
              at: 2000,
              trial: true,
              trialKind: 'new',
              earlierMissedCount: 2
            })}
          />
        </div>
      </TooltipProvider>
    )

    expect(screen.getByTestId('automation-run-earlier-missed').textContent).toContain('2')
    expect(screen.getByTestId('automation-run-row-earlier-missed').textContent).toContain('2')
    expect(screen.getByTestId('chat-automation-trial-badge')).toBeTruthy()
    expect(screen.getByTestId('chat-automation-earlier-missed').textContent).toContain('2')

    const acceptButtons = screen.getAllByTestId('automation-trial-accept-btn')
    expect(acceptButtons.length).toBeGreaterThanOrEqual(3)
    fireEvent.click(acceptButtons[0]!)
    expect(onAccept).toHaveBeenCalledTimes(1)

    // Clicking Accept inside the Chat Result Row calls automation.trial.accept RPC!
    fireEvent.click(acceptButtons.at(-1)!)
    await waitFor(() => expect(rpcMocks.acceptTrial).toHaveBeenCalledWith({ kind: 'local' }, 'a1'))
  })
})
