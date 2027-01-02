import { DELEGATION_PROGRESS_SHARED_CARD } from '../../../shared/pelago-tools/cards/delegation_progress'
import type { PelagoToolCard } from '../tool-card-types'

export const DELEGATION_PROGRESS_CARD = {
  ...DELEGATION_PROGRESS_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Pass on a change with `tells_everyone: true`: others on this order, or you in another chat, must now do something differently. Each stops work to read it, so never use it to confirm, report or repeat. Without it the note wakes nobody; Pelago shows your progress by itself.',
    compactDescription:
      'Pass on a change with `tells_everyone: true`: others on this order, or you in another chat, must now do something differently. Each stops work to read it, so never use it to confirm, report or repeat. `note`: who must do what differently now, and why; the owner\'s words of this turn go along. `agreement`, from whoever is responsible for the matter: what holds now, whole and short.',
    inputSchema: {
      type: 'object',
      properties: {
        note: {
          type: 'string',
          description: 'What you do now, in a sentence (<= 280 chars). With `tells_everyone`: who must do what differently now, and why.'
        },
        delegation_id: {
          type: 'string',
          description:
            '`D-...`, any task of the order; defaults to your active one.'
        },
        tells_everyone: {
          type: 'boolean',
          description:
            "Reaches everybody at work on the order, your other chats too, with the owner's words of this turn; don't retell those."
        },
        agreement: {
          type: 'string',
          description:
            'If you are responsible for the matter: what holds now, whole and short. Replaces earlier changes; who handed in already is asked whether it touches them.'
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
