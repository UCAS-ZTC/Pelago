import type { PelagoToolSharedCard } from '../tool-card-types'

export const ARTIFACT_INSPECT_SHARED_CARD = {
  name: 'artifact_inspect',
  command: 'bot artifact show',
  employeeTool: false,
  readOnly: true,
  approval: null,
  display: {
    iconCategory: 'search',
    activityName: 'Verified Evidence',
    toolWords: {
      key: 'pelago.toolWords.artifactInspect',
      defaultValue: 'Look at a delivered file'
    },
    lineLabel: { kind: 'category_default' }
  }
} as const satisfies PelagoToolSharedCard
