import type { PelagoToolSharedCard } from '../tool-card-types'

export const BROWSER_SCROLL_SHARED_CARD = {
  name: 'browser_scroll',
  command: 'bot browser scroll',
  employeeTool: true,
  approval: null,
  display: {
    iconCategory: 'browser',
    activityName: null,
    toolWords: null,
    lineLabel: {
      kind: 'prefixed_field',
      prefix: 'browser scroll',
      key: 'ref',
      fallbackKey: 'direction',
      missingBehavior: 'default_value',
      defaultValue: 'down',
      verbs: { running: 'running', completed: 'ran', failed: 'triedRead' }
    }
  }
} as const satisfies PelagoToolSharedCard
