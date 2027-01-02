import type { PelagoToolSharedCard } from '../tool-card-types'

export const PIPELINE_RUN_STATUS_SHARED_CARD = {
  name: 'pipeline_run_status',
  command: 'bot pipeline status',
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
