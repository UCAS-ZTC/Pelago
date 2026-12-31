import { ARTIFACT_INSPECT_SHARED_CARD } from '../../../shared/pelago-tools/cards/artifact_inspect'
import type { PelagoToolCard } from '../tool-card-types'

export const ARTIFACT_INSPECT_CARD = {
  ...ARTIFACT_INSPECT_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'List, inspect, or re-verify persisted Verified Artifacts (`art_...`) you are authorized to access (including subordinate deliverables under your supervision).',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['list', 'get', 'verify'],
          description:
            '`list` recent authorized artifacts, `get` full claims/quotes for one artifact, or `verify` source freshness & grounding status.'
        },
        artifact_id: {
          type: 'string',
          description: 'Target Verified Artifact ID (`art_...`); required for `get` and `verify`.'
        },
        verdict: {
          type: 'string',
          enum: ['verified', 'partial', 'ungrounded', 'unverified'],
          description: 'Optional verdict filter when `action` is `list`.'
        },
        limit: {
          type: 'integer',
          description: 'Maximum artifacts to return when `action` is `list` (default 15, max 40).'
        },
        include_claims: {
          type: 'boolean',
          description:
            'Include full claim-level evidence quotes when `action` is `get` or `verify` (default true).'
        }
      },
      required: ['action']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'dev_code' as const,
    untrustedOutput: false,
    managerOnly: false,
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
    copyKey: 'toolVerifyFacts' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'Look at a delivered file',
    zh: '\u67e5\u770b\u4ea4\u4ed8\u7684\u6587\u4ef6',
    'zh-Hant': '\u67e5\u770b\u4ea4\u4ed8\u7684\u6a94\u6848'
  }
} satisfies PelagoToolCard
