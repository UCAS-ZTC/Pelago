import type { PelagoToolSharedCard } from '../tool-card-types'

export const WEB_SEARCH_SHARED_CARD = {
  name: 'web_search',
  command: 'bot web search',
  employeeTool: true,
  approval: {
    kind: 'web_access',
    askCopy: '{{actor}} wants to access the web',
    effectCopy:
      'A request goes to an external site and cannot be taken back. Local and intranet addresses stay blocked.'
  },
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
