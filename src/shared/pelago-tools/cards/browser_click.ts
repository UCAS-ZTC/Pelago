import { SHARED_APPROVAL_SPECS } from '../shared-approval-specs'
import type { PelagoToolSharedCard } from '../tool-card-types'

export const BROWSER_CLICK_SHARED_CARD = {
  name: 'browser_click',
  command: 'bot browser click',
  employeeTool: true,
  approval: SHARED_APPROVAL_SPECS.browser_action,
  display: {
    iconCategory: 'browser',
    activityName: null,
    toolWords: null,
    lineLabel: {
      kind: 'prefixed_field',
      prefix: 'browser click',
      key: 'ref',
      missingBehavior: 'fallback_target',
      verbs: { running: 'running', completed: 'ran', failed: 'triedEdit' }
    }
  }
} as const satisfies PelagoToolSharedCard
