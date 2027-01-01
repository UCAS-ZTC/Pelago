// Filters dropdown menu for UnifiedRunsDashboard (Type, Employee, Outcome, optional Host, Time).
import React from 'react'
import { RailPageFilterButton } from '@/components/rail-page/RailPageToolbar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import {
  UNIFIED_RUN_KINDS,
  UNIFIED_RUN_OUTCOMES,
  UNIFIED_RUN_TIME_RANGES,
  type UnifiedRunKind,
  type UnifiedRunOutcome,
  type UnifiedRunTimeRange
} from '../../../../../shared/automations/unified-run-history'
import { unifiedRunKindLabel, unifiedRunOutcomeLabel } from './UnifiedRunOutcomeCell'
import type { UnifiedRunsFilterState } from './use-unified-runs-dashboard'
import type { UnifiedRunsHostOption } from './use-unified-runs-hosts'

function timeRangeLabel(range: UnifiedRunTimeRange, t: Translate): string {
  switch (range) {
    case 'all':
      return t('automations.unifiedRuns.time.all', 'All time')
    case 'today':
      return t('automations.unifiedRuns.time.today', 'Today')
    case '24h':
      return t('automations.unifiedRuns.time.24h', 'Last 24 hours')
    case '7d':
      return t('automations.unifiedRuns.time.7d', 'Last 7 days')
    case '30d':
      return t('automations.unifiedRuns.time.30d', 'Last 30 days')
  }
}

export function UnifiedRunsFiltersMenu({
  filters,
  activeFilterCount,
  employeeOptions,
  hostOptions,
  onFiltersChange
}: {
  filters: UnifiedRunsFilterState
  activeFilterCount: number
  employeeOptions: readonly { id: string; name: string }[]
  hostOptions: readonly UnifiedRunsHostOption[]
  onFiltersChange: (next: UnifiedRunsFilterState) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <RailPageFilterButton activeCount={activeFilterCount} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            {t('automations.unifiedRuns.filter.kind', 'Type')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup
              value={filters.kind}
              onValueChange={(value) =>
                onFiltersChange({ ...filters, kind: value as UnifiedRunKind | 'all' })
              }
            >
              <DropdownMenuRadioItem value="all">
                {t('automations.unifiedRuns.filter.allKinds', 'All types')}
              </DropdownMenuRadioItem>
              {UNIFIED_RUN_KINDS.map((kind) => (
                <DropdownMenuRadioItem key={kind} value={kind}>
                  {unifiedRunKindLabel(kind, t)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            {t('automations.unifiedRuns.filter.employee', 'Employee')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <div className="scrollbar-sleek max-h-72 overflow-y-auto">
              <DropdownMenuRadioGroup
                value={filters.botId}
                onValueChange={(value) => onFiltersChange({ ...filters, botId: value })}
              >
                <DropdownMenuRadioItem value="all">
                  {t('automations.unifiedRuns.filter.allEmployees', 'All employees')}
                </DropdownMenuRadioItem>
                {employeeOptions.map((emp) => (
                  <DropdownMenuRadioItem key={emp.id} value={emp.id}>
                    {emp.name}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </div>
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            {t('automations.unifiedRuns.filter.outcome', 'Outcome')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup
              value={filters.outcome}
              onValueChange={(value) =>
                onFiltersChange({
                  ...filters,
                  outcome: value as UnifiedRunOutcome | 'all'
                })
              }
            >
              <DropdownMenuRadioItem value="all">
                {t('automations.unifiedRuns.filter.allOutcomes', 'All outcomes')}
              </DropdownMenuRadioItem>
              {UNIFIED_RUN_OUTCOMES.map((outcome) => (
                <DropdownMenuRadioItem key={outcome} value={outcome}>
                  {unifiedRunOutcomeLabel(outcome, t)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        {hostOptions.length > 1 ? (
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              {t('automations.unifiedRuns.filter.host', 'Host')}
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <div className="scrollbar-sleek max-h-72 overflow-y-auto">
                <DropdownMenuRadioGroup
                  value={filters.hostId ?? 'all'}
                  onValueChange={(value) => onFiltersChange({ ...filters, hostId: value })}
                >
                  <DropdownMenuRadioItem value="all">
                    {t('automations.unifiedRuns.filter.allHosts', 'All hosts')}
                  </DropdownMenuRadioItem>
                  {hostOptions.map((host) => (
                    <DropdownMenuRadioItem key={host.id} value={host.id}>
                      {host.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </div>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
        ) : null}

        <DropdownMenuSeparator />

        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            {t('automations.unifiedRuns.filter.time', 'Time')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup
              value={filters.timeRange}
              onValueChange={(value) =>
                onFiltersChange({ ...filters, timeRange: value as UnifiedRunTimeRange })
              }
            >
              {UNIFIED_RUN_TIME_RANGES.map((range) => (
                <DropdownMenuRadioItem key={range} value={range}>
                  {timeRangeLabel(range, t)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
