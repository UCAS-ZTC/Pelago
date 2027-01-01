import {
  UNIFIED_RUN_KINDS,
  UNIFIED_RUN_OUTCOMES,
  UNIFIED_RUN_TIME_RANGES
} from '../../../shared/automations/unified-run-history'
import { RUN_HISTORY_SHARED_CARD } from '../../../shared/pelago-tools/cards/run_history'
import type { PelagoToolCard } from '../tool-card-types'

export const RUN_HISTORY_CARD = {
  ...RUN_HISTORY_SHARED_CARD,
  group: 'collab' as const,
  model: {
    description:
      'Read-only unified list of automatic runs (scheduled tasks, event triggers, workflows, and delegated tasks) visible to your role, with today summary and cursor pagination.',
    compactDescription: null,
    inputSchema: {
      type: 'object',
      properties: {
        kinds: {
          type: 'array',
          description: 'Optional filter: any of scheduled, event, workflow, delegation.',
          items: { type: 'string', enum: [...UNIFIED_RUN_KINDS] }
        },
        bot_id: {
          type: 'string',
          description: 'Optional employee ID filter.'
        },
        outcomes: {
          type: 'array',
          description:
            'Optional filter: any of done, nothing_to_do, needs_owner, failed, running, stopped, skipped, unspecified, trial.',
          items: { type: 'string', enum: [...UNIFIED_RUN_OUTCOMES] }
        },
        time_range: {
          type: 'string',
          enum: [...UNIFIED_RUN_TIME_RANGES],
          description: 'Optional time window: all, today, 24h, 7d, or 30d.'
        },
        query: {
          type: 'string',
          description: 'Optional search text matching title, employee, or summary.'
        },
        limit: {
          type: 'integer',
          description: 'Max rows to return (1..100, default 25).'
        },
        cursor: {
          type: 'string',
          description: 'Pagination cursor returned by a previous call.'
        }
      }
    },
    searchKeywords: [] as const
  },
  descriptor: {
    accessKind: 'collab' as const,
    compactCategory: 'collaboration' as const,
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
  delegationActivity: null,
  backgroundPromotion: {
    promotable: false,
    labelMode: 'default' as const
  },
  toolWordsTranslations: {
    en: 'Look at automatic run history',
    zh: '\u67e5\u770b\u81ea\u52a8\u8fd0\u884c\u8bb0\u5f55',
    'zh-Hant': '\u67e5\u770b\u81ea\u52d5\u57f7\u884c\u7d00\u9304'
  }
} satisfies PelagoToolCard
