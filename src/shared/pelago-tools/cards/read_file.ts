import { SHARED_APPROVAL_SPECS } from '../shared-approval-specs'
import type { PelagoToolSharedCard } from '../tool-card-types'

export const READ_FILE_SHARED_CARD = {
  name: 'read_file',
  command: null,
  employeeTool: true,
  readOnly: true,
  approval: SHARED_APPROVAL_SPECS.sensitive_read,
  display: {
    iconCategory: 'read',
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
