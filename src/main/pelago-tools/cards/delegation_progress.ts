import { DELEGATION_PROGRESS_SHARED_CARD } from '../../../shared/pelago-tools/cards/delegation_progress'
import type { PelagoToolCard } from '../tool-card-types'

export const DELEGATION_PROGRESS_CARD = {
  ...DELEGATION_PROGRESS_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Pass on a change with `tells_everyone: true`: others on this order, or you in another chat, must now do something differently. Each of them stops work to read it, so never use it to confirm, to say how far you are, or to repeat the order. Without `tells_everyone` the note wakes nobody, and is rarely needed: Pelago shows your progress by itself.',
    compactDescription:
      'Pass on a change with `tells_everyone: true`: others on this order, or you in another chat, must now do something differently. Each of them stops work to read it, so never use it to confirm, to say how far you are, or to repeat the order. `note`: who has to do what differently now, and why; what the owner said in this turn goes along word for word.',
    inputSchema: {
      type: 'object',
      properties: {
        note: {
          type: 'string',
          description: 'One plain sentence on what you do now (<= 280 chars). With `tells_everyone`: who has to do what differently now, and why.'
        },
        delegation_id: {
          type: 'string',
          description:
            'Optional (`D-...`); defaults to your active task. Any task of the order will do.'
        },
        tells_everyone: {
          type: 'boolean',
          description:
            "True only when somebody has to do something differently now: everybody at work on the order gets it at once, your own other chats too. What the owner said in this turn goes along word for word, so don't retell it."
        }
      },
      required: ['note']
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
  delegationActivity: null,
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'Note task progress',
    zh: '\u8bb0\u5f55\u4efb\u52a1\u8fdb\u5c55',
    'zh-Hant': '\u8a18\u9304\u4efb\u52d9\u9032\u5c55'
  }
} satisfies PelagoToolCard
