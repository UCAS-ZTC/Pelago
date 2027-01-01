import { SHARED_APPROVAL_SPECS } from '../shared-approval-specs'
import type { PelagoToolSharedCard } from '../tool-card-types'

export const EDIT_PRESENTATION_SHARED_CARD = {
  name: 'edit_presentation',
  command: 'bot doc edit',
  employeeTool: true,
  approval: SHARED_APPROVAL_SPECS.file_write,
  display: {
    iconCategory: 'fileChange',
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
