import type { PelagoToolSharedCard } from '../tool-card-types'

export const AUTOMATION_TRIAL_ACCEPT_SHARED_CARD = {
  name: 'automation_trial_accept',
  command: 'automations trial-accept',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: 'todoList',
    activityName: 'Enable Trialed Task',
    toolWords: {
      key: 'pelago.toolWords.automationTrialAccept',
      defaultValue: 'Enable a trialed task'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
