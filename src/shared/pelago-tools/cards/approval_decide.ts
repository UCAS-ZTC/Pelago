import type { PelagoToolSharedCard } from '../tool-card-types'

export const APPROVAL_DECIDE_SHARED_CARD = {
  name: 'approval_decide',
  command: 'bot approval decide',
  employeeTool: true,
  approval: null,
  display: {
    iconCategory: 'todoList',
    activityName: 'Approval',
    toolWords: {
      key: 'pelago.toolWords.approvalDecide',
      defaultValue: 'Answer an approval request'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
