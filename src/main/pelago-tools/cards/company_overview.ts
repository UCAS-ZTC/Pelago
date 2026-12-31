import { COMPANY_OVERVIEW_SHARED_CARD } from '../../../shared/pelago-tools/cards/company_overview'
import type { PelagoToolCard } from '../tool-card-types'

export const COMPANY_OVERVIEW_CARD = {
  ...COMPANY_OVERVIEW_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Read one concise status overview of the company (for Chief of Staff) or your subordinate team (for managers with subordinates): pending owner items, delegations, 24h failures, broken company tools, model tier health, today/yesterday spend and remaining budget, and paused/busy employees. Read-only, no approval needed.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {}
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
    copyKey: 'toolOverview' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
