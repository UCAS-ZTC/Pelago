// Opens Model Routing Center from anywhere, leaving Settings through its discard check.
import { navigateFromRail } from '@/components/app-rail/app-rail-navigation'
import { useAppStore } from '@/store/index'

export function openModelRoutingCenter(): void {
  navigateFromRail(() => {
    const store = useAppStore.getState()
    if (store.activeView === 'settings') {
      store.closeSettingsPage()
    }
    store.openZtcDashboardPage('shared', { sharedTab: 'models' })
  })
}
