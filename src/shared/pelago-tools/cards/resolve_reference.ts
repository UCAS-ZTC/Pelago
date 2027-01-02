import type { PelagoToolSharedCard } from '../tool-card-types'

export const RESOLVE_REFERENCE_SHARED_CARD = {
  name: 'resolve_reference',
  command: 'bot ref show',
  employeeTool: true,
  readOnly: true,
  approval: null,
  display: {
    iconCategory: null,
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
