// Two parts of Settings have a page of their own that holds more; who looks for them is taken there.
import { ownBotHost } from '@/lib/bot-hosts'
import { openConnectedToolsPage } from './open-connected-tools-page'
import { openModelRoutingCenter } from './open-model-routing-center'

/** True when the section has a whole page, which is then opened. */
export function openWholePageOfSection(sectionId: string): boolean {
  if (sectionId === 'models') {
    openModelRoutingCenter()
    return true
  }
  if (sectionId === 'mcp-servers') {
    openConnectedToolsPage(ownBotHost().target)
    return true
  }
  return false
}
