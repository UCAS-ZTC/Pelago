// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AutomationsListPanel } from './AutomationsListPanel'
import type { AutomationsListPanelProps } from './automations-list-panel-props'

vi.mock('./AutomationListToolbar', () => ({
  AutomationListToolbar: () => <div data-testid="list-toolbar" />
}))
vi.mock('./AutomationListTableHeader', () => ({
  AutomationListTableHeader: () => <div data-testid="table-header" />
}))
vi.mock('./AutomationListGroupSection', () => ({
  AutomationListGroupSection: () => <div data-testid="group-section" />
}))
vi.mock('./AutomationDuplicateMergeBanner', () => ({
  AutomationDuplicateMergeBanner: () => null
}))
vi.mock('./AutomationsTodaySummaryBar', () => ({
  AutomationsTodaySummaryBar: () => null
}))
vi.mock('../hosts/AutomationHostFilterNotice', () => ({
  AutomationHostFilterNotice: () => null,
  AutomationHostLoadSummary: () => null
}))
vi.mock('./use-automation-list-groups', () => ({
  useAutomationListGroups: () => ({
    groups: [{ id: 'g1', label: 'Tasks', items: [] }],
    showHost: false,
    orderedItems: []
  })
}))
vi.mock('./AutomationListEmptyView', () => ({
  AutomationListEmptyView: () => <div data-testid="automation-empty-view">Host unreachable</div>
}))

function makeProps(overrides: Partial<AutomationsListPanelProps> = {}): AutomationsListPanelProps {
  return {
    tabs: <div />,
    notice: null,
    moreWork: null,
    hasListItems: true,
    hasFilteredListItems: true,
    listSearchQuery: '',
    isListSearchQueryTooLarge: false,
    onListSearchQueryChange: vi.fn(),
    listFilter: { status: 'all', lastRun: 'all', agentIds: [], bot: null, hostStableKeys: [] },
    onListFilterChange: vi.fn(),
    searchCounts: {
      hostRowCount: 0,
      visibleRowCount: 0,
      searchActive: false
    },
    hostCatalog: {
      entries: [],
      resolution: {
        effective: { kind: 'all' },
        entry: null,
        notice: null,
        emptyState: { kind: 'host-error', hostLabel: 'Server A', message: 'Offline' }
      },
      rows: { capturedOwners: new Map(), todaySummary: null },
      loadCounts: { loading: 0, loaded: 0, failed: 1, total: 1 }
    } as never,
    uncheckedHostsLine: () => null,
    onSelectHost: vi.fn(),
    onRecoverHost: vi.fn(),
    sortedListItems: [],
    listSort: { field: 'name', direction: 'asc' },
    onListSortChange: vi.fn(),
    selectedRowKey: null,
    selectedExternalKey: null,
    relativeNow: Date.now(),
    repoMap: new Map(),
    worktreeMap: new Map(),
    repoForRow: () => undefined,
    worktreeForRow: () => undefined,
    projectHostSetups: [],
    sshConnectionStates: new Map(),
    sshStateByEnvironment: new Map(),
    runtimeStatusByEnvironmentId: new Map(),
    hostTargetFor: () => ({ kind: 'local' }),
    hostLabelById: new Map(),
    isActionEnabled: () => true,
    needsMigration: () => false,
    externalActionKey: null,
    selectAutomationRow: vi.fn(),
    selectExternalKey: vi.fn(),
    setActivePaneTab: vi.fn(),
    runNow: vi.fn(),
    openEditDialog: vi.fn(),
    toggleAutomation: vi.fn(),
    reviewSkippedSetup: vi.fn(),
    requestDeleteAutomation: vi.fn(),
    requestExternalAction: vi.fn(),
    openCreateDialog: vi.fn(),
    onOpenDetail: vi.fn(),
    onRefreshAfterMerge: vi.fn(),
    ...overrides
  }
}

afterEach(() => {
  cleanup()
})

describe('AutomationsListPanel table width fitting and host-error empty state visibility', () => {
  it('uses min-w-full w-fit on the table container so wide columns stay aligned during horizontal scroll', () => {
    render(
      <TooltipProvider>
        <AutomationsListPanel {...makeProps({ hasFilteredListItems: true })} />
      </TooltipProvider>
    )
    const tableWrapper = screen.getByTestId('table-header').parentElement
    const classes = (tableWrapper?.className ?? '').split(/\s+/)
    expect(classes).toContain('min-w-full')
    expect(classes).toContain('w-fit')
    expect(classes).not.toContain('w-full')
  })

  it('keeps host error empty view visible during search even when reminders or moreWork exist', () => {
    render(
      <TooltipProvider>
        <AutomationsListPanel
          {...makeProps({
            hasFilteredListItems: false,
            listSearchQuery: 'deploy',
            searchCounts: {
              hostRowCount: 0,
              visibleRowCount: 0,
              searchActive: true
            },
            hostCatalog: {
              entries: [],
              resolution: {
                effective: {
                  kind: 'host',
                  host: {
                    authority: { kind: 'runtime', environmentId: 's1' },
                    selector: { kind: 'self' }
                  }
                },
                entry: {
                  stableKey: 'v1:runtime:s1:self',
                  label: 'Server A',
                  status: 'error',
                  authorityHealth: 'unavailable',
                  error: 'Connection refused'
                },
                notice: null
              },
              rows: { capturedOwners: new Map(), todaySummary: null },
              loadCounts: { loading: 0, loaded: 0, failed: 1, total: 1 }
            } as never,
            reminders: () => <div data-testid="reminders-section">Reminder</div>
          })}
        />
      </TooltipProvider>
    )

    expect(screen.getByTestId('automation-empty-view')).toBeTruthy()
  })
})
