// Parts of Settings that have a page of their own in the company window. Who looks for one, or follows a link into it, is
// taken there.
import { onlineProviderOfAnchor } from '@/components/tools-page/online-services-search'
import { translate } from '@/i18n/i18n'
import { noteMovedPage } from '@/pelago-shell/pelago-moved-note'
import { openModelRoutingCenter } from './open-model-routing-center'
import { openToolsPage } from './open-tools-page'
import type { SettingsNavTarget, SettingsNavigationTarget } from './settings-navigation-types'

/** True when the section has a whole page, which is then opened. Settings still holds the short form of it. */
export function openWholePageOfSection(sectionId: string): boolean {
  if (sectionId !== 'models') {
    return false
  }
  openModelRoutingCenter()
  return true
}

const FORMER_PANES: ReadonlySet<SettingsNavTarget> = new Set(['mcp-servers', 'integrations'])

/** Ids that links, notices and saved targets may still hold, although Settings has no such part any more. */
export function isFormerSettingsPane(pane: SettingsNavTarget): boolean {
  return FORMER_PANES.has(pane)
}

/** Opens the page that took over a part of Settings. */
export function openPageOfFormerSettings({
  pane,
  sectionId,
  hostScope
}: SettingsNavigationTarget): void {
  if (pane === 'mcp-servers') {
    noteMovedPage(translate('pelago.page.former.connectedTools', 'Connected tools'), 'tools')
    openToolsPage({ target: hostScope, toolId: sectionId })
  } else if (pane === 'integrations') {
    noteMovedPage(translate('pelago.page.former.integrations', 'Integrations'), 'tools')
    openToolsPage({ online: onlineProviderOfAnchor(sectionId) })
  }
}
