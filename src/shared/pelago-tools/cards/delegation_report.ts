import type { PelagoToolSharedCard } from '../tool-card-types'

export const DELEGATION_REPORT_SHARED_CARD = {
  name: 'delegation_report',
  command: 'bot report',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: 'todoList',
    activityName: 'Delegation Report',
    toolWords: {
      key: 'pelago.toolWords.delegationReport',
      defaultValue: 'Report on a task'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
