import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { openPluginsSettings } from '@/components/settings/navigation/open-plugins-settings'
import { useAppStore } from '@/store/index'
import { activateRailDestination } from './app-rail-destinations'

/** Opens Hub's Plugins surface directly on desktop, falling back to Settings on paired web clients. */
export function openPluginsFromShortcut(): void {
  if (useAppStore.getState().settings?.pelagoCloudCompatEnabled !== true) {
    return
  }
  if (!isWebClientLocation()) {
    activateRailDestination('plugins')
    return
  }
  openPluginsSettings()
}
