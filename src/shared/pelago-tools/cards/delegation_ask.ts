import type { PelagoToolSharedCard } from '../tool-card-types'

export const DELEGATION_ASK_SHARED_CARD = {
  name: 'delegation_ask',
  command: 'bot delegation ask',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: 'todoList',
    activityName: 'Ask Question',
    toolWords: {
      key: 'pelago.toolWords.delegationAsk',
      defaultValue: 'Ask a question on the task'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
