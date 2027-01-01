import { DELEGATION_PROGRESS_SHARED_CARD } from '../../../shared/pelago-tools/cards/delegation_progress'
import type { PelagoToolCard } from '../tool-card-types'

export const DELEGATION_PROGRESS_CARD = {
  ...DELEGATION_PROGRESS_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Write a short one-sentence status update of what you are doing right now on your active task. Wakes nobody; never invent percentages.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        note: {
          type: 'string',
          description: 'One plain sentence describing your real current activity (<= 280 chars).'
        },
        delegation_id: {
          type: 'string',
          description:
            'Optional delegation ID (`D-...`); defaults to the active task in this session.'
        }
      },
      required: ['note']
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
  toolWordsTranslations: {
    en: 'Note task progress',
    zh: '\u8bb0\u5f55\u4efb\u52a1\u8fdb\u5c55',
    'zh-Hant': '\u8a18\u9304\u4efb\u52d9\u9032\u5c55'
  }
} satisfies PelagoToolCard
