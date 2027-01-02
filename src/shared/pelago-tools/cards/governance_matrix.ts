import type { PelagoToolSharedCard } from '../tool-card-types'

export const GOVERNANCE_MATRIX_SHARED_CARD = {
  name: 'governance_matrix',
  command: 'bot governance matrix',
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
