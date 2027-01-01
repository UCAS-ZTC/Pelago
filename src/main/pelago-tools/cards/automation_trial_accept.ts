import { AUTOMATION_TRIAL_ACCEPT_SHARED_CARD } from '../../../shared/pelago-tools/cards/automation_trial_accept'
import type { PelagoToolCard } from '../tool-card-types'

export const AUTOMATION_TRIAL_ACCEPT_CARD = {
  ...AUTOMATION_TRIAL_ACCEPT_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Activate a finished trial on one of your own scheduled tasks AFTER you showed the owner the trial result and the owner confirmed in this chat (e.g. said "yes" / "\u53ef\u4ee5").',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'Automation ID whose finished trial the owner confirmed.'
        }
      },
      required: ['id']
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
  cliTier: 'host' as const,
  fromFile: null,
  delegationActivity: null,
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'Enable a trialed task',
    zh: '\u542f\u7528\u8bd5\u8dd1\u4efb\u52a1',
    'zh-Hant': '\u555f\u7528\u8a66\u8dd1\u4efb\u52d9'
  }
} satisfies PelagoToolCard
