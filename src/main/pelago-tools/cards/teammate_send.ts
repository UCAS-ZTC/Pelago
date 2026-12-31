import { TEAMMATE_SEND_SHARED_CARD } from '../../../shared/pelago-tools/cards/teammate_send'
import type { PelagoToolCard } from '../tool-card-types'

export const TEAMMATE_SEND_CARD = {
  ...TEAMMATE_SEND_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Ask a peer or cross-department colleague (`question` or peer `handoff`) in-process; assign work to subordinates with `delegation_dispatch` instead (a subordinate `handoff` without `new_chat` is automatically tracked as a formal delegation). Never use run_shell with `pelago orchestration send`.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        to_bot: { type: 'string', description: 'Target colleague name or ID.' },
        kind: {
          type: 'string',
          enum: ['question', 'handoff'],
          description: 'Request type: `question` or `handoff`.'
        },
        subject: { type: 'string', description: 'Optional concise subject line (<= 140 chars).' },
        body: { type: 'string', description: 'Clear question or handoff message body.' },
        new_chat: {
          type: 'boolean',
          description: 'Start a dedicated new chat on the target colleague (default false).'
        }
      },
      required: ['to_bot', 'kind', 'body']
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
    promotable: true,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
