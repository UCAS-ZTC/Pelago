import type { PelagoToolSharedCard } from '../tool-card-types'

export const SHARED_MEMORY_WRITE_SHARED_CARD = {
  name: 'shared_memory_write',
  command: 'bot shared-memory add',
  employeeTool: false,
  approval: null,
  display: {
    iconCategory: null,
    activityName: null,
    toolWords: null,
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
