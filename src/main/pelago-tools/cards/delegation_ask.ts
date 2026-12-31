import { DELEGATION_ASK_SHARED_CARD } from '../../../shared/pelago-tools/cards/delegation_ask'
import type { PelagoToolCard } from '../tool-card-types'

export const DELEGATION_ASK_CARD = {
  ...DELEGATION_ASK_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Ask whoever assigned your active task or workflow step a clarifying question (task stays in progress while waiting; finish unaffected parts first, then pause). Can also forward an open question upward via `question_id`, or ask a follow-up on a task you issued via `delegation_id`.',
    compactDescription:
      'Ask whoever gave you this task when something is missing or unclear; never hand in a guess or a placeholder.',
    inputSchema: {
      type: 'object',
      properties: {
        question: {
          type: 'string',
          description: 'One clear sentence describing what you need clarified.'
        },
        options: {
          type: 'array',
          description: 'Optional short choices (up to 6) to make answering faster.',
          items: { type: 'string' }
        },
        delegation_id: {
          type: 'string',
          description:
            'Optional delegation ID (`D-...`). Omit for your active task/workflow step, or pass a task you issued to check in without interrupting it.'
        },
        question_id: {
          type: 'string',
          description:
            'Optional open question ID (`Q-...`) currently waiting on you, to pass it upward to your own delegator.'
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
