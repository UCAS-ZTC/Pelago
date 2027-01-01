import { MODEL_STOP_SHARED_CARD } from '../../../shared/pelago-tools/cards/model_stop'
import type { PelagoToolCard } from '../tool-card-types'

export const MODEL_STOP_CARD = {
  ...MODEL_STOP_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description: 'Cancel one of your own running async model subtasks by id.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The subtask id (e.g. msub_...) or child session id to stop.'
        }
      },
      required: ['id']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'collaboration' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'routine' as const,
  fromFile: null,
  delegationActivity: null,
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
