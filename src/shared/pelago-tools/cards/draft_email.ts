import type { PelagoToolSharedCard } from '../tool-card-types'

export const DRAFT_EMAIL_SHARED_CARD = {
  name: 'draft_email',
  command: 'bot email draft',
  employeeTool: true,
  approval: null,
  display: {
    iconCategory: null,
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
