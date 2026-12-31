import type { PelagoToolSharedCard } from '../tool-card-types'

export const TEAMMATE_REPLY_SHARED_CARD = {
  name: 'teammate_reply',
  command: 'orchestration reply',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: null,
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
