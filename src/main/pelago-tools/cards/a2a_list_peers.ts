import { A2A_LIST_PEERS_SHARED_CARD } from '../../../shared/pelago-tools/cards/a2a_list_peers'
import type { PelagoToolCard } from '../tool-card-types'

export const A2A_LIST_PEERS_CARD = {
  ...A2A_LIST_PEERS_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'List owner-registered external A2A partner teams, their health status, and published skills. Never accepts raw URLs; only owner-registered peers are visible.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        refresh_peer_id: {
          type: 'string',
          description:
            'Optional registered peer_id to live-probe for updated Agent Card skills before returning.'
        }
      }
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'a2a' as const,
    untrustedOutput: true,
    managerOnly: false,
    readOnlyCollab: true
  },
  aliases: {
    names: [] as const,
    noFuzzyTarget: false
  },
  cliTier: 'view' as const,
  fromFile: null,
  delegationActivity: null,
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'Look at outside teams',
    zh: '\u67e5\u770b\u5916\u90e8\u56e2\u961f',
    'zh-Hant': '\u67e5\u770b\u5916\u90e8\u5718\u968a'
  }
} satisfies PelagoToolCard
