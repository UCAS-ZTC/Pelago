import { BROWSER_CLICK_SHARED_CARD } from '../../../shared/pelago-tools/cards/browser_click'
import type { PelagoToolCard } from '../tool-card-types'

export const BROWSER_CLICK_CARD = {
  ...BROWSER_CLICK_SHARED_CARD,
  group: 'browser' as const,
  model: {
    description:
      'Click an interactive element (button, link, tab, menu item) in the controlled browser using its semantic ref (e.g. "e4") from the latest browser_open/browser_snapshot. Never use to click CAPTCHAs or anti-bot checks. In Strict Mode (C), pauses for Founder approval with URL and target element preview.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        ref: {
          type: 'string',
          description: 'Semantic element ref from browser_snapshot (e.g. "e4").'
        },
        wait_ms: {
          type: 'integer',
          description: 'Optional settle wait after clicking in milliseconds (150-4000, default 700).'
        }
      },
      required: ['ref']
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
    noFuzzyTarget: true
  },
  cliTier: 'host' as const,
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
