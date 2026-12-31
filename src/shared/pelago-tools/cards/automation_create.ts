import { SHARED_APPROVAL_SPECS } from '../shared-approval-specs'
import type { PelagoToolSharedCard } from '../tool-card-types'

export const AUTOMATION_CREATE_SHARED_CARD = {
  name: 'automation_create',
  command: 'automations create',
  employeeTool: false,
  approval: SHARED_APPROVAL_SPECS.automation_limits,
  display: {
    iconCategory: 'todoList',
    activityName: 'Create Scheduled Task',
    toolWords: {
      key: 'pelago.toolWords.automationCreate',
      defaultValue: 'Create a scheduled task'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
