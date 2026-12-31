// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { AutomationListRow } from './listing/automation-list-row-identity'
import type { AutomationsPageController } from './use-automations-page-controller'
import { AutomationsPageSurface } from './AutomationsPageSurface'

const mocks = vi.hoisted(() => ({
  receivedRows: [] as readonly AutomationListRow[],
  surfaceLoading: true
}))

vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => []
}))
vi.mock('./overview/use-automatic-work', () => ({
  useAutomaticWork: () => ({}),
  automaticWorkCount: () => 0
}))
vi.mock('./emergency-stop/use-automation-emergency-stop', () => ({
  useAutomationEmergencyStop: () => ({
    stopped: false,
    loading: false,
    refresh: vi.fn(async () => {})
  })
}))
vi.mock('./emergency-stop/AutomationEmergencyStopBanner', () => ({
  AutomationEmergencyStopBanner: () => null
}))
vi.mock('./emergency-stop/AutomationEmergencyStopHeaderButton', () => ({
  AutomationEmergencyStopHeaderButton: () => null
}))
vi.mock('./use-automations-list-chrome', () => ({
  useAutomationsListChrome: () => ({
    label: 'Automations',
    count: 2,
    tabs: () => <div data-testid="tabs" />
  })
}))
vi.mock('./use-automations-page-routing', () => ({
  useAutomationsPageRouting: () => ({ isRunNowPending: false })
}))
vi.mock('./runs/use-automation-trial-actions', () => ({
  useAutomationTrialActions: () => ({ controlsFor: () => null })
}))
vi.mock('./AutomationsPageEditorDialog', () => ({
  AutomationsPageEditorDialog: () => null
}))
vi.mock('./AutomationsPageDeleteDialogs', () => ({
  AutomationsPageDeleteDialogs: () => null
}))
vi.mock('./runs/AutomationRunsDashboardSurface', async (orig) => {
  const React = await import('react')
  const actual = await orig<Record<string, unknown>>()
  return {
    ...actual,
    AutomationRunsDashboardSurface: ({
      rows,
      onLoadingChange
    }: {
      rows: readonly AutomationListRow[]
      onLoadingChange?: (loading: boolean) => void
    }) => {
      mocks.receivedRows = rows
      React.useEffect(() => {
        onLoadingChange?.(mocks.surfaceLoading)
      }, [onLoadingChange])
      return <div data-testid="runs-surface-mock" />
    }
  }
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.receivedRows = []
  mocks.surfaceLoading = true
})

afterEach(() => {
  cleanup()
})

describe('AutomationsPageSurface Runs tab refresh busy indicator and once reminder rows', () => {
  it('passes list.visibleRows (including once reminders) and binds Refresh button busy state to unified runs loading', async () => {
    const recurringRow = {
      key: 'local:a-recurring',
      automation: { id: 'a-recurring', name: 'Daily', once: false }
    } as unknown as AutomationListRow
    const onceRow = {
      key: 'local:a-once',
      automation: { id: 'a-once', name: 'One-time Reminder', once: true }
    } as unknown as AutomationListRow

    const controller = {
      store: {
        repoMap: new Map(),
        setPendingAutomationRunNavigation: vi.fn(),
        pendingAutomationRunNavigation: null,
        repoForRow: () => undefined
      },
      local: {
        deleteTarget: null,
        overlapConfirmTarget: null,
        dontAskDeleteAgain: false,
        deleteConfirmButtonRef: { current: null },
        setDeleteTarget: vi.fn(),
        setOverlapConfirmTarget: vi.fn(),
        setDontAskDeleteAgain: vi.fn(),
        externalDeleteTarget: null,
        externalDeleteConfirmButtonRef: { current: null },
        setExternalDeleteTarget: vi.fn(),
        relativeNow: Date.now(),
        externalActionKey: null,
        activePaneTab: 'overview',
        setSelectedAutomationRunPageId: vi.fn(),
        setSelectedAutomationRuns: vi.fn(),
        setRunHistoryReloadToken: vi.fn(),
        runHistoryReloadToken: 0,
        isDetailOpen: false,
        setIsDetailOpen: vi.fn(),
        ownerAction: null,
        setOwnerAction: vi.fn(),
        isLoading: false,
        pageView: 'runs',
        setPageView: vi.fn(),
        runNotFound: null,
        hasCompletedInitialLoad: true,
        selectedExternalKey: null,
        selectedAutomationRuns: { runs: [], notice: null }
      },
      list: {
        hostCatalog: { recover: vi.fn() },
        hasListItems: true,
        selected: null,
        selectedRow: null,
        selectedExternal: null,
        listedRows: [recurringRow],
        visibleRows: [recurringRow, onceRow],
        selectAutomationRow: vi.fn(),
        runTargetFor: () => ({ worktree: undefined }),
        scopedExternal: { loading: false }
      },
      destination: {
        automationHostTargetFor: () => ({ kind: 'local' }),
        rowRecoveryHost: () => null
      },
      setup: {
        selectedAutomationRunPage: null,
        selectedRuns: [],
        selectedRunsNotice: null
      },
      runPage: {},
      presentation: { hostLabelById: new Map() },
      pageRefresh: { refresh: vi.fn() },
      editorActions: { openEditDialog: vi.fn() },
      migrateAction: { migrateAutomation: vi.fn(), migratingRowKey: null },
      managementActions: {
        confirmDeleteAutomation: vi.fn(),
        toggleAutomation: vi.fn(),
        requestDeleteAutomation: vi.fn(),
        reviewSkippedSetup: vi.fn()
      },
      runActions: { runNow: vi.fn(), rerunAutomationRun: vi.fn() },
      externalActions: { confirmDeleteExternalAutomation: vi.fn(), requestExternalAction: vi.fn() },
      openRunWorkspace: vi.fn(),
      navigation: {
        showList: vi.fn(),
        showSelectedAutomation: vi.fn(),
        openSelectedAutomationRun: vi.fn()
      }
    } as unknown as AutomationsPageController

    render(
      <TooltipProvider>
        <AutomationsPageSurface controller={controller} />
      </TooltipProvider>
    )

    // X24: must pass visibleRows (which includes once reminders), not listedRows.
    expect(mocks.receivedRows.map((row) => row.key)).toContain('local:a-once')

    // X23: Refresh button reflects loading state (disabled + busy/spinning icon).
    const refreshBtn = screen.getByRole('button', { name: /Refresh runs/i }) as HTMLButtonElement
    await waitFor(() => {
      expect(refreshBtn.disabled).toBe(true)
    })
  })
})
