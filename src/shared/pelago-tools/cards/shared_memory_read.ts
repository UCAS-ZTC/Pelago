import type { PelagoToolSharedCard } from '../tool-card-types'

export const SHARED_MEMORY_READ_SHARED_CARD = {
  name: 'shared_memory_read',
  command: 'bot shared-memory search',
  employeeTool: false,
  readOnly: true,
  approval: null,
  display: {
    iconCategory: null,
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
