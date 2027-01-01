import type { PelagoToolSharedCard } from '../tool-card-types'

export const APPROVAL_REQUEST_SHARED_CARD = {
  name: 'approval_request',
  command: 'bot approval request',
  employeeTool: true,
  approval: null,
  display: {
    iconCategory: null,
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
