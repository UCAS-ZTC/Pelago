// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type * as BotCatalog from '@/lib/bot-catalog'
import type * as BotHosts from '@/lib/bot-hosts'
import { EVENT_ONLY_SCHEDULE } from '../../../../../shared/automation-event-triggers'
import type { Bot } from '../../../../../shared/bot-types'
import { AutomationDeleteDialog } from '../authoring/AutomationDeleteDialogs'
import { makeAutomation, makeAutomationListRow } from '../automations-page-fixtures'
import { AutomationsPageListPanel } from '../AutomationsPageListPanel'
import type { AutomationsPageController } from '../use-automations-page-controller'
import { EMPTY_AUTOMATION_LIST_FILTER, listedAutomationRows } from '../listing/automation-list-view'
import { buildOneTimeReminderItems } from './one-time-reminders'
import type { AutomaticWork } from './use-automatic-work'
import { validateAutomationListResponse } from '../../../../../shared/automations/ownership/automation-list-response'
import zhOverlay from '../../../../../shared/i18n/pelago-zh.json'

const mocks = vi.hoisted(() => ({
  bots: [] as Bot[],
  openBotHomeTab: vi.fn().mockResolvedValue(true),
  openBotSession: vi.fn()
}))

vi.mock('@/lib/bot-catalog', async (importOriginal) => ({
  ...(await importOriginal<typeof BotCatalog>()),
  useBots: () => mocks.bots,
  useBotsEnabled: () => true,
  openBotHomeTab: mocks.openBotHomeTab
}))
vi.mock('@/components/bots/bot-session-open', () => ({
  openBotSession: mocks.openBotSession
}))
vi.mock('@/components/ztc-dashboard/PelagoBriefingScheduleDialog', () => ({
  PelagoBriefingScheduleDialog: () => null
}))
vi.mock('@/components/bots/bot-settings-open', () => ({
  openBotSettings: vi.fn()
}))
vi.mock('@/lib/bot-hosts', async (importOriginal) => ({
  ...(await importOriginal<typeof BotHosts>()),
  ownBotHost: () => ({ target: { kind: 'local' }, hostId: 'local' })
}))

const NOW = new Date(2026, 11, 28, 22, 0, 0).getTime()
const TODAY_2330 = new Date(2026, 11, 28, 23, 30, 0).getTime()
const TOMORROW_0900 = new Date(2026, 11, 29, 9, 0, 0).getTime()
const PAST_2100 = new Date(2026, 11, 28, 21, 0, 0).getTime()

const employee = (id: string, name: string): Bot =>
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: reminder rows read only bot identity fields.
  ({ id, name, agent: 'pelago-direct', hostId: 'local', folderWorkspaceId: `fw-${id}`, paused: false }) as Bot

function makeWork(): AutomaticWork {
  return {
    workflows: [],
    rules: [],
    briefings: [],
    settings: {
      briefing: null,
      channels: [],
      memoryReview: null,
      refresh: async () => undefined
    },
    savingId: null,
    setOn: vi.fn(),
    open: vi.fn(),
    briefingOpen: false,
    setBriefingOpen: vi.fn(),
    refresh: vi.fn()
  }
}

function makeController(
  rows: ReturnType<typeof makeAutomationListRow>[],
  requestDeleteAutomation = vi.fn()
): AutomationsPageController {
  const regularRows = listedAutomationRows(rows)
  const sortedListItems = regularRows.map((row) => ({
    kind: 'local' as const,
    id: row.key,
    name: row.automation.name,
    enabled: row.automation.enabled,
    lastRunAt: null,
    lastRun: { at: null, tone: 'never' as const, statusLabel: '' },
    agentId: row.automation.agentId,
    row
  }))
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: partial controller stub for list panel rendering.
  return {
    store: {
      projectHostSetups: [],
      repoMap: new Map(),
      worktreeMap: new Map(),
      repoForRow: () => undefined,
      worktreeForRow: () => undefined,
      sshConnectionStates: new Map(),
      sshStateByEnvironment: new Map(),
      runtimeStatusByEnvironmentId: new Map()
    },
    local: {
      listSearchQuery: '',
      setListSearchQuery: vi.fn(),
      listFilter: EMPTY_AUTOMATION_LIST_FILTER,
      setListFilter: vi.fn(),
      listSort: null,
      setListSort: vi.fn(),
      selectedExternalKey: null,
      selectExternalKey: vi.fn(),
      relativeNow: NOW,
      externalActionKey: null,
      setActivePaneTab: vi.fn(),
      isLoading: false
    },
    list: {
      visibleRows: rows,
      sortedListItems,
      hasListItems: regularRows.length > 0,
      hasFilteredListItems: regularRows.length > 0,
      isListSearchQueryTooLarge: false,
      selectedRow: null,
      searchCounts: {
        hostRowCount: regularRows.length,
        visibleRowCount: regularRows.length,
        searchActive: false
      },
      hostCatalog: {
        entries: [],
        resolution: { kind: 'all', effective: { kind: 'all' }, entry: null, notice: null },
        rows: { capturedOwners: new Map(), rows, automations: rows.map((r) => r.automation), groups: [], answered: true },
        loadCounts: { loadingHostCount: 0, failedHostCount: 0, totalHostCount: 1 },
        selectHost: vi.fn(),
        recover: vi.fn(),
        refreshHosts: vi.fn()
      },
      externalManagersUnchecked: null,
      scopedExternal: { failures: [], loading: false, managers: [], reload: vi.fn() },
      selectAutomationRow: vi.fn()
    },
    destination: {
      canCreateAutomation: true,
      automationHostTargetFor: () => ({ kind: 'local' }),
      isAutomationRowActionEnabled: () => true,
      rowRecoveryHost: () => null
    },
    pageRefresh: { refresh: vi.fn() },
    runActions: { runNow: vi.fn() },
    editorActions: { openCreateDialog: vi.fn(), openEditDialog: vi.fn() },
    managementActions: {
      toggleAutomation: vi.fn(),
      reviewSkippedSetup: vi.fn(),
      requestDeleteAutomation
    },
    externalActions: { requestExternalAction: vi.fn() },
    presentation: { hostLabelById: new Map() }
  } as unknown as AutomationsPageController
}

