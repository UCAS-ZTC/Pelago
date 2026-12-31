import { APPROVAL_DECIDE_SHARED_CARD } from '../../../shared/pelago-tools/cards/approval_decide'
import type { PelagoToolCard } from '../tool-card-types'

export const APPROVAL_DECIDE_CARD = {
  ...APPROVAL_DECIDE_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Answer an approval request of an employee below you that Pelago sent you ([Pelago Approval Request]). You can approve or reject it, or pass it up.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        proposal_id: { type: 'string', description: 'The request ID (`P-...`) in the message.' },
        decision: {
          type: 'string',
          enum: ['approve', 'reject', 'pass_up'],
          description: '`pass_up` gives it to your own manager, or to the owner.'
        },
        keep: {
          type: 'array',
          items: { type: 'integer' },
          description: 'Only for notes: the numbers of the notes to keep. Leave it out to keep all.'
        },
        whole_task: {
          type: 'boolean',
          description:
            'Only for work: also approve later ordinary steps of the same task, so the employee need not ask again.'
        },
        note: {
          type: 'string',
          description: 'Your reason. Needed when you reject; the employee reads it.'
        }
      },
      required: ['proposal_id', 'decision']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'collaboration' as const,
    untrustedOutput: false,
    managerOnly: true,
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
    en: 'Answer an approval request',
    zh: '\u5ba1\u6279\u4e0b\u5c5e\u7684\u8bf7\u6c42',
    'zh-Hant': '\u5be9\u6279\u4e0b\u5c6c\u7684\u8acb\u6c42'
  }
} satisfies PelagoToolCard
