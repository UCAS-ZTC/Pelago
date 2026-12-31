import { DELEGATION_ESCALATE_SHARED_CARD } from '../../../shared/pelago-tools/cards/delegation_escalate'
import type { PelagoToolCard } from '../tool-card-types'

export const DELEGATION_ESCALATE_CARD = {
  ...DELEGATION_ESCALATE_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description: 'Escalate a blocker or warning upward to your direct manager or owner.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        delegation_id: {
          type: 'string',
          description: 'Optional delegation ID (`D-...`) currently blocked.'
        },
        reason: {
          type: 'string',
          description: 'Clear explanation of the blocker and what is needed.'
        },
        severity: {
          type: 'string',
          enum: ['warn', 'blocker'],
          description: 'Escalation severity (default `blocker`).'
        }
      },
      required: ['reason']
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
