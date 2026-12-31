import { BROWSER_TYPE_SHARED_CARD } from '../../../shared/pelago-tools/cards/browser_type'
import type { PelagoToolCard } from '../tool-card-types'

export const BROWSER_TYPE_CARD = {
  ...BROWSER_TYPE_SHARED_CARD,
  group: 'browser' as const,
  model: {
    description:
      'Fill text into an input/textarea, choose an option in a <select> dropdown (by value or visible label), or toggle a checkbox/radio in the controlled browser by semantic ref (e.g. "e2"). Never pass secrets or API keys. In Strict Mode (C), pauses for Founder approval before applying.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        ref: {
          type: 'string',
          description: 'Semantic element ref from browser_snapshot (e.g. "e2").'
        },
        value: {
          type: 'string',
          description:
            'Text to fill, dropdown option value/label to select, or "true"/"false" for checkboxes.'
        },
        submit: {
          type: 'boolean',
          description: 'Press Enter / submit the enclosing form after filling (default false).'
        },
        clear_first: {
          type: 'boolean',
          description: 'Clear existing text before typing (default true).'
        },
        wait_ms: {
          type: 'integer',
          description: 'Optional settle wait after typing in milliseconds (150-4000).'
        }
      },
      required: ['ref', 'value']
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
  fromFile: { kind: 'raw_text' as const, field: 'value' },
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
