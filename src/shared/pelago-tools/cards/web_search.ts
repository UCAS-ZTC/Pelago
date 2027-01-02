import { SHARED_APPROVAL_SPECS } from '../shared-approval-specs'
import type { PelagoToolSharedCard } from '../tool-card-types'

export const WEB_SEARCH_SHARED_CARD = {
  name: 'web_search',
  command: 'bot web search',
  employeeTool: true,
  readOnly: true,
  approval: SHARED_APPROVAL_SPECS.web_access,
  display: {
    iconCategory: 'webSearch',
    activityName: 'Web Search',
    toolWords: {
      key: 'pelago.toolWords.webSearch',
      defaultValue: 'Search the web'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
