import { BROWSER_SCROLL_SHARED_CARD } from '../../../shared/pelago-tools/cards/browser_scroll'
import type { PelagoToolCard } from '../tool-card-types'

export const BROWSER_SCROLL_CARD = {
  ...BROWSER_SCROLL_SHARED_CARD,
  group: 'browser' as const,
  model: {
    description:
      'Scroll the controlled browser viewport (down/up/top/bottom) or scroll a semantic ref into view, optionally waiting for dynamic content to render, and return an updated page snapshot.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        direction: {
          type: 'string',
          description: 'Scroll direction: "down" (default), "up", "top", or "bottom".'
        },
        pixels: {
          type: 'integer',
          description: 'Optional scroll distance in pixels (80-4000).'
        },
        ref: {
          type: 'string',
          description: 'Optional semantic element ref (e.g. "e12") to scroll into view.'
        },
        wait_ms: {
          type: 'integer',
          description: 'Optional bounded wait in milliseconds (0-5000, default 300).'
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
  cliTier: 'routine' as const,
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
