import { GOVERNANCE_MATRIX_SHARED_CARD } from '../../../shared/pelago-tools/cards/governance_matrix'
import type { PelagoToolCard } from '../tool-card-types'

export const GOVERNANCE_MATRIX_CARD = {
  ...GOVERNANCE_MATRIX_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Inspect the live explainable Pelago governance permission matrix showing whether each action executes directly, stages for approval, requires approval, or is denied.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        bot: {
          type: 'string',
          description:
            'Optional subordinate bot name or ID; omit to inspect your own live permissions.'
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
  delegationActivity: null,
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
