import type { PelagoToolSharedCard } from '../tool-card-types'

export const BROWSER_OPEN_SHARED_CARD = {
  name: 'browser_open',
  command: 'bot browser open',
  employeeTool: true,
  approval: null,
  display: {
    iconCategory: 'browser',
    activityName: null,
    toolWords: null,
    lineLabel: {
      kind: 'stripped_url',
      urlKey: 'url',
      verbs: { running: 'fetching', completed: 'fetched', failed: 'triedFetch' }
    }
  }
} as const satisfies PelagoToolSharedCard
