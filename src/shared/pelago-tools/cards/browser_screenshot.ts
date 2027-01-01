import type { PelagoToolSharedCard } from '../tool-card-types'

export const BROWSER_SCREENSHOT_SHARED_CARD = {
  name: 'browser_screenshot',
  command: 'bot browser screenshot',
  employeeTool: true,
  approval: null,
  display: {
    iconCategory: 'browser',
    activityName: null,
    toolWords: null,
    lineLabel: {
      kind: 'optional_labeled',
      key: 'label',
      labeledPrefix: 'Screenshot',
      fallbackTarget: 'Viewport screenshot',
      verbs: { running: 'reading', completed: 'read', failed: 'triedRead' }
    }
  }
} as const satisfies PelagoToolSharedCard
