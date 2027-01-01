import React, { useRef } from 'react'
import { RailPageBody, RAIL_PAGE_GUTTER_X, RailPageScroll } from '@/components/rail-page/RailPage'
import { RailPageToolbar } from '@/components/rail-page/RailPageToolbar'
import type { AutomationRun } from '../../../../../shared/automations/history/automation-run'
import {
  createAutomationListEnterHandler,
  getAutomationListArrowNavigationTarget,
  type AutomationListArrowKey
} from './automation-list-keyboard-navigation'
import { AutomationListFilterPills } from './AutomationListFilterMenu'
import { isAutomationListFilterActive } from './automation-list-view'
import { automationHostFilterStableKey } from '../../../../../shared/automations/ownership/automation-host-filter'
import { AutomationListLocalRow } from './AutomationListLocalRow'
import { AutomationListExternalRow } from './AutomationListExternalRow'
import {
  AutomationHostFilterNotice,
  AutomationHostLoadSummary
} from '../hosts/AutomationHostFilterNotice'
import { AutomationListEmptyView } from './AutomationListEmptyView'
import {
  offersAutomationTemplates,
  resolveAutomationListEmptyState
} from './automation-list-empty-state'
import { useAutomationListFocusRecovery } from './use-automation-list-focus-recovery'
import { useTranslate } from '@/i18n/use-translate'
import { AutomationTemplateEmptyState } from '../authoring/AutomationTemplateEmptyState'
import { AutomationListTableHeader } from './AutomationListTableHeader'
import { AutomationListToolbar } from './AutomationListToolbar'
import { AutomationListGroupSection } from './AutomationListGroupSection'
import { AutomationsTodaySummaryBar } from './AutomationsTodaySummaryBar'
import { AutomationDuplicateMergeBanner } from './AutomationDuplicateMergeBanner'
import { useAutomationListGroups } from './use-automation-list-groups'
import type { AutomationsListPanelProps } from './automations-list-panel-props'

export type { AutomationsListPanelProps } from './automations-list-panel-props'

const EMPTY_AUTOMATION_RUNS: ReadonlyMap<string, AutomationRun> = new Map()

