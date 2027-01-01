// Opens a page of the company window from anywhere: out of Settings through its discard check, out of the
// engineering view, which does not show these pages.
import { getEffectivePelagoWorkspaceTier } from '@/app-shell/appearance/pelago-experience-mode-store'
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { switchPelagoWorkspaceTier } from '@/pelago-shell/pelago-mode-workspace-memory'
import { useAppStore } from '@/store/index'

type StoreState = ReturnType<typeof useAppStore.getState>

export function openCompanyPage(open: (state: StoreState) => void): void {
  navigateFromRail(() => {
    if (getEffectivePelagoWorkspaceTier() !== 'simple') {
      switchPelagoWorkspaceTier('simple', { exitZen: true, skipRestore: true })
    }
    const state = useAppStore.getState()
    if (state.activeView === 'settings') {
      state.closeSettingsPage()
    }
    open(useAppStore.getState())
  })
}
