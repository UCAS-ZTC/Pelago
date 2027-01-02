import { SHARED_APPROVAL_SPECS } from '../shared-approval-specs'
import type { PelagoToolSharedCard } from '../tool-card-types'

export const WEB_FETCH_SHARED_CARD = {
  name: 'web_fetch',
  command: 'bot web read',
  employeeTool: true,
  readOnly: true,
  approval: SHARED_APPROVAL_SPECS.web_access,
  display: {
    iconCategory: 'webSearch',
    activityName: 'Web Fetch',
    toolWords: {
      key: 'pelago.toolWords.webFetch',
      defaultValue: 'Open a web page'
    },
    lineLabel: {
      kind: 'stripped_url',
      urlKey: 'url',
      verbs: { running: 'fetching', completed: 'fetched', failed: 'triedFetch' }
    }
  }
} as const satisfies PelagoToolSharedCard
