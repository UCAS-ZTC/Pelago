import type { PelagoToolSharedCard } from '../tool-card-types'

export const UNDO_FILE_CHANGE_SHARED_CARD = {
  name: 'undo_file_change',
  command: 'bot doc undo',
  employeeTool: true,
  approval: null,
  display: {
    iconCategory: 'fileChange',
    activityName: null,
    toolWords: {
      key: 'pelago.toolWords.undoFileChange',
      defaultValue: 'Restore an earlier file'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