beforeEach(() => {
  mocks.bots = [employee('ada', 'Ada'), employee('ben', 'Ben')]
  mocks.openBotHomeTab.mockReset().mockResolvedValue(true)
  mocks.openBotSession.mockReset()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('one-time reminders on the Automations overview', () => {
  it('shows waiting reminders and event waits in their own group, excludes past/fired ones, and keeps scheduled tasks separate', () => {
    const timeReminder = makeAutomationListRow({
      automation: makeAutomation({
        id: 'rem-drink',
        name: 'Drink water',
        ...EVENT_ONLY_SCHEDULE,
        once: { by: TODAY_2330 },
        bot: {
          botId: 'ada',
          runsIn: 'chat',
          chat: { sessionId: 'sess-drink', homeIfGone: true },
          resultsTo: 'chat'
        }
      })
    })
    const eventWait = makeAutomationListRow({
      automation: makeAutomation({
        id: 'wait-pr',
        name: 'PR comment check',
        ...EVENT_ONLY_SCHEDULE,
        on: [{ id: 'ev-1', source: 'github', event: 'comment' }],
        once: { by: TOMORROW_0900 },
        bot: { botId: 'ben', runsIn: 'chat', resultsTo: 'chat' }
      })
    })
    const pastReminder = makeAutomationListRow({
      automation: makeAutomation({
        id: 'rem-past',
        name: 'Already due',
        ...EVENT_ONLY_SCHEDULE,
        once: { by: PAST_2100 },
        bot: { botId: 'ada', runsIn: 'chat', resultsTo: 'chat' }
      })
    })
    const firedReminder = makeAutomationListRow({
      automation: makeAutomation({
        id: 'rem-fired',
        name: 'Already triggered',
        ...EVENT_ONLY_SCHEDULE,
        once: { by: TODAY_2330 },
        bot: { botId: 'ada', runsIn: 'chat', resultsTo: 'chat' }
      }),
      waitFired: true
    })
    const scheduledTask = makeAutomationListRow({
      automation: makeAutomation({
        id: 'sched-1',
        name: 'Daily standup'
      })
    })

    const requestDelete = vi.fn()
    render(
      <TooltipProvider>
        <AutomationsPageListPanel
          loadingList={false}
          title="Automations"
          count={1}
          tabs={null}
          notice={null}
          controller={makeController(
            [timeReminder, eventWait, pastReminder, firedReminder, scheduledTask],
            requestDelete
          )}
          work={makeWork()}
          onOpenDetail={vi.fn()}
        />
      </TooltipProvider>
    )

    const remindersGroup = screen.getByRole('group', { name: /One-time reminders/i })
    expect(within(remindersGroup).getByText('Drink water')).toBeTruthy()
    expect(within(remindersGroup).getByText('Ada')).toBeTruthy()
    expect(within(remindersGroup).getByText('PR comment check')).toBeTruthy()
    expect(within(remindersGroup).getByText('Ben')).toBeTruthy()
    expect(within(remindersGroup).getByText(/Waiting:.*latest/i)).toBeTruthy()
    expect(within(remindersGroup).queryByText('Already due')).toBeNull()
    expect(within(remindersGroup).queryByText('Already triggered')).toBeNull()
    expect(within(remindersGroup).queryByText('Daily standup')).toBeNull()

    const scheduledGroup = screen.getByRole('group', { name: /Active|Scheduled tasks/i })
    expect(within(scheduledGroup).getByText('Daily standup')).toBeTruthy()
    expect(within(scheduledGroup).queryByText('Drink water')).toBeNull()

    // Clicking a reminder's name opens the chat where it was set.
    fireEvent.click(within(remindersGroup).getByRole('button', { name: /Open chat for “Drink water”/i }))
    expect(mocks.openBotSession).toHaveBeenCalledWith(mocks.bots[0], 'sess-drink')

    fireEvent.click(within(remindersGroup).getByRole('button', { name: /Open chat for “PR comment check”/i }))
    expect(mocks.openBotHomeTab).toHaveBeenCalledWith(mocks.bots[1])

    // Clicking Cancel reuses requestDeleteAutomation (confirmation + deleteAutomationForTarget flow).
    fireEvent.click(within(remindersGroup).getByRole('button', { name: /Cancel “Drink water”/i }))
    expect(requestDelete).toHaveBeenCalledWith(timeReminder)
  })

  it('hides the One-time reminders group when no waiting reminders exist', () => {
    const scheduledTask = makeAutomationListRow({
      automation: makeAutomation({ id: 'sched-1', name: 'Daily standup' })
    })
    render(
      <TooltipProvider>
        <AutomationsPageListPanel
          loadingList={false}
          title="Automations"
          count={1}
          tabs={null}
          notice={null}
          controller={makeController([scheduledTask])}
          work={makeWork()}
          onOpenDetail={vi.fn()}
        />
      </TooltipProvider>
    )
    expect(screen.queryByRole('group', { name: /One-time reminders/i })).toBeNull()
  })

  it('preserves firedWaits from automation.list responses so triggered waits are excluded', () => {
    const reminder = makeAutomation({ id: 'rem-fired', once: { by: TODAY_2330 } })
    const validated = validateAutomationListResponse(
      {
        automations: [reminder],
        items: [{ automationId: reminder.id, selector: { kind: 'self' }, usageSummary: null }],
        firedWaits: [reminder.id]
      },
      { kind: 'self' }
    )
    expect(validated.ok).toBe(true)
    if (validated.ok) {
      expect(validated.result.firedWaits).toEqual(['rem-fired'])
    }
  })

  it('formats Chinese today/tomorrow deadlines and event-wait wording, and shows cancel copy in delete dialog', () => {
    const zhT = ((key: string, fallback: string, values?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'bots.upcoming.today': '今天 {{time}}',
        'bots.upcoming.tomorrow': '明天 {{time}}',
        'pelago.automatic.reminderWaitBy': zhOverlay.pelago.automatic.reminderWaitBy,
        'pelago.automatic.reminderWaitOnly': zhOverlay.pelago.automatic.reminderWaitOnly
      }
      const template = map[key] ?? fallback
      return template.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(values?.[k] ?? ''))
    }) as Parameters<typeof buildOneTimeReminderItems>[3]['t']

    const rows = [
      makeAutomationListRow({
        automation: makeAutomation({
          id: 'r-today',
          name: '喝水提醒',
          ...EVENT_ONLY_SCHEDULE,
          once: { by: TODAY_2330 },
          bot: { botId: 'ada', runsIn: 'chat', resultsTo: 'chat' }
        })
      }),
      makeAutomationListRow({
        automation: makeAutomation({
          id: 'r-wait',
          name: '等回复',
          ...EVENT_ONLY_SCHEDULE,
          on: [{ id: 'ev-1', source: 'github', event: 'comment' }],
          once: { by: TOMORROW_0900 },
          bot: { botId: 'ben', runsIn: 'chat', resultsTo: 'chat' }
        })
      })
    ]
    const items = buildOneTimeReminderItems(rows, mocks.bots, NOW, { t: zhT, intlLocale: 'zh' })
    expect(items).toHaveLength(2)
    expect(items[0]?.when).toMatch(/^今天 23:30$/)
    expect(items[1]?.when).toContain('最晚到 明天')
    expect(items[1]?.when).not.toMatch(/:\d{2}:\d{2}/)

    const onConfirm = vi.fn()
    render(
      <TooltipProvider>
        <AutomationDeleteDialog
          deleteTarget={rows[0]!.automation}
          dontAskDeleteAgain={false}
          confirmButtonRef={{ current: null }}
          onOpenChange={vi.fn()}
          onDontAskAgainToggle={vi.fn()}
          onCancel={vi.fn()}
          onConfirm={onConfirm}
        />
      </TooltipProvider>
    )
    expect(screen.getByRole('heading', { name: 'Cancel reminder' })).toBeTruthy()
    expect(screen.queryByText('Selected workspace')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel reminder' }))
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
