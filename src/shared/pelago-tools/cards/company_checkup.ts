import type { PelagoToolSharedCard } from '../tool-card-types'

export const COMPANY_CHECKUP_SHARED_CARD = {
  name: 'company_checkup',
  command: 'bot checkup',
  employeeTool: true,
  readOnly: true,
  approval: null,
  display: {
    iconCategory: 'listFiles',
    activityName: 'Company Check-up',
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
