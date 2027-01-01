import type { PelagoToolSharedCard } from '../tool-card-types'

export const DELEGATION_DISPATCH_SHARED_CARD = {
  name: 'delegation_dispatch',
  command: 'bot dispatch',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: 'subAgentActivity',
    activityName: 'Dispatch Delegation',
    toolWords: {
      key: 'pelago.toolWords.delegationDispatch',
      defaultValue: 'Assign a task'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
