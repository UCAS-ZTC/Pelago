import { ipcMain } from 'electron'
import { createTrustedIpcRegistrar } from './renderer-requests/main-renderer-sender-trust'
import { normalizeJiraQuickFilterState } from '../../shared/jira/jira-quick-filters'
import { JiraQuickFilterStateParam } from '../../shared/rpc-contract/jira/jira-quick-filter-params'
import {
  normalizeJiraSavedFilterState,
  mutateJiraSavedFilterState
} from '../../shared/jira/jira-saved-filters'
import { JiraSavedFilterMutationParam } from '../../shared/rpc-contract/jira/jira-saved-filter-params'
import type { Store } from '../persistence/loading-store/store'
import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'

export function registerUiJiraFilterHandlers(
  store: Store,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  const trustedIpc = createTrustedIpcRegistrar(ipc)
  trustedIpc.handle('ui:getJiraQuickFilters', 'main-only', () =>
    normalizeJiraQuickFilterState(store.getUI().jiraQuickFilterState)
  )
  trustedIpc.handle('ui:setJiraQuickFilters', 'main-only', (_event, input: unknown) => {
    const state = normalizeJiraQuickFilterState(JiraQuickFilterStateParam.parse(input))
    store.updateUI({ jiraQuickFilterState: state })
    return state
  })
  trustedIpc.handle('ui:getJiraSavedFilters', 'main-only', () =>
    normalizeJiraSavedFilterState(store.getUI().jiraSavedFilterState)
  )
  trustedIpc.handle('ui:mutateJiraSavedFilters', 'main-only', (_event, input: unknown) => {
    const mutation = JiraSavedFilterMutationParam.parse(input)
    const state = mutateJiraSavedFilterState(store.getUI().jiraSavedFilterState, mutation)
    store.updateUI({ jiraSavedFilterState: state })
    return state
  })
}
