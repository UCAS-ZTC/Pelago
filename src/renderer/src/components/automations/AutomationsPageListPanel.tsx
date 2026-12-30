import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { RailPageHeader, RailPageRefreshButton } from '@/components/rail-page/RailPageHeader'
import { PelagoBriefingScheduleDialog } from '@/components/ztc-dashboard/PelagoBriefingScheduleDialog'
import { useBots } from '@/lib/bot-catalog'
import { ownBotHost } from '@/lib/bot-hosts'
import React, { useMemo, useState } from 'react'
import type { AutomationsPageController } from './use-automations-page-controller'
import { AutomationsListPanel } from './listing/AutomationsListPanel'
import { AutomationsPageSkeleton } from './AutomationsPageSkeleton'
import { nextAutomationListSort } from './listing/automation-list-view'
import { ExternalAutomationUncheckedHostsLine } from './external/ExternalAutomationUncheckedHostsLine'
import { externalAutomationScopeKey } from './external/external-automation-scope-keys'
import { AutomaticWorkSections, matchesSearch } from './overview/AutomaticWorkSections'
import { AutomationsCreateMenu } from './overview/AutomationsCreateMenu'
import { AutomationsWhichWayGuide } from './overview/AutomationsWhichWayGuide'
import { OneTimeRemindersSection } from './overview/OneTimeRemindersSection'
import {
  buildOneTimeReminderItems,
  matchesOneTimeReminderSearch
} from './overview/one-time-reminders'
import { automaticWorkCount, type AutomaticWork } from './overview/use-automatic-work'
import { AutomationEmergencyStopHeaderButton } from './emergency-stop/AutomationEmergencyStopHeaderButton'
import type { UseAutomationEmergencyStopResult } from './emergency-stop/use-automation-emergency-stop'

