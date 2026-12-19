import { canShowRightSidebarForView } from '@/components/right-sidebar/visibility/right-sidebar-visibility'
import { translate } from '@/i18n/i18n'
import type { AppState } from '@/store/types'

/** Why the panel is not on screen now, or null when it is the open right-sidebar tab. */
export function pluginPanelNotShownReason(
  state: Pick<AppState, 'activeView' | 'activeWorktreeId' | 'rightSidebarOpen' | 'rightSidebarTab'>,
  tabKey: string
): string | null {
  if (!canShowRightSidebarForView(state.activeView) || !state.activeWorktreeId) {
    return translate('pelago.pluginView.notShowingWorkspace', 'Pelago is not showing a workspace')
  }
  if (!state.rightSidebarOpen) {
    return translate('pelago.pluginView.rightSidebarClosed', 'the right sidebar is closed')
  }
  return state.rightSidebarTab === tabKey
    ? null
    : translate('pelago.pluginView.rightSidebarOtherTab', 'the right sidebar shows another tab')
}
