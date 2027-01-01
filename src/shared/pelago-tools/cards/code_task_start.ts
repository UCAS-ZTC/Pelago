import type { PelagoToolSharedCard } from '../tool-card-types'

export const CODE_TASK_START_SHARED_CARD = {
  name: 'code_task_start',
  command: 'orchestration worker-start',
  employeeTool: false,
  approval: {
    kind: 'code_task',
    askCopy: '{{actor}} wants to start a coding task',
    effectCopy:
      'A coding worker edits files and runs tests on a new isolated branch. The main branch is not changed directly.'
  },
  display: {
    iconCategory: 'subAgentActivity',
    activityName: 'Isolated Code Task',
    toolWords: {
      key: 'pelago.toolWords.codeTaskStart',
      defaultValue: 'Start a separate coding task'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
