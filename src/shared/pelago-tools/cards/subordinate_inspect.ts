import type { PelagoToolSharedCard } from '../tool-card-types'

export const SUBORDINATE_INSPECT_SHARED_CARD = {
  name: 'subordinate_inspect',
  command: 'bot inspect',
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
