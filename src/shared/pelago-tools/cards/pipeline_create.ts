import type { PelagoToolSharedCard } from '../tool-card-types'

export const PIPELINE_CREATE_SHARED_CARD = {
  name: 'pipeline_create',
  command: 'bot pipeline create',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: null,
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
