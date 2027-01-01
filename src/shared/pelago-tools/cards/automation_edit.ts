import { SHARED_APPROVAL_SPECS } from '../shared-approval-specs'
import type { PelagoToolSharedCard } from '../tool-card-types'

export const AUTOMATION_EDIT_SHARED_CARD = {
  name: 'automation_edit',
  command: 'automations edit',
  employeeTool: false,
  approval: SHARED_APPROVAL_SPECS.automation_limits,
  display: {
    iconCategory: 'todoList',
    activityName: 'Edit Scheduled Task',
    toolWords: {
      key: 'pelago.toolWords.automationEdit',
      defaultValue: 'Edit a scheduled task'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
