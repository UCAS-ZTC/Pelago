import { DELEGATION_ACTION_SHARED_CARD } from '../../../shared/pelago-tools/cards/delegation_action'
import type { PelagoToolCard } from '../tool-card-types'

export const DELEGATION_ACTION_CARD = {
  ...DELEGATION_ACTION_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Accept, reject (with rework feedback), or cancel a delegation, or batch-accept reported delegations you issued (`action: "accept"` with `batch_id`). Cancelling also stops everything handed on from it.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        delegation_id: {
          type: 'string',
          description: 'Target delegation ID (`D-...`). Pass either `delegation_id` or `batch_id`.'
        },
        batch_id: {
          type: 'string',
          description:
            'Batch ID to accept all reported delegations you issued (only with `action: "accept"`).'
        },
        action: {
          type: 'string',
          enum: ['accept', 'reject', 'cancel'],
          description: 'Settlement action to take.'
        },
        note: {
          type: 'string',
          description: 'Optional short note on what you checked when accepting.'
        },
        feedback: {
          type: 'string',
          description: 'Rework feedback (required when rejecting) or cancellation reason.'
        },
        report_version: {
          type: 'integer',
          description:
            'Needed to accept a corrected report: the version number that came with the report you looked at.'
        },
        open_parts: {
          type: 'string',
          enum: ['stop', 'keep'],
          description:
            'Accepting while parts below are still open: `stop` stops them, `keep` lets them go on. Needed only then.'
        }
      },
      required: ['action']
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'collaboration' as const,
    untrustedOutput: false,
    managerOnly: true,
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
    copyKey: 'toolDispatch' as const
  },
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'Review a report',
    zh: '\u5904\u7406\u6c47\u62a5',
    'zh-Hant': '\u8655\u7406\u56de\u5831'
  }
} satisfies PelagoToolCard
