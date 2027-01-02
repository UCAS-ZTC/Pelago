import type { PelagoToolSharedCard } from '../tool-card-types'

export const COMPANY_OVERVIEW_SHARED_CARD = {
  name: 'company_overview',
  command: 'bot overview',
  employeeTool: true,
  readOnly: true,
  approval: null,
  display: {
    iconCategory: 'listFiles',
    activityName: 'Company Overview',
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
