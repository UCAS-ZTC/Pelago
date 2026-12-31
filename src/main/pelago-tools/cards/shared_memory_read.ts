import { SHARED_MEMORY_READ_SHARED_CARD } from '../../../shared/pelago-tools/cards/shared_memory_read'
import type { PelagoToolCard } from '../tool-card-types'

export const SHARED_MEMORY_READ_CARD = {
  ...SHARED_MEMORY_READ_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Read or search Company Shared Memory (`company`) or your authorized Department Shared Memory (`department`).',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['company', 'department'],
          description: 'Memory scope to read.'
        },
        department_id: {
          type: 'string',
          description:
            'Department ID (required when `scope` is `department`; defaults to your own department).'
        },
        query: {
          type: 'string',
          description: 'Optional keyword search query (supported for `company` scope).'
        }
      },
      required: ['scope']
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
    copyKey: 'toolNotes' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
