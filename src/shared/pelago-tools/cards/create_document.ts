import type { PelagoToolSharedCard } from '../tool-card-types'

export const CREATE_DOCUMENT_SHARED_CARD = {
  name: 'create_document',
  command: 'bot doc write',
  employeeTool: true,
  approval: {
    kind: 'file_write',
    askCopy: '{{actor}} wants to change a file',
    effectCopy:
      'The file is changed. A snapshot is saved first, so you can restore it from the audit log.'
  },
  display: {
    iconCategory: 'fileChange',
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
