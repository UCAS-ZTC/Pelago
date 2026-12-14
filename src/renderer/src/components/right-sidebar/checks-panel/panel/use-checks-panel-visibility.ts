import {
  usePelagoIdeDedicatedEditorActive,
  usePelagoIdeLayout
} from '@/pelago-shell/pelago-ide-layout-store'
import { useAppStore } from '@/store/index'

/** Tracks checks panel visibility across classic right sidebar and Engineering Mode bottom dock. */
export function useChecksPanelVisibility(isVisibleOverride?: boolean): {
  rightSidebarOpen: boolean
  rightSidebarTab: ReturnType<typeof useAppStore.getState>['rightSidebarTab']
  isPanelVisible: boolean
} {
  const rightSidebarOpen = useAppStore((s) => s.rightSidebarOpen)
  const rightSidebarTab = useAppStore((s) => s.rightSidebarTab)
  const ideLayout = usePelagoIdeLayout()
  const ideWorkspaceActive = usePelagoIdeDedicatedEditorActive()
  const isIdeChecksVisible =
    ideWorkspaceActive && ideLayout.bottomOpen && ideLayout.bottomTab === 'checks'
  const isPanelVisible =
    isVisibleOverride ?? ((rightSidebarOpen && rightSidebarTab === 'checks') || isIdeChecksVisible)

  return { rightSidebarOpen, rightSidebarTab, isPanelVisible }
}
