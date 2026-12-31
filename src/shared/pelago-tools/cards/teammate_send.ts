import type { PelagoToolSharedCard } from '../tool-card-types'

export const TEAMMATE_SEND_SHARED_CARD = {
  name: 'teammate_send',
  command: 'orchestration send',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: null,
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
