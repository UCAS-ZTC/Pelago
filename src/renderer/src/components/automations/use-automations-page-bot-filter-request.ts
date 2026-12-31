import { useEffect } from 'react'
import { useAppStore } from '@/store/index'
import type { AutomationHostFilter } from '../../../../shared/automations/ownership/automation-host-filter'
import { botListFilter } from './listing/automation-list-view'
import { showAutomationsRunsRequest } from './overview/automatic-work-requests'
import type { AutomationsPageLocalState } from './use-automations-page-local-state'
import type { AutomationsPageNavigation } from './automations-page-navigation'

/** Apply a bot's "All N automations" or Home's "All results" deep-link request on the Automations page. */
export function useAutomationsPageBotFilterRequest({
  local,
  navigation,
  selectHost
}: {
  local: Pick<AutomationsPageLocalState, 'setListFilter' | 'setListSearchQuery'>
  navigation: Pick<AutomationsPageNavigation, 'showList'> &
    Partial<Pick<AutomationsPageNavigation, 'showRuns'>>
  selectHost: (filter: AutomationHostFilter) => void
}): void {
  const request = useAppStore((s) => s.automationsPageBotFilterRequest)
  const { setListFilter, setListSearchQuery } = local
  const { showList, showRuns } = navigation
  useEffect(() => {
    if (!request) {
      return
    }
    // Cleared at once, so a later run of this effect (new deps) finds nothing to apply.
    useAppStore.getState().setAutomationsPageBotFilterRequest(null)
    setListFilter(botListFilter(request))
    setListSearchQuery('')
    showList()
    // The stored choice, not the effective one: a host dropped from the catalog may come back.
    if (useAppStore.getState().automationHostFilter.kind !== 'all') {
      selectHost({ kind: 'all' })
    }
  }, [request, setListFilter, setListSearchQuery, showList, selectHost])

  useEffect(() => {
    if (!showRuns) {
      return
    }
    return showAutomationsRunsRequest.listen(() => {
      if (useAppStore.getState().automationHostFilter.kind !== 'all') {
        selectHost({ kind: 'all' })
      }
      showRuns()
    })
  }, [selectHost, showRuns])
}
