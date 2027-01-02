import type { PelagoToolSharedCard } from '../tool-card-types'

export const PIPELINE_LIST_SHARED_CARD = {
  name: 'pipeline_list',
  command: 'bot pipeline list',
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
