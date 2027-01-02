import { SHARED_MEMORY_READ_SHARED_CARD } from '../../../shared/pelago-tools/cards/shared_memory_read'
import type { PelagoToolCard } from '../tool-card-types'

export const SHARED_MEMORY_READ_CARD = {
  ...SHARED_MEMORY_READ_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'What the company and its departments have written down (prices, terms, contacts, dates, rules). `query` searches every memory you may read and the company skills; without it you read one memory.',
    // Whoever does not see it searches the files, finds nothing and asks the owner, or makes something up.
    compactDescription:
      'Search what the company and its departments have written down (prices, terms, contacts, dates, rules) with `query`; without it, read one memory.',
    inputSchema: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['company', 'department'],
          description: 'Default `company`; `department` leaves the company memory out.'
        },
        department_id: {
          type: 'string',
          description: 'Only this department; defaults to your own.'
        },
        query: {
          type: 'string',
          description: 'Words to look for: returns the lines that hold them.'
        }
      }
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'core' as const,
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
    copyKey: 'toolNotes' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
