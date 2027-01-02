import { DELEGATION_ASK_SHARED_CARD } from '../../../shared/pelago-tools/cards/delegation_ask'
import type { PelagoToolCard } from '../tool-card-types'

export const DELEGATION_ASK_CARD = {
  ...DELEGATION_ASK_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Ask whoever gave you the active task or workflow step (it stays open; finish what does not depend on the answer first, then pause). `question_id` passes an open question upward; `delegation_id` asks about a task you issued.',
    compactDescription:
      'Ask whoever gave you this task when something it depends on is missing or unclear; never hand in a guess as a fact.',
    inputSchema: {
      type: 'object',
      properties: {
        question: {
          type: 'string',
          description: 'One clear sentence describing what you need clarified.'
        },
        options: {
          type: 'array',
          description: 'Optional short choices (up to 6).',
          items: { type: 'string' }
        },
        delegation_id: {
          type: 'string',
          description:
            'Optional: a task you issued (`D-...`), to check in without interrupting it. Omit for your own task or step.'
        },
        question_id: {
          type: 'string',
          description:
            'Optional: an open question (`Q-...`) that waits on you, to pass it upward.'
        }
      },
      required: ['question']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    // Who does not see it hands in a guess or a placeholder instead of asking.
    accessKind: 'collab' as const,
    compactCategory: 'core' as const,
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
    copyKey: 'toolAsk' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'Ask a question on the task',
    zh: '\u5c31\u5f53\u524d\u4efb\u52a1\u63d0\u95ee',
    'zh-Hant': '\u5c31\u76ee\u524d\u4efb\u52d9\u63d0\u554f'
  }
} satisfies PelagoToolCard
