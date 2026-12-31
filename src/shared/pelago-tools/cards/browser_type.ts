import { SHARED_APPROVAL_SPECS } from '../shared-approval-specs'
import type { PelagoToolSharedCard } from '../tool-card-types'

export const BROWSER_TYPE_SHARED_CARD = {
  name: 'browser_type',
  command: 'bot browser type',
  employeeTool: true,
  approval: SHARED_APPROVAL_SPECS.browser_action,
  display: {
    iconCategory: 'browser',
    activityName: null,
    toolWords: null,
    lineLabel: {
      kind: 'prefixed_field',
      prefix: 'browser field',
      key: 'ref',
      missingBehavior: 'prefix_only',
      verbs: { running: 'editing', completed: 'edited', failed: 'triedEdit' }
    }
  }
} as const satisfies PelagoToolSharedCard
