import type { PelagoToolSharedCard } from '../tool-card-types'

export const DELEGATION_ANSWER_SHARED_CARD = {
  name: 'delegation_answer',
  command: 'bot delegation answer',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: 'todoList',
    activityName: 'Answer Question',
    toolWords: {
      key: 'pelago.toolWords.delegationAnswer',
      defaultValue: 'Answer a task question'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
