import type { PelagoToolSharedCard } from '../tool-card-types'

export const DELEGATION_PROGRESS_SHARED_CARD = {
  name: 'delegation_progress',
  command: 'bot delegation progress',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: 'todoList',
    activityName: 'Update Progress',
    toolWords: {
      key: 'pelago.toolWords.delegationProgress',
      defaultValue: 'Note task progress'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
