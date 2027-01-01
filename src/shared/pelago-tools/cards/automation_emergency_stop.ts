import type { PelagoToolSharedCard } from '../tool-card-types'

export const AUTOMATION_EMERGENCY_STOP_SHARED_CARD = {
  name: 'automation_emergency_stop',
  command: 'bot emergency-stop',
  employeeTool: true,
  approval: null,
  display: {
    iconCategory: 'todoList',
    activityName: 'Emergency Stop',
    toolWords: {
      key: 'pelago.toolWords.automationEmergencyStop',
      defaultValue: 'Stop or resume automatic runs'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