export function AutomationsPageListPanel({
  loadingList,
  title,
  count,
  tabs,
  notice,
  controller,
  work,
  emergencyStop,
  onOpenDetail
}: {
  loadingList: boolean
  title: string
  count: number | null
  tabs: React.ReactNode
  notice: React.ReactNode
  controller: AutomationsPageController
  work: AutomaticWork
  emergencyStop?: UseAutomationEmergencyStopResult
  onOpenDetail: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const bots = useBots()
  const [ownTarget] = useState(() => ownBotHost().target)
  const newAutomationLabel = t(
    'auto.components.automations.AutomationsPage.newAutomation',
    'New Automation'
  )
  const {
    store,
    local,
    list,
    destination,
    pageRefresh,
    runActions,
    editorActions,
    managementActions,
    externalActions,
    presentation
  } = controller
  const {
    projectHostSetups,
    repoMap,
    worktreeMap,
    sshConnectionStates,
    sshStateByEnvironment,
    runtimeStatusByEnvironmentId
  } = store
  const {
    listSearchQuery,
    setListSearchQuery,
    listFilter,
    setListFilter,
    relativeNow,
    externalActionKey,
    setActivePaneTab,
    isLoading
  } = local
  const {
    hostCatalog,
    hasListItems,
    hasFilteredListItems,
    isListSearchQueryTooLarge,
    selectedRow,
    searchCounts
  } = list
  const onListFilterChange = (next: typeof listFilter): void => {
    setListFilter(next)
    if ((next.hostStableKeys?.length ?? 0) > 0 && hostCatalog.resolution.effective.kind !== 'all') {
      hostCatalog.selectHost({ kind: 'all' })
    }
  }
  const { briefing } = work.settings
  const allReminders = useMemo(
    () => buildOneTimeReminderItems(list.visibleRows, bots, relativeNow, { t, intlLocale }),
    [bots, intlLocale, list.visibleRows, relativeNow, t]
  )
  const visibleReminders = useMemo(
    () => allReminders.filter((item) => matchesOneTimeReminderSearch(item, listSearchQuery)),
    [allReminders, listSearchQuery]
  )
  const hasAutomaticWork =
    hasListItems || allReminders.length > 0 || automaticWorkCount(work) > 0
  const moreWorkFound =
    !listSearchQuery.trim() ||
    [...work.workflows, ...work.rules, ...work.briefings].some((row) =>
      matchesSearch(row, listSearchQuery)
    )
  return (
    <>
      <RailPageHeader
        title={title}
        count={count}
        actions={
          loadingList ? undefined : (
            <>
              {emergencyStop ? (
                <AutomationEmergencyStopHeaderButton controller={emergencyStop} />
              ) : null}
              <RailPageRefreshButton
                label={t(
                  'auto.components.automations.AutomationsPage.19a6e30eae',
                  'Refresh automations'
                )}
                busy={isLoading}
                onRefresh={() => {
                  hostCatalog.refreshHosts()
                  void pageRefresh.refresh()
                  work.refresh()
                  void emergencyStop?.refresh()
                }}
              />
              <AutomationsCreateMenu
                label={newAutomationLabel}
                canCreateTask={destination.canCreateAutomation}
                onCreateTask={() => editorActions.openCreateDialog()}
                onOpenBriefings={() => work.setBriefingOpen(true)}
              />
            </>
          )
        }
      />
      {loadingList ? (
        <AutomationsPageSkeleton tabs={tabs} notice={notice} />
      ) : (
        <AutomationsListPanel
          tabs={tabs}
          notice={notice}
          guide={
            <AutomationsWhichWayGuide
              hasAutomaticWork={hasAutomaticWork}
              canCreateTask={destination.canCreateAutomation}
              onCreateTask={() => editorActions.openCreateDialog()}
            />
          }
          hasListItems={hasListItems}
          hasFilteredListItems={hasFilteredListItems}
          listSearchQuery={listSearchQuery}
          isListSearchQueryTooLarge={isListSearchQueryTooLarge}
          onListSearchQueryChange={setListSearchQuery}
          listFilter={listFilter}
          onListFilterChange={onListFilterChange}
          searchCounts={searchCounts}
          hostCatalog={hostCatalog}
          uncheckedHostsLine={(focusFallbackRef) => (
            <ExternalAutomationUncheckedHostsLine
              summary={list.externalManagersUnchecked}
              focusFallbackRef={focusFallbackRef}
              onRetry={() => {
                for (const host of list.externalManagersUnchecked?.hosts ?? []) {
                  if (host.entry) {
                    hostCatalog.recover('retry', host.entry)
                  }
                }
                void pageRefresh.refresh({
                  refreshExternalScopeKeys: list.scopedExternal.failures.map((failure) =>
                    externalAutomationScopeKey(failure.scope)
                  )
                })
              }}
            />
          )}
          onSelectHost={hostCatalog.selectHost}
          onRecoverHost={(action, entry) => {
            hostCatalog.recover(action, entry)
            if (action === 'retry') {
              void pageRefresh.refresh()
            }
          }}
          sortedListItems={list.sortedListItems}
          listSort={local.listSort}
          onListSortChange={(field) =>
            local.setListSort(nextAutomationListSort(local.listSort, field))
          }
          selectedRowKey={selectedRow?.key ?? null}
          selectedExternalKey={local.selectedExternalKey}
          relativeNow={relativeNow}
          repoMap={repoMap}
          worktreeMap={worktreeMap}
          repoForRow={store.repoForRow}
          worktreeForRow={store.worktreeForRow}
          projectHostSetups={projectHostSetups}
          sshConnectionStates={sshConnectionStates}
          sshStateByEnvironment={sshStateByEnvironment}
          runtimeStatusByEnvironmentId={runtimeStatusByEnvironmentId}
          hostTargetFor={destination.automationHostTargetFor}
          hostLabelById={presentation.hostLabelById}
          isActionEnabled={destination.isAutomationRowActionEnabled}
          needsMigration={(row) => !!destination.rowRecoveryHost(row.key)?.servedBy}
          externalActionKey={externalActionKey}
          selectAutomationRow={list.selectAutomationRow}
          selectExternalKey={local.selectExternalKey}
          setActivePaneTab={setActivePaneTab}
          runNow={(row) => void runActions.runNow(row)}
          openEditDialog={(row) => void editorActions.openEditDialog(row)}
          toggleAutomation={(row) => void managementActions.toggleAutomation(row)}
          reviewSkippedSetup={managementActions.reviewSkippedSetup}
          requestDeleteAutomation={managementActions.requestDeleteAutomation}
          requestExternalAction={externalActions.requestExternalAction}
          openCreateDialog={editorActions.openCreateDialog}
          onOpenDetail={onOpenDetail}
          onRefreshAfterMerge={() => pageRefresh.refresh()}
          reminders={
            visibleReminders.length > 0
              ? ({ showHost, withHeader, isFirst }) => (
                  <OneTimeRemindersSection
                    items={visibleReminders}
                    now={relativeNow}
                    showHost={showHost}
                    withHeader={withHeader}
                    isFirst={isFirst}
                    canCancel={(row) => destination.isAutomationRowActionEnabled(row, 'delete')}
                    onCancel={managementActions.requestDeleteAutomation}
                  />
                )
              : null
          }
          moreWork={
            moreWorkFound
              ? ({ showHost, withHeader }) => (
                  <AutomaticWorkSections
                    work={work}
                    query={listSearchQuery}
                    now={relativeNow}
                    showHost={showHost}
                    withHeader={withHeader}
                  />
                )
              : null
          }
        />
      )}
      {briefing ? (
        <PelagoBriefingScheduleDialog
          open={work.briefingOpen}
          target={ownTarget}
          initialMode={briefing.mode}
          initialSchedule={briefing.schedule}
          offline={false}
          onClose={() => work.setBriefingOpen(false)}
          onSaved={work.settings.refresh}
        />
      ) : null}
    </>
  )
}
