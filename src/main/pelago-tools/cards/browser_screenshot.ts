import { BROWSER_SCREENSHOT_SHARED_CARD } from '../../../shared/pelago-tools/cards/browser_screenshot'
import type { PelagoToolCard } from '../tool-card-types'

export const BROWSER_SCREENSHOT_CARD = {
  ...BROWSER_SCREENSHOT_SHARED_CARD,
  group: 'browser' as const,
  model: {
    description:
      'Capture a viewport screenshot of the current controlled browser page and return the image directly for multimodal visual verification of charts, layout, tables, or submission confirmations.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        label: {
          type: 'string',
          description: 'Optional short caption describing what this screenshot is verifying.'
        },
        save_as: {
          type: 'string',
          description: 'Optional: also save the picture as this new .png file in your own folder.'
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
