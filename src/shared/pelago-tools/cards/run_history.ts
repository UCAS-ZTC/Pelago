import type { PelagoToolSharedCard } from '../tool-card-types'

export const RUN_HISTORY_SHARED_CARD = {
  name: 'run_history',
  command: 'bot runs',
  employeeTool: true,
  readOnly: true,
  approval: null,
  display: {
    iconCategory: 'listFiles',
    activityName: 'Run History',
    toolWords: {
      key: 'pelago.toolWords.runHistory',
      defaultValue: 'Look at automatic run history'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
