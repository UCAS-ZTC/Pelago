import { DELEGATION_ANSWER_SHARED_CARD } from '../../../shared/pelago-tools/cards/delegation_answer'
import type { PelagoToolCard } from '../tool-card-types'

export const DELEGATION_ANSWER_CARD = {
  ...DELEGATION_ANSWER_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Answer an open delegation or workflow question (`Q-...`) so the waiting employee continues in the same chat. Needs no approval.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        question_id: {
          type: 'string',
          description: 'Question ID (`Q-...`) to answer.'
        },
        text: {
          type: 'string',
          description: 'Your clear answer or chosen option.'
        }
      },
      required: ['question_id', 'text']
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
  delegationActivity: {
    kind: 'simple' as const,
    copyKey: 'toolAnswer' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'Answer a task question',
    zh: '\u56de\u7b54\u4efb\u52a1\u63d0\u95ee',
    'zh-Hant': '\u56de\u7b54\u4efb\u52d9\u63d0\u554f'
  }
} satisfies PelagoToolCard
