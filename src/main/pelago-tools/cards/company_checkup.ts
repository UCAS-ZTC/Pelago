import { COMPANY_CHECKUP_SHARED_CARD } from '../../../shared/pelago-tools/cards/company_checkup'
import type { PelagoToolCard } from '../tool-card-types'

export const COMPANY_CHECKUP_CARD = {
  ...COMPANY_CHECKUP_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Read or refresh the local company pre-work check-up report (Chief of Staff only, read-only, no approval needed, spends zero model quota): checks active local employees, shared company external tools, broken references/schedules/workflows, stuck work, and company SQLite databases. Reports active issues and any unchecked areas truthfully.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        refresh: {
          type: 'boolean',
          description: 'Run a fresh check-up now instead of returning the latest cached result.'
        }
      }
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'collaboration' as const,
    untrustedOutput: false,
    managerOnly: true,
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
    copyKey: 'toolCheckup' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
