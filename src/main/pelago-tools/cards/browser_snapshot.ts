import { BROWSER_SNAPSHOT_SHARED_CARD } from '../../../shared/pelago-tools/cards/browser_snapshot'
import type { PelagoToolCard } from '../tool-card-types'

export const BROWSER_SNAPSHOT_CARD = {
  ...BROWSER_SNAPSHOT_SHARED_CARD,
  group: 'browser' as const,
  model: {
    description:
      "Read the current controlled browser page's live semantic structure (headings, tables, text) and fresh interactive element refs (e1, e2, ...) without relying on fragile CSS selectors.",
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        max_chars: {
          type: 'integer',
          description: 'Optional maximum content characters to return (1500-28000, default 12000).'
        }
      }
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'browser' as const,
    compactCategory: 'browser' as const,
    untrustedOutput: true,
    managerOnly: false,
    readOnlyCollab: false
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'view' as const,
  fromFile: null,
  delegationActivity: {
    kind: 'simple' as const,
    copyKey: 'toolBrowser' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: null
} satisfies PelagoToolCard
