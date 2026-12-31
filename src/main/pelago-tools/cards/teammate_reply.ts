import { TEAMMATE_REPLY_SHARED_CARD } from '../../../shared/pelago-tools/cards/teammate_reply'
import type { PelagoToolCard } from '../tool-card-types'

export const TEAMMATE_REPLY_CARD = {
  ...TEAMMATE_REPLY_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Reply directly in-process to an incoming teammate orchestration message by its message_id (`msg_...`). Always use this native tool to answer peer questions or handoffs \u2014 NEVER use run_shell with `orchestration reply`.',
    compactDescription:
      'Reply directly in-process to an incoming teammate orchestration message by message_id.',
    inputSchema: {
      type: 'object',
      properties: {
        message_id: {
          type: 'string',
          description: 'The exact orchestration message id (e.g. msg_...) to reply to.'
        },
        body: {
          type: 'string',
          description: 'Concise reply body for the requesting teammate.'
        }
      },
      required: ['message_id', 'body']
    },
    searchKeywords: [] as const
  },
  descriptor: {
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
  delegationActivity: null,
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
