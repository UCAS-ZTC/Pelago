// Runs tab surface on the Automations page: renders the unified cross-source run history and opens existing detail pages/chats on click.
import React, { useState } from 'react'
import type { Bot } from '../../../../../shared/bot-types'
import type { AutomationListRow } from '../listing/automation-list-row-identity'
import type { AutomationsPageView } from '../automation-page-state'
import type { PendingAutomationRunNavigation } from '../../../store/slices/ui/ui-slice-contract-core'
import { openUnifiedRunItem } from './unified-runs-open'
import { UnifiedRunsDashboard } from './UnifiedRunsDashboard'
import {
  useUnifiedRunsDashboard,
  type UnifiedRunsFilterState
} from './use-unified-runs-dashboard'

const INITIAL_FILTERS: UnifiedRunsFilterState = {
  kind: 'all',
  botId: 'all',
  outcome: 'all',
  timeRange: 'all',
  query: ''
}

export function AutomationRunsDashboardSurface({
  tabs,
  notice,
  bots,
  rows,
  hostLabelById,
  reloadToken,
  setPageView,
  selectAutomationRow,
  setPendingAutomationRunNavigation,
  setIsDetailOpen
}: {
  tabs: React.ReactNode
  notice: React.ReactNode
  bots: readonly Bot[]
  rows: readonly AutomationListRow[]
  hostLabelById: ReadonlyMap<string, string>
  reloadToken: number
  setPageView: (view: AutomationsPageView) => void
  selectAutomationRow: (rowKey: string | null) => void
  setPendingAutomationRunNavigation: (navigation: PendingAutomationRunNavigation) => void
  setIsDetailOpen: (open: boolean) => void
}): React.JSX.Element {
  const [filters, setFilters] = useState<UnifiedRunsFilterState>(INITIAL_FILTERS)
  const unified = useUnifiedRunsDashboard({
    enabled: true,
    filters,
    hostLabelById,
    reloadToken
  })

  return (
    <UnifiedRunsDashboard
      tabs={tabs}
      notice={notice}
      bots={bots}
      items={unified.items}
      todaySummary={unified.todaySummary}
      sourceErrors={unified.sourceErrors}
      loading={unified.loading}
      loadingMore={unified.loadingMore}
      hasMore={unified.hasMore}
      filters={filters}
      onFiltersChange={setFilters}
      onLoadMore={unified.loadMore}
      onOpenRun={(item) =>
        openUnifiedRunItem(item, {
          bots,
          rows,
          setPageView,
          selectAutomationRow,
          setPendingAutomationRunNavigation,
          setIsDetailOpen
        })
      }
    />
  )
}
