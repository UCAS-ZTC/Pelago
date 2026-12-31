import type { PelagoToolSharedCard } from '../tool-card-types'

export const MODEL_STOP_SHARED_CARD = {
  name: 'model_stop',
  command: 'bot model stop',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: null,
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
