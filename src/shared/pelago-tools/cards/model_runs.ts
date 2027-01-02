import type { PelagoToolSharedCard } from '../tool-card-types'

export const MODEL_RUNS_SHARED_CARD = {
  name: 'model_runs',
  command: 'bot model runs',
  employeeTool: false,
  readOnly: true,
  approval: null,
  display: {
    iconCategory: null,
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
