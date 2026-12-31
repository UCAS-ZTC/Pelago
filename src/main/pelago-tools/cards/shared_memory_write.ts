import { SHARED_MEMORY_WRITE_SHARED_CARD } from '../../../shared/pelago-tools/cards/shared_memory_write'
import type { PelagoToolCard } from '../tool-card-types'

export const SHARED_MEMORY_WRITE_CARD = {
  ...SHARED_MEMORY_WRITE_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Add or propose an update to Company Shared Memory or Department Shared Memory (strictly obeys company governance policy and creates an owner approval proposal when required).',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: ['company', 'department'],
          description: 'Target memory scope.'
        },
        mode: {
          type: 'string',
          enum: ['append', 'replace'],
          description:
            '`append` adds a fact/bullet (recommended); `replace` replaces department memory text.'
        },
        text: { type: 'string', description: 'Memory fact or Markdown note to record.' },
        department_id: {
          type: 'string',
          description:
            'Department ID when `scope` is `department` (defaults to your own department).'
        },
        reason: {
          type: 'string',
          description: 'Short explanation of why this memory update is useful.'
        },
        artifact_id: {
          type: 'string',
          description:
            'Optional VerifiedArtifact ID (`art_...`) backing this company memory fact.'
        }
      },
      required: ['scope', 'text']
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
