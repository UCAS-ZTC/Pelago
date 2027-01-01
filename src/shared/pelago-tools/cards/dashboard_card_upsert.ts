import type { PelagoToolSharedCard } from '../tool-card-types'

export const DASHBOARD_CARD_UPSERT_SHARED_CARD = {
  name: 'dashboard_card_upsert',
  command: 'bot card upsert',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: null,
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