export function AutomationsListPanel(props: AutomationsListPanelProps): React.JSX.Element {
  const t = useTranslate()
  const {
    tabs,
    notice,
    guide = null,
    hasListItems,
    hasFilteredListItems,
    listSearchQuery,
    isListSearchQueryTooLarge,
    onListSearchQueryChange,
    listFilter,
    onListFilterChange,
    searchCounts,
    hostCatalog,
    uncheckedHostsLine,
    onSelectHost,
    onRecoverHost,
    sortedListItems,
    listSort,
    onListSortChange,
    selectedRowKey,
    selectedExternalKey,
    relativeNow,
    repoMap,
    worktreeMap,
    repoForRow,
    worktreeForRow,
    projectHostSetups,
    sshConnectionStates,
    sshStateByEnvironment,
    runtimeStatusByEnvironmentId,
    hostTargetFor,
    hostLabelById,
    isActionEnabled,
    needsMigration,
    externalActionKey,
    selectAutomationRow,
    selectExternalKey,
    setActivePaneTab,
    runNow,
    openEditDialog,
    toggleAutomation,
    reviewSkippedSetup,
    requestDeleteAutomation,
    requestExternalAction,
    openCreateDialog,
    onOpenDetail,
    onRefreshAfterMerge,
    reminders = null,
    moreWork
  } = props
  const listRef = useRef<HTMLDivElement>(null)
  // Use the Filters toolbar as focus fallback now that it owns host controls.
  const toolbarRef = useRef<HTMLDivElement>(null)
  const pendingKeyboardScrollRef = useRef(false)
  const { groups, showHost, orderedItems } = useAutomationListGroups({
    sortedListItems,
    needsMigration,
    repoForRow,
    repoMap,
    hostLabelById
  })
  const rowKeys = React.useMemo(
    () => orderedItems.filter((item) => item.kind === 'local').map((item) => item.id),
    [orderedItems]
  )
  const visibleItems = React.useMemo(
    () => orderedItems.map((item) => ({ kind: item.kind, id: item.id })),
    [orderedItems]
  )
  useAutomationListFocusRecovery({
    rowKeys,
    containerRef: listRef,
    fallbackRef: toolbarRef
  })
  const handleSearchArrowNavigate = React.useCallback(
    (key: AutomationListArrowKey) => {
      const next = getAutomationListArrowNavigationTarget({
        items: visibleItems,
        selectedId: selectedRowKey,
        selectedExternalKey,
        key
      })
      if (!next) {
        return
      }
      const alreadySelected =
        next.kind === 'local'
          ? selectedExternalKey === null && selectedRowKey === next.id
          : selectedExternalKey === next.id
      if (alreadySelected) {
        listRef.current
          ?.querySelector('[data-current="true"]')
          ?.scrollIntoView({ block: 'nearest' })
        return
      }
      pendingKeyboardScrollRef.current = true
      if (next.kind === 'local') {
        selectExternalKey(null)
        selectAutomationRow(next.id)
      } else {
        selectAutomationRow(null)
        selectExternalKey(next.id)
        setActivePaneTab('overview')
      }
    },
    [
      selectAutomationRow,
      selectExternalKey,
      selectedExternalKey,
      selectedRowKey,
      setActivePaneTab,
      visibleItems
    ]
  )
  const handleSearchEnter = createAutomationListEnterHandler({
    items: visibleItems,
    selectedId: selectedRowKey,
    selectedExternalKey,
    selectAutomationRow,
    selectExternalKey,
    setActivePaneTab,
    onOpenDetail
  })
  React.useEffect(() => {
    if (!pendingKeyboardScrollRef.current) {
      return
    }
    pendingKeyboardScrollRef.current = false
    listRef.current?.querySelector('[data-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [selectedExternalKey, selectedRowKey])
  const listFilterActive = isAutomationListFilterActive(listFilter)
  // A leftover single-host query scope from before hosts moved into the Filters menu.
  const legacyScopeStableKey = automationHostFilterStableKey(hostCatalog.resolution.effective)
  const menuHostKeys = listFilter.hostStableKeys ?? []
  const selectedHostLabel =
    menuHostKeys.length > 0
      ? menuHostKeys
          .map(
            (stableKey) =>
              hostCatalog.entries.find((entry) => entry.stableKey === stableKey)?.label ?? stableKey
          )
          .join(', ')
      : legacyScopeStableKey === null
        ? null
        : (hostCatalog.resolution.entry?.label ??
          t('auto.components.automations.hostPicker.loadingHost', 'Loading host…'))
  const localAutomations = React.useMemo(
    () =>
      sortedListItems
        .filter((item): item is Extract<typeof item, { kind: 'local' }> => item.kind === 'local')
        .map((item) => item.row.automation),
    [sortedListItems]
  )
  const localRowById = React.useMemo(() => {
    const map = new Map<string, Extract<(typeof sortedListItems)[number], { kind: 'local' }>['row']>()
    for (const item of sortedListItems) {
      if (item.kind === 'local') {
        map.set(item.row.automation.id, item.row)
      }
    }
    return map
  }, [sortedListItems])
  const emptyStateInput = {
    resolution: hostCatalog.resolution,
    ...searchCounts,
    filterActive: listFilterActive
  }
  const emptyState = resolveAutomationListEmptyState(emptyStateInput, t)
  const rowProps = {
    capturedOwners: hostCatalog.rows.capturedOwners,
    selectedRowKey,
    isSelectedLocal: selectedExternalKey === null,
    lastRunByAutomationId: EMPTY_AUTOMATION_RUNS,
    relativeNow,
    repoMap,
    worktreeMap,
    repoForRow,
    worktreeForRow,
    projectHostSetups,
    sshConnectionStates,
    sshStateByEnvironment,
    runtimeStatusByEnvironmentId,
    hostTargetFor,
    hostLabelById,
    isActionEnabled,
    needsMigration,
    showHost,
    onSelect: (rowKey: string) => {
      selectExternalKey(null)
      selectAutomationRow(rowKey)
      onOpenDetail()
    },
    onRunNow: runNow,
    onEdit: openEditDialog,
    onToggle: toggleAutomation,
    onDelete: requestDeleteAutomation,
    onReviewSetup: reviewSkippedSetup
  }

  return (
    <>
      <RailPageToolbar
        start={tabs}
        endRef={toolbarRef}
        end={
          <AutomationListToolbar
            listSearchQuery={listSearchQuery}
            isListSearchQueryTooLarge={isListSearchQueryTooLarge}
            onListSearchQueryChange={onListSearchQueryChange}
            onSearchArrowNavigate={handleSearchArrowNavigate}
            onSearchEnter={handleSearchEnter}
            listFilter={listFilter}
            onListFilterChange={onListFilterChange}
            hostEntries={hostCatalog.entries}
          />
        }
      />
      <div className={RAIL_PAGE_GUTTER_X}>
        {notice}
        {listFilterActive || legacyScopeStableKey !== null ? (
          <div className="flex flex-wrap items-center gap-1.5 py-2">
            <AutomationListFilterPills
              filter={listFilter}
              onChange={onListFilterChange}
              hostLabel={selectedHostLabel}
              onClearHost={() => {
                onListFilterChange({ ...listFilter, hostStableKeys: [] })
                onSelectHost({ kind: 'all' })
              }}
            />
          </div>
        ) : null}
        <AutomationHostFilterNotice
          resolution={hostCatalog.resolution}
          onRecover={(action) => onRecoverHost(action)}
          className="mb-2"
        />
        <AutomationHostLoadSummary {...hostCatalog.loadCounts} />
        <AutomationsTodaySummaryBar summary={hostCatalog.rows.todaySummary ?? null} />
        <AutomationDuplicateMergeBanner
          automations={localAutomations}
          hostTargetForAutomation={(automation) => {
            const row = localRowById.get(automation.id)
            return (row ? hostTargetFor(row) : null) ?? { kind: 'local' }
          }}
          onMergedOrUndone={onRefreshAfterMerge}
        />
        {uncheckedHostsLine(toolbarRef)}
        {guide}
      </div>
      <RailPageBody>
        <RailPageScroll
          ref={listRef}
          data-contextual-tour-target="automations-list"
          className="scrollbar-sleek min-h-0 flex-1 overflow-auto"
        >
          {hasFilteredListItems ? (
            <div className="min-w-full w-fit">
              <AutomationListTableHeader
                sort={listSort}
                onSort={onListSortChange}
                showHost={showHost}
              />
              {listFilterActive ? null : reminders?.({ showHost, withHeader: false, isFirst: true })}
              {groups.map((group, groupIndex) => (
                <AutomationListGroupSection
                  key={group.id}
                  group={group}
                  isFirst={groupIndex === 0 && (listFilterActive || !reminders)}
                  renderItem={(item) =>
                    item.kind === 'local' ? (
                      <AutomationListLocalRow key={item.id} {...rowProps} row={item.row} />
                    ) : (
                      <AutomationListExternalRow
                        key={item.id}
                        entry={item.entry}
                        showHost={showHost}
                        selectedExternalKey={selectedExternalKey}
                        relativeNow={relativeNow}
                        sshConnectionStates={sshConnectionStates}
                        externalActionKey={externalActionKey}
                        onSelect={(entryKey) => {
                          selectAutomationRow(null)
                          selectExternalKey(entryKey)
                          setActivePaneTab('overview')
                          onOpenDetail()
                        }}
                        onRequestAction={requestExternalAction}
                      />
                    )
                  }
                />
              ))}
            </div>
          ) : (
            <>
              {listFilterActive ? null : reminders?.({ showHost, withHeader: true, isFirst: true })}
              {listSearchQuery.trim() &&
              (moreWork || reminders) &&
              !listFilterActive &&
              (emptyState.kind === 'search-no-match' ||
                emptyState.kind === 'host-empty' ||
                emptyState.kind === 'all-hosts-empty') ? null : (
                <AutomationListEmptyView
                  {...emptyStateInput}
                  onRecover={(action) => onRecoverHost(action)}
                />
              )}
            </>
          )}

          {offersAutomationTemplates(emptyState, hasListItems) ? (
            <AutomationTemplateEmptyState onOpenCreate={openCreateDialog} />
          ) : null}
          {listFilterActive
            ? null
            : moreWork?.({ showHost, withHeader: !hasFilteredListItems && !reminders })}
        </RailPageScroll>
      </RailPageBody>
    </>
  )
}
