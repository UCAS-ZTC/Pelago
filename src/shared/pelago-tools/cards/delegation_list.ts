import type { PelagoToolSharedCard } from '../tool-card-types'

export const DELEGATION_LIST_SHARED_CARD = {
  name: 'delegation_list',
  command: 'bot delegation list',
  employeeTool: false,
  readOnly: true,
  approval: null,
  display: {
    iconCategory: 'listFiles',
    activityName: 'Delegations',
    toolWords: {
      key: 'pelago.toolWords.delegationList',
      defaultValue: 'Look at assigned tasks'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
