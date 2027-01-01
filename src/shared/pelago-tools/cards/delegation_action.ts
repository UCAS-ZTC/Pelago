import type { PelagoToolSharedCard } from '../tool-card-types'

export const DELEGATION_ACTION_SHARED_CARD = {
  name: 'delegation_action',
  command: 'bot delegation accept',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: 'todoList',
    activityName: 'Delegation Review',
    toolWords: {
      key: 'pelago.toolWords.delegationAction',
      defaultValue: 'Review a report'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
