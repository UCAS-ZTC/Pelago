import type { PelagoToolSharedCard } from '../tool-card-types'

export const DELEGATION_ESCALATE_SHARED_CARD = {
  name: 'delegation_escalate',
  command: 'bot escalate',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: null,
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
