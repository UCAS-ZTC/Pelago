import { DELEGATION_LIST_SHARED_CARD } from '../../../shared/pelago-tools/cards/delegation_list'
import type { PelagoToolCard } from '../tool-card-types'

export const DELEGATION_LIST_CARD = {
  ...DELEGATION_LIST_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'List delegations visible to you (assigned to you, issued by you, or within your reporting tree).',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        batch_id: { type: 'string', description: 'Optional batch ID filter.' },
        active_only: {
          type: 'boolean',
          description: 'Return only active/in-progress delegations.'
        },
        limit: {
          type: 'integer',
          description: 'Maximum rows to return (default 20, max 50).'
        }
      }
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'collaboration' as const,
    untrustedOutput: false,
    managerOnly: false,
    readOnlyCollab: true
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'view' as const,
  fromFile: null,
  delegationActivity: {
    kind: 'simple' as const,
    copyKey: 'toolCheckProgress' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'Look at assigned tasks',
    zh: '\u67e5\u770b\u5df2\u5206\u914d\u4efb\u52a1',
    'zh-Hant': '\u67e5\u770b\u5df2\u5206\u914d\u4efb\u52d9'
  }
} satisfies PelagoToolCard
