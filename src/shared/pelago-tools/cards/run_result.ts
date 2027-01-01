import type { PelagoToolSharedCard } from '../tool-card-types'

export const RUN_RESULT_SHARED_CARD = {
  name: 'run_result',
  command: 'bot run-result',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: 'todoList',
    activityName: 'Run Result',
    toolWords: {
      key: 'pelago.toolWords.runResult',
      defaultValue: 'Report scheduled run outcome'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
