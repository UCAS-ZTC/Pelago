import type { PelagoToolSharedCard } from '../tool-card-types'

export const PIPELINE_RUN_SHARED_CARD = {
  name: 'pipeline_run',
  command: 'bot pipeline run',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: null,
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
