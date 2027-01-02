import { SHARED_APPROVAL_SPECS } from '../shared-approval-specs'
import type { PelagoToolSharedCard } from '../tool-card-types'

export const EXTRACT_GROUNDED_SHARED_CARD = {
  name: 'extract_grounded',
  command: 'bot artifact verify',
  employeeTool: false,
  readOnly: true,
  approval: SHARED_APPROVAL_SPECS.sensitive_read,
  display: {
    iconCategory: 'search',
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
