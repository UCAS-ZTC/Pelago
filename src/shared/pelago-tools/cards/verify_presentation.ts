import type { PelagoToolSharedCard } from '../tool-card-types'

export const VERIFY_PRESENTATION_SHARED_CARD = {
  name: 'verify_presentation',
  command: 'bot doc check',
  employeeTool: true,
  readOnly: true,
  approval: null,
  display: {
    iconCategory: 'search',
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
