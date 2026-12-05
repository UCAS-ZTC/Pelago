import type { GlobalSettings } from '../../../../shared/settings/global-settings-types'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { selectAppRailVisible } from './app-rail-layout'

type PluginsEntrySettings = Partial<
  Pick<GlobalSettings, 'showPluginsButton' | 'experimentalAppRail'>
> | null

/** Off until checked in the rail's "…" menu; plugins are desktop-only, like Settings > Plugins. */
export function shouldShowPluginsRailPage(
  settings: PluginsEntrySettings | undefined,
  webClient = isWebClientLocation()
): boolean {
  return settings?.showPluginsButton === true && !webClient
}

/** With Pelago's unified app rail active, Plugins lives in Hub (and Settings), so the status bar omits a duplicate entry. */
export function shouldShowPluginsStatusSegment(
  _settings: PluginsEntrySettings | undefined
): boolean {
  return !selectAppRailVisible({ settings: null })
}
